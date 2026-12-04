import { describe, expect, it, vi } from 'vitest';

import { constant } from '../backoff/constant';
import { consecutiveBreaker } from '../breaker/consecutiveBreaker';
import { isCircuitOpenError } from '../breaker/errors';
import type { Decision, Policy } from '../core/types';
import { T0 } from '../testUtils';
import { CircuitOpenError, protect, retry, type RetryInfo } from './index';

const fast = (maxAttempts: number) => constant({ delayMs: 1, maxAttempts, jitter: 'none' });

function flaky(times: number, error: () => unknown = () => new Error('nope')) {
    let calls = 0;
    return {
        get calls() {
            return calls;
        },
        run: async () => {
            calls += 1;
            if (calls <= times) throw error();
            return 'ok';
        },
    };
}

describe('retry', () => {
    it('returns the first success', async () => {
        const target = flaky(0);
        await expect(retry(target.run, { policy: fast(5) })).resolves.toBe('ok');
        expect(target.calls).toBe(1);
    });

    it('keeps trying until it succeeds', async () => {
        const target = flaky(2);
        await expect(retry(target.run, { policy: fast(5) })).resolves.toBe('ok');
        expect(target.calls).toBe(3);
    });

    it('numbers the attempts for the function it drives', async () => {
        const seen: number[] = [];

        await retry(
            async ({ attempt }) => {
                seen.push(attempt);
                if (attempt < 3) throw new Error('again');
                return attempt;
            },
            { policy: fast(5) }
        );

        expect(seen).toEqual([1, 2, 3]);
    });

    it('rethrows the last error, untouched, when it gives up', async () => {
        const fatal = new RangeError('the last one');
        const target = flaky(10, () => fatal);
        const onGiveUp = vi.fn();

        await expect(retry(target.run, { policy: fast(3), onGiveUp })).rejects.toBe(fatal);
        expect(target.calls).toBe(3);
        expect(onGiveUp).toHaveBeenCalledTimes(1);
        expect(onGiveUp.mock.calls[0]![0].decision).toMatchObject({
            retry: false,
            attempts: 3,
            reason: 'maxAttempts',
        });
    });

    it('reports every wait it is about to take', async () => {
        const onRetry = vi.fn();
        const target = flaky(2);

        await retry(target.run, { policy: fast(5), onRetry });

        expect(onRetry).toHaveBeenCalledTimes(2);
        expect(onRetry.mock.calls.map(([info]) => info.decision.attempts)).toEqual([1, 2]);
    });

    it('stops at once when classify says the failure is permanent', async () => {
        const target = flaky(10);

        await expect(retry(target.run, { policy: fast(5), classify: () => false })).rejects.toThrow(
            'nope'
        );
        expect(target.calls).toBe(1);
    });

    it('accepts a full outcome from classify, Retry-After included', async () => {
        const onRetry = vi.fn();
        const target = flaky(1);

        await retry(target.run, {
            policy: fast(5),
            classify: () => ({ retryAfterMs: 15 }),
            onRetry,
        });

        expect(onRetry.mock.calls[0]![0].decision.delayMs).toBe(15);
    });

    it('defers to the default when classify returns undefined', async () => {
        const target = flaky(1);
        await expect(
            retry(target.run, { policy: fast(3), classify: () => undefined })
        ).resolves.toBe('ok');
        expect(target.calls).toBe(2);
    });

    it('hands classify the attempt number and a clock reading', async () => {
        const seen: Array<{ attempt: number; now: number }> = [];
        const target = flaky(1);

        await retry(target.run, {
            policy: fast(3),
            now: () => T0,
            classify: (_error, context) => void seen.push(context),
        });

        expect(seen).toEqual([{ attempt: 1, now: T0 }]);
    });

    it('actually waits the delay it decided on', async () => {
        const target = flaky(1);
        const startedAt = Date.now();

        await retry(target.run, {
            policy: constant({ delayMs: 25, maxAttempts: 3, jitter: 'none' }),
        });

        expect(Date.now() - startedAt).toBeGreaterThanOrEqual(20);
    });

    it('gives up on a deadline measured in real time', async () => {
        const target = flaky(50);

        await expect(
            retry(target.run, {
                policy: constant({ delayMs: 5, deadlineMs: 60, jitter: 'none' }),
            })
        ).rejects.toThrow('nope');

        expect(target.calls).toBeGreaterThan(1);
        expect(target.calls).toBeLessThan(50);
    });

    it('aborts a pending wait', async () => {
        const controller = new AbortController();
        const target = flaky(50);

        const pending = retry(target.run, {
            policy: constant({ delayMs: 50, maxAttempts: 20, jitter: 'none' }),
            signal: controller.signal,
        });
        setTimeout(() => controller.abort(), 10);

        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        expect(target.calls).toBe(1);
    });

    it('never starts an attempt once the signal is already aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        const target = flaky(0);

        await expect(
            retry(target.run, { policy: fast(3), signal: controller.signal })
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(target.calls).toBe(0);
    });

    it('forwards the signal to the function it drives', async () => {
        const controller = new AbortController();
        let received: AbortSignal | undefined;

        await retry(
            async context => {
                received = context.signal;
                return 1;
            },
            { policy: fast(2), signal: controller.signal }
        );

        expect(received).toBe(controller.signal);
    });

    it('waits out a delay no timer can express, instead of truncating it', async () => {
        const controller = new AbortController();
        const target = flaky(50);

        const pending = retry(target.run, {
            policy: fast(5),
            classify: () => ({ retryAfterMs: 2_147_483_648 }),
            signal: controller.signal,
        });

        await new Promise(resolve => setTimeout(resolve, 50));
        expect(target.calls).toBe(1);

        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('refuses to sleep forever, whatever policy it is handed', async () => {
        const decision: Decision = {
            retry: true,
            delayMs: Infinity,
            attempts: 1,
            remainingMs: Infinity,
        };
        const policy: Policy = {
            init: now => ({ attempts: 0, startedAt: now, prevDelayMs: 0 }),
            next: state => ({ state, decision }),
            peek: () => decision,
        };

        await expect(retry(flaky(5).run, { policy })).rejects.toThrow(RangeError);
    });
});

describe('protect', () => {
    const breaker = () => consecutiveBreaker({ failureThreshold: 2, openMs: 50 });

    it('passes calls through while the breaker is closed', async () => {
        const guarded = protect(breaker());
        await expect(guarded.call(async () => 'ok')).resolves.toBe('ok');
        expect(guarded.status()).toBe('closed');
    });

    it('refuses calls once it has tripped, without running them', async () => {
        const guarded = protect(breaker());
        const fn = vi.fn(async () => {
            throw new Error('down');
        });

        await expect(guarded.call(fn)).rejects.toThrow('down');
        await expect(guarded.call(fn)).rejects.toThrow('down');

        await expect(guarded.call(fn)).rejects.toThrow(CircuitOpenError);
        expect(fn).toHaveBeenCalledTimes(2);
        expect(guarded.status()).toBe('open');
    });

    it('reports how long the caller should wait', async () => {
        let clock = T0;
        const guarded = protect(breaker(), { now: () => clock });
        const boom = async () => {
            throw new Error('down');
        };

        await expect(guarded.call(boom)).rejects.toThrow('down');
        await expect(guarded.call(boom)).rejects.toThrow('down');

        clock = T0 + 20;
        const refused = await guarded.call(async () => 'never').catch(error => error);

        expect(isCircuitOpenError(refused)).toBe(true);
        expect(refused).toMatchObject({ status: 'open', retryAfterMs: 30 });
    });

    it('recovers through a probe', async () => {
        let clock = T0;
        const guarded = protect(breaker(), { now: () => clock });
        const boom = async () => {
            throw new Error('down');
        };

        await guarded.call(boom).catch(() => {});
        await guarded.call(boom).catch(() => {});
        expect(guarded.status()).toBe('open');

        clock = T0 + 50;
        expect(guarded.status()).toBe('halfOpen');
        await expect(guarded.call(async () => 'back')).resolves.toBe('back');
        expect(guarded.status()).toBe('closed');
    });

    it('hands every state change to onChange, so it can be persisted', async () => {
        const states: string[] = [];
        const guarded = protect(breaker(), { onChange: state => states.push(state.status) });

        await guarded.call(async () => 'ok');
        await guarded
            .call(async () => {
                throw new Error('down');
            })
            .catch(() => {});
        await guarded
            .call(async () => {
                throw new Error('down');
            })
            .catch(() => {});

        expect(states).toEqual(['closed', 'open']);
        expect(guarded.state().status).toBe('open');
    });

    it('restores a state saved somewhere else', async () => {
        const shared = consecutiveBreaker({ failureThreshold: 2, openMs: 50 });
        const one = protect(shared, { now: () => T0 });
        const two = protect(shared, { now: () => T0 });

        await one
            .call(async () => {
                throw new Error('down');
            })
            .catch(() => {});
        await one
            .call(async () => {
                throw new Error('down');
            })
            .catch(() => {});

        two.load(JSON.parse(JSON.stringify(one.state())));

        expect(two.status()).toBe('open');
        await expect(two.call(async () => 'never')).rejects.toThrow(CircuitOpenError);
    });

    it('does not count an abort against the dependency', async () => {
        const guarded = protect(breaker());
        const abort = async () => {
            throw new DOMException('aborted', 'AbortError');
        };

        await guarded.call(abort).catch(() => {});
        await guarded.call(abort).catch(() => {});

        expect(guarded.status()).toBe('closed');
    });

    it('takes a narrower rule for what counts as a failure', async () => {
        const guarded = protect(breaker(), {
            isFailure: error => error instanceof TypeError,
        });

        await guarded
            .call(async () => {
                throw new RangeError('mine');
            })
            .catch(() => {});
        await guarded
            .call(async () => {
                throw new RangeError('mine');
            })
            .catch(() => {});

        expect(guarded.status()).toBe('closed');
    });

    it('ignores a slow call admitted before the breaker opened when it settles during a probe', async () => {
        let clock = T0;
        const guarded = protect(breaker(), { now: () => clock });
        const boom = async () => {
            throw new Error('down');
        };
        let releaseSlow!: () => void;
        const slow = guarded.call(() => new Promise<string>(r => (releaseSlow = () => r('late'))));
        let releaseProbe!: () => void;

        await guarded.call(boom).catch(() => {});
        await guarded.call(boom).catch(() => {});
        expect(guarded.status()).toBe('open');

        clock = T0 + 50;
        const probe = guarded.call(() => new Promise<string>(r => (releaseProbe = () => r('ok'))));
        expect(guarded.status()).toBe('halfOpen');

        releaseSlow();
        await expect(slow).resolves.toBe('late');
        expect(guarded.status()).toBe('halfOpen');

        releaseProbe();
        await expect(probe).resolves.toBe('ok');
        expect(guarded.status()).toBe('closed');
    });

    it('does not let late failures from before a trip re-trip the breaker', async () => {
        let clock = T0;
        const guarded = protect(breaker(), { now: () => clock });
        const rejecters: (() => void)[] = [];
        const pending = Array.from({ length: 3 }, () =>
            guarded
                .call(
                    () =>
                        new Promise<never>((_, reject) =>
                            rejecters.push(() => reject(new Error('timeout')))
                        )
                )
                .catch(() => {})
        );

        rejecters[0]!();
        rejecters[1]!();
        await Promise.all([pending[0], pending[1]]);
        expect(guarded.status()).toBe('open');

        clock = T0 + 50;
        await guarded.call(async () => 'back');
        expect(guarded.status()).toBe('closed');

        rejecters[2]!();
        await pending[2];
        expect(guarded.state()).toMatchObject({ status: 'closed', failures: 0 });
    });
});

describe('a breaker and a policy together', () => {
    it('waits out the open period instead of burning attempts on it', async () => {
        let clock = T0;
        const guarded = protect(consecutiveBreaker({ failureThreshold: 1, openMs: 20 }), {
            now: () => clock,
        });
        const onRetry = vi.fn<(info: RetryInfo) => void>(() => {
            clock = T0 + 20;
        });

        await guarded
            .call(async () => {
                throw new Error('down');
            })
            .catch(() => {});
        expect(guarded.status()).toBe('open');

        const result = await retry(() => guarded.call(async () => 'back'), {
            policy: constant({ delayMs: 1, maxAttempts: 5, jitter: 'none' }),
            now: () => clock,
            classify: error =>
                isCircuitOpenError(error) ? { retryAfterMs: error.retryAfterMs } : true,
            onRetry,
        });

        expect(result).toBe('back');
        expect(onRetry).toHaveBeenCalledTimes(1);
        expect(onRetry.mock.calls[0]![0].decision.delayMs).toBe(20);
        expect(guarded.status()).toBe('closed');
    });
});
