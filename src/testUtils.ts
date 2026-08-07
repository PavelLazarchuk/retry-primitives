import type { Breaker, Policy, RetryState } from './core/types';

export const T0 = 1_700_000_000_000;

export function clone<S>(state: S): S {
    return JSON.parse(JSON.stringify(state)) as S;
}

export function seeded(seed = 987_654_321): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export const fixed = (value: number) => (): number => value;

export function drive(
    policy: Policy,
    start: number,
    attempts: number
): { state: RetryState; delays: number[]; now: number } {
    let state = policy.init(start);
    let now = start;
    const delays: number[] = [];

    for (let i = 0; i < attempts; i++) {
        const { state: next, decision } = policy.next(state, now);
        if (!decision.retry) break;
        delays.push(decision.delayMs);
        now += decision.delayMs;
        state = next;
    }

    return { state, delays, now };
}

export function failTimes<S>(breaker: Breaker<S>, state: S, now: number, count: number): S {
    let next = state;
    for (let i = 0; i < count; i++) next = breaker.fail(next, now);
    return next;
}
