import { describe, expect, it } from 'vitest';

import { drive, fixed, seeded, T0 } from '../testUtils';
import { constant } from './constant';
import { decorrelatedJitter } from './decorrelatedJitter';
import { exponential } from './exponential';
import { fibonacci } from './fibonacci';
import { linear } from './linear';
import { backoff } from './policy';
import { preview } from './preview';

const raw = { jitter: 'none', maxDelayMs: Infinity } as const;

describe('curves', () => {
    it('constant repeats one delay', () => {
        expect(preview(constant({ delayMs: 250, maxAttempts: 4, ...raw }), 10)).toEqual([
            250, 250, 250,
        ]);
    });

    it('linear grows by baseMs per attempt', () => {
        expect(preview(linear({ baseMs: 100, maxAttempts: 5, ...raw }), 10)).toEqual([
            100, 200, 300, 400,
        ]);
    });

    it('exponential doubles by default', () => {
        expect(preview(exponential({ baseMs: 100, maxAttempts: 6, ...raw }), 10)).toEqual([
            100, 200, 400, 800, 1600,
        ]);
    });

    it('exponential honours a custom factor', () => {
        expect(
            preview(exponential({ baseMs: 10, factor: 10, maxAttempts: 4, ...raw }), 10)
        ).toEqual([10, 100, 1000]);
    });

    it('fibonacci grows more gently than exponential', () => {
        expect(preview(fibonacci({ baseMs: 100, maxAttempts: 8, ...raw }), 10)).toEqual([
            100, 100, 200, 300, 500, 800, 1300,
        ]);
    });

    it('caps every curve at maxDelayMs', () => {
        const policy = exponential({
            baseMs: 100,
            maxAttempts: 8,
            jitter: 'none',
            maxDelayMs: 500,
        });
        expect(preview(policy, 10)).toEqual([100, 200, 400, 500, 500, 500, 500]);
    });

    it('saturates instead of overflowing on an absurd attempt count', () => {
        const policy = fibonacci({ baseMs: 1, maxAttempts: Infinity, jitter: 'none' });
        const { delays } = drive(policy, T0, 200);

        expect(delays).toHaveLength(200);
        expect(delays.every(Number.isFinite)).toBe(true);
        expect(delays.at(-1)).toBe(30_000);
    });
});

describe('jitter', () => {
    it('none leaves the curve alone', () => {
        expect(preview(constant({ delayMs: 400, maxAttempts: 2, jitter: 'none' }), 5)).toEqual([
            400,
        ]);
    });

    it('full spans the whole range, down to zero', () => {
        const options = { delayMs: 400, maxAttempts: 2, jitter: 'full' } as const;
        expect(preview(constant({ ...options, random: fixed(0) }), 5)).toEqual([0]);
        expect(preview(constant({ ...options, random: fixed(0.5) }), 5)).toEqual([200]);
        expect(preview(constant({ ...options, random: fixed(1) }), 5)).toEqual([400]);
    });

    it('equal keeps at least half the delay', () => {
        const options = { delayMs: 400, maxAttempts: 2, jitter: 'equal' } as const;
        expect(preview(constant({ ...options, random: fixed(0) }), 5)).toEqual([200]);
        expect(preview(constant({ ...options, random: fixed(0.5) }), 5)).toEqual([300]);
        expect(preview(constant({ ...options, random: fixed(1) }), 5)).toEqual([400]);
    });

    it('defaults to full, which is what de-synchronizes a herd', () => {
        const policy = constant({ delayMs: 1_000, maxAttempts: Infinity, random: seeded() });
        const { delays } = drive(policy, T0, 200);

        expect(Math.min(...delays)).toBeLessThan(200);
        expect(Math.max(...delays)).toBeGreaterThan(800);
        expect(new Set(delays).size).toBeGreaterThan(150);
    });
});

describe('decorrelatedJitter', () => {
    it('walks upward from the previous delay', () => {
        const policy = decorrelatedJitter({
            baseMs: 100,
            maxAttempts: 7,
            maxDelayMs: Infinity,
            random: fixed(1),
        });
        expect(preview(policy, 10)).toEqual([300, 900, 2700, 8100, 24300, 72900]);
    });

    it('never dips below baseMs', () => {
        const policy = decorrelatedJitter({ baseMs: 100, maxAttempts: 20, random: fixed(0) });
        expect(preview(policy, 20)).toEqual(Array(19).fill(100));
    });

    it('is capped by maxDelayMs like every other policy', () => {
        const policy = decorrelatedJitter({
            baseMs: 1_000,
            maxAttempts: 6,
            maxDelayMs: 5_000,
            random: fixed(1),
        });
        expect(preview(policy, 10)).toEqual([3_000, 5_000, 5_000, 5_000, 5_000]);
    });

    it('follows the delay actually waited, including a server-supplied one', () => {
        const policy = decorrelatedJitter({
            baseMs: 100,
            maxAttempts: 5,
            maxDelayMs: Infinity,
            random: fixed(1),
        });
        const first = policy.next(policy.init(T0), T0, { retryAfterMs: 9_000 });
        expect(first.decision.delayMs).toBe(9_000);

        const second = policy.next(first.state, T0 + 9_000);
        expect(second.decision.delayMs).toBe(27_000);
    });
});

