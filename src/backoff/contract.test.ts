import { describe, expect, it } from 'vitest';

import type { Policy } from '../core/types';
import { clone, fixed, seeded, T0 } from '../testUtils';
import { constant } from './constant';
import { decorrelatedJitter } from './decorrelatedJitter';
import { exponential } from './exponential';
import { fibonacci } from './fibonacci';
import { linear } from './linear';
import { backoff, type BackoffOptions } from './policy';

const BASE = 100;

function withoutJitter(options: BackoffOptions): Omit<BackoffOptions, 'jitter'> {
    const copy = { ...options };
    delete copy.jitter;
    return copy;
}

interface Case {
    name: string;
    make: (options?: BackoffOptions) => Policy;
}

const cases: Case[] = [
    { name: 'constant', make: (o = {}) => constant({ delayMs: BASE, ...o }) },
    { name: 'linear', make: (o = {}) => linear({ baseMs: BASE, ...o }) },
    { name: 'exponential', make: (o = {}) => exponential({ baseMs: BASE, ...o }) },
    { name: 'fibonacci', make: (o = {}) => fibonacci({ baseMs: BASE, ...o }) },
    {
        name: 'decorrelatedJitter',
        make: (o = {}) => decorrelatedJitter({ baseMs: BASE, ...withoutJitter(o) }),
    },
    { name: 'backoff (custom curve)', make: (o = {}) => backoff(attempt => BASE * attempt, o) },
];

