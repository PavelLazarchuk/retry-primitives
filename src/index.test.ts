import { describe, expect, it } from 'vitest';

import * as executor from './async/index';
import * as root from './index';
import { T0 } from './testUtils';

describe('public surface', () => {
    it('exports every policy, breaker and classifier from the root', () => {
        expect(Object.keys(root).sort()).toEqual([
            'CircuitOpenError',
            'backoff',
            'consecutiveBreaker',
            'constant',
            'decorrelatedJitter',
            'errorOutcome',
            'exponential',
            'fibonacci',
            'forceClose',
            'forceOpen',
            'httpOutcome',
            'isAbortError',
            'isCircuitOpenError',
            'isIdempotentMethod',
            'isNetworkError',
            'isRetryableStatus',
            'isTimeoutError',
            'linear',
            'parseRetryAfter',
            'preview',
            'retryAfterOf',
            'rollingBreaker',
        ]);
    });

    it('keeps the executor out of the root, where the timers are', () => {
        expect('retry' in root).toBe(false);
        expect('protect' in root).toBe(false);
        expect(typeof executor.retry).toBe('function');
        expect(typeof executor.protect).toBe('function');
    });

    it('composes a policy, a breaker and a classifier over one operation', () => {
        const policy = root.exponential({ baseMs: 100, maxAttempts: 3, jitter: 'none' });
        const breaker = root.consecutiveBreaker({ failureThreshold: 2, openMs: 5_000 });

        const outcome = root.httpOutcome({ status: 503, headers: { get: () => '2' } }, T0, {
            method: 'POST',
        });
        expect(outcome).toEqual({ retryable: true, retryAfterMs: 2_000 });

        const { decision } = policy.next(policy.init(T0), T0, outcome);
        expect(decision).toEqual({
            retry: true,
            delayMs: 2_000,
            attempts: 1,
            remainingMs: Infinity,
        });

        const tripped = root.forceOpen(breaker.init(T0), T0);
        expect(breaker.peek(tripped, T0).retryAfterMs).toBe(5_000);
    });

    it('hands a state that survives a restart to anything that can store JSON', () => {
        const policy = root.decorrelatedJitter({ baseMs: 100, maxAttempts: 5 });
        const breaker = root.rollingBreaker({ windowMs: 1_000, openMs: 1_000 });

        for (const state of [policy.init(T0), breaker.init(T0)]) {
            const serialized = JSON.stringify(state);
            expect(JSON.parse(serialized)).toEqual(state);
            expect(serialized.length).toBeLessThan(200);
        }
    });
});