describe('deadline', () => {
    it('fits as many attempts as the budget allows and no more', () => {
        const policy = exponential({
            baseMs: 100,
            deadlineMs: 1_000,
            maxAttempts: Infinity,
            ...raw,
        });
        expect(preview(policy, 20)).toEqual([100, 200, 400]);
    });

    it('reports which budget ran out', () => {
        const policy = exponential({ baseMs: 100, deadlineMs: 1_000, maxAttempts: 2, ...raw });
        const state = policy.next(policy.init(T0), T0).state;

        expect(policy.next(state, T0 + 100).decision.reason).toBe('maxAttempts');
    });

    it('measures the deadline from the state, not from the call', () => {
        const policy = constant({ delayMs: 100, deadlineMs: 1_000, ...raw });
        const state = policy.init(T0);

        expect(policy.peek(state, T0 + 800).retry).toBe(true);
        expect(policy.peek(state, T0 + 950).retry).toBe(false);
        expect(policy.peek(state, T0 + 950).reason).toBe('deadline');
    });
});

describe('backoff (the extension point)', () => {
    it('wraps an arbitrary curve with the whole budget apparatus', () => {
        const table = [100, 500, 2_000, 10_000];
        const stepped = backoff(attempt => table[attempt - 1] ?? 30_000, {
            maxAttempts: 6,
            jitter: 'none',
        });

        expect(preview(stepped, 10)).toEqual([100, 500, 2_000, 10_000, 30_000]);
    });

    it('receives the attempt number, the previous delay and the random source', () => {
        const seen: Array<[number, number]> = [];
        const policy = backoff(
            (attempt, prevDelayMs, random) => {
                seen.push([attempt, prevDelayMs]);
                return 100 * random();
            },
            { maxAttempts: 4, jitter: 'none', random: fixed(1) }
        );

        expect(preview(policy, 10)).toEqual([100, 100, 100]);
        expect(seen).toEqual([
            [1, 0],
            [2, 100],
            [3, 100],
        ]);
    });

    it('clamps a negative curve to zero', () => {
        const policy = backoff(() => -5_000, { maxAttempts: 2, jitter: 'none' });
        expect(preview(policy, 5)).toEqual([0]);
    });
});

describe('preview', () => {
    it('stops where the policy stops', () => {
        expect(preview(constant({ delayMs: 10, maxAttempts: 1 }), 10)).toEqual([]);
    });

    it('reports the delays a server-supplied Retry-After would produce', () => {
        const policy = exponential({ baseMs: 100, maxAttempts: 4, ...raw });
        expect(preview(policy, 10, { outcome: { retryAfterMs: 5_000 } })).toEqual([
            5_000, 5_000, 5_000,
        ]);
    });

    it('rejects a nonsense attempt count', () => {
        expect(() => preview(constant({ delayMs: 10, maxAttempts: 2 }), 0)).toThrow(TypeError);
    });

    it('refuses to preview forever, however the policy is configured', () => {
        const forever = constant({ delayMs: 10, maxAttempts: Infinity, jitter: 'none' });
        expect(() => preview(forever, Infinity)).toThrow(TypeError);
    });
});

describe('maxRetryAfterMs', () => {
    const policy = constant({
        delayMs: 10,
        maxAttempts: 5,
        jitter: 'none',
        maxRetryAfterMs: 60_000,
    });

    it('honours a Retry-After within the cap', () => {
        const decision = policy.peek(policy.init(T0), T0, { retryAfterMs: 60_000 });
        expect(decision).toMatchObject({ retry: true, delayMs: 60_000 });
    });

    it('gives up with reason retryAfter when the server asks for longer', () => {
        const state = policy.init(T0);
        const { state: next, decision } = policy.next(state, T0, { retryAfterMs: 86_400_000 });
        expect(decision).toMatchObject({ retry: false, reason: 'retryAfter', delayMs: 0 });
        expect(next).toBe(state);
    });

    it('is unbounded by default', () => {
        const open = constant({ delayMs: 10, maxAttempts: 5, jitter: 'none' });
        expect(open.peek(open.init(T0), T0, { retryAfterMs: 86_400_000 }).delayMs).toBe(86_400_000);
    });

    it('rejects a non-positive cap', () => {
        expect(() => constant({ delayMs: 10, maxAttempts: 5, maxRetryAfterMs: 0 })).toThrow(
            TypeError
        );
    });
});