describe.each(cases)('$name contract', ({ make }) => {
    const policy = (options: BackoffOptions = {}) =>
        make({ maxAttempts: 5, random: seeded(), ...options });

    it('starts at zero attempts and anchors the deadline at `now`', () => {
        expect(policy().init(T0)).toEqual({ attempts: 0, startedAt: T0, prevDelayMs: 0 });
    });

    it('allows exactly maxAttempts - 1 retries', () => {
        const p = policy({ maxAttempts: 3 });
        let state = p.init(T0);

        for (let i = 0; i < 2; i++) {
            const { state: next, decision } = p.next(state, T0);
            expect(decision.retry).toBe(true);
            expect(decision.attempts).toBe(i + 1);
            expect(decision.reason).toBeUndefined();
            state = next;
        }

        const last = p.next(state, T0);
        expect(last.decision).toEqual({
            retry: false,
            delayMs: 0,
            attempts: 3,
            remainingMs: Infinity,
            reason: 'maxAttempts',
        });
    });

    it('leaves the state reference untouched when it stops', () => {
        const p = policy({ maxAttempts: 1 });
        const state = p.init(T0);
        const snapshot = clone(state);

        const { state: after, decision } = p.next(state, T0);

        expect(decision.retry).toBe(false);
        expect(after).toBe(state);
        expect(state).toEqual(snapshot);
    });

    it('never mutates the state it is given', () => {
        const p = policy();
        const state = p.init(T0);
        const snapshot = clone(state);

        p.next(state, T0);
        p.peek(state, T0);

        expect(state).toEqual(snapshot);
    });

    it('counts attempts up by one per retry and carries the delay into the state', () => {
        const p = policy({ maxAttempts: 4 });
        let state = p.init(T0);

        for (let i = 1; i <= 3; i++) {
            const { state: next, decision } = p.next(state, T0);
            expect(next.attempts).toBe(i);
            expect(next.startedAt).toBe(T0);
            expect(next.prevDelayMs).toBe(decision.delayMs);
            state = next;
        }
    });

    it('produces whole, finite, non-negative delays inside maxDelayMs', () => {
        const p = policy({ maxAttempts: 12, maxDelayMs: 2_000 });
        let state = p.init(T0);
        let now = T0;

        for (let i = 0; i < 11; i++) {
            const { state: next, decision } = p.next(state, now);
            expect(decision.retry).toBe(true);
            expect(Number.isInteger(decision.delayMs)).toBe(true);
            expect(decision.delayMs).toBeGreaterThanOrEqual(0);
            expect(decision.delayMs).toBeLessThanOrEqual(2_000);
            now += decision.delayMs;
            state = next;
        }
    });

    it('stops rather than schedule an attempt that starts at or after the deadline', () => {
        const p = policy({ maxAttempts: Infinity, deadlineMs: 5_000, maxDelayMs: 1_000 });
        let state = p.init(T0);
        let now = T0;

        for (let i = 0; i < 500; i++) {
            const { state: next, decision } = p.next(state, now);
            if (!decision.retry) {
                expect(decision.reason).toBe('deadline');
                expect(decision.delayMs).toBe(0);
                return;
            }
            now += decision.delayMs;
            expect(now).toBeLessThan(T0 + 5_000);
            state = next;
        }

        throw new Error('the deadline never stopped the policy');
    });

    it('reports the remaining budget at `now`, before the wait', () => {
        const p = policy({ maxAttempts: 5, deadlineMs: 10_000 });
        const state = p.init(T0);

        expect(p.peek(state, T0).remainingMs).toBe(10_000);
        expect(p.peek(state, T0 + 2_500).remainingMs).toBe(7_500);
        expect(p.peek(state, T0 + 99_000).remainingMs).toBe(0);
    });

    it('stops on a non-retryable outcome, whatever the budget says', () => {
        const p = policy({ maxAttempts: 10 });
        const state = p.init(T0);

        const { state: after, decision } = p.next(state, T0, { retryable: false });

        expect(decision).toEqual({
            retry: false,
            delayMs: 0,
            attempts: 1,
            remainingMs: Infinity,
            reason: 'nonRetryable',
        });
        expect(after).toBe(state);
    });

    it('never waits less than a server-supplied Retry-After, and never caps it', () => {
        const p = policy({ maxAttempts: 5, maxDelayMs: 50 });
        const state = p.init(T0);

        const { decision } = p.next(state, T0, { retryAfterMs: 30_000 });

        expect(decision.retry).toBe(true);
        expect(decision.delayMs).toBe(30_000);
    });

    it('checks a server-supplied Retry-After against the deadline', () => {
        const p = policy({ maxAttempts: 5, deadlineMs: 1_000 });
        const state = p.init(T0);

        const { decision } = p.next(state, T0, { retryAfterMs: 30_000 });

        expect(decision.retry).toBe(false);
        expect(decision.reason).toBe('deadline');
    });

    it('peek agrees with next and advances nothing', () => {
        const p = policy({ maxAttempts: 3, random: fixed(0.5) });
        let state = p.init(T0);
        const snapshot = clone(state);

        expect(p.peek(state, T0)).toEqual(p.next(state, T0).decision);
        expect(state).toEqual(snapshot);

        state = p.next(state, T0).state;
        state = p.next(state, T0).state;
        expect(p.peek(state, T0).reason).toBe('maxAttempts');
    });

    it('behaves identically after a JSON round-trip', () => {
        const p = policy({ maxAttempts: 6, random: fixed(0.25) });
        let live = p.init(T0);
        live = p.next(live, T0).state;
        live = p.next(live, T0 + 500).state;

        const revived = clone(live);
        expect(revived).toEqual(live);

        for (const at of [T0 + 500, T0 + 5_000]) {
            expect(p.next(revived, at).decision).toEqual(p.next(live, at).decision);
            expect(p.next(revived, at).state).toEqual(p.next(live, at).state);
        }
    });

    it('tolerates a clock that jumped backwards', () => {
        const p = policy({ maxAttempts: 5, deadlineMs: 10_000 });
        const state = p.next(p.init(T0), T0).state;

        const decision = p.peek(state, T0 - 60_000);

        expect(decision.retry).toBe(true);
        expect(decision.remainingMs).toBe(10_000);
        expect(Number.isNaN(decision.delayMs)).toBe(false);
    });

    it('refuses to be built without a stopping condition', () => {
        expect(() => make()).toThrow(TypeError);
        expect(() => make({ maxAttempts: Infinity })).not.toThrow();
        expect(() => make({ deadlineMs: 1_000 })).not.toThrow();
    });

    it('rejects nonsense options with a TypeError', () => {
        expect(() => make({ maxAttempts: 0 })).toThrow(TypeError);
        expect(() => make({ maxAttempts: 2.5 })).toThrow(TypeError);
        expect(() => make({ maxAttempts: 3, deadlineMs: -1 })).toThrow(TypeError);
        expect(() => make({ maxAttempts: 3, maxDelayMs: 0 })).toThrow(TypeError);
        expect(() => make({ maxAttempts: 3, maxDelayMs: NaN })).toThrow(TypeError);
    });

    it('rejects a negative Retry-After with a TypeError', () => {
        const p = policy();
        expect(() => p.next(p.init(T0), T0, { retryAfterMs: -1 })).toThrow(TypeError);
    });
});
