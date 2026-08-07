import type { Breaker } from '../core/types';
import { assertCount, assertPositive, assertRatio } from '../core/validate';
import {
    open,
    probeSucceeded,
    recovery,
    request,
    type BreakerCore,
    type RecoveryOptions,
} from './machine';

export interface RollingBreakerOptions extends RecoveryOptions {
    windowMs: number;
    failureRatio?: number;
    minimumThroughput?: number;
}

export interface RollingBreakerState extends BreakerCore {
    start: number;
    prevOk: number;
    prevFail: number;
    currOk: number;
    currFail: number;
}

function roll(state: RollingBreakerState, now: number, windowMs: number): RollingBreakerState {
    const elapsed = now - state.start;
    if (elapsed < windowMs) return state;

    if (elapsed < 2 * windowMs) {
        return {
            ...state,
            start: state.start + windowMs,
            prevOk: state.currOk,
            prevFail: state.currFail,
            currOk: 0,
            currFail: 0,
        };
    }

    return { ...state, start: now, prevOk: 0, prevFail: 0, currOk: 0, currFail: 0 };
}

function estimate(state: RollingBreakerState, now: number, windowMs: number) {
    const overlap = Math.max(0, Math.min(1, 1 - (now - state.start) / windowMs));
    const ok = state.prevOk * overlap + state.currOk;
    const failed = state.prevFail * overlap + state.currFail;

    return { failed, total: ok + failed };
}

export function rollingBreaker(options: RollingBreakerOptions): Breaker<RollingBreakerState> {
    const config = recovery(options);
    const windowMs = assertPositive(options.windowMs, 'windowMs');
    const failureRatio = assertRatio(options.failureRatio ?? 0.5, 'failureRatio');
    const minimumThroughput = assertCount(options.minimumThroughput ?? 10, 'minimumThroughput');

    if (minimumThroughput === Infinity) {
        throw new TypeError('retry-primitives: minimumThroughput must be finite — a breaker trips');
    }

    const empty = (now: number) => ({
        start: now,
        prevOk: 0,
        prevFail: 0,
        currOk: 0,
        currFail: 0,
    });

    const trip = (state: RollingBreakerState, now: number): RollingBreakerState => ({
        ...open(state, now),
        ...empty(now),
    });

    return {
        init: now => ({
            status: 'closed',
            changedAt: now,
            probes: 0,
            successes: 0,
            ...empty(now),
        }),

        request: (state, now) => request(state, now, config),

        peek: (state, now) => request(state, now, config).verdict,

        succeed(state, now) {
            if (state.status === 'halfOpen') {
                const next = probeSucceeded(state, now, config);

                return next.status === 'closed' ? { ...next, ...empty(now) } : next;
            }
            if (state.status === 'open') return state;

            const rolled = roll(state, now, windowMs);

            return { ...rolled, currOk: rolled.currOk + 1 };
        },

        fail(state, now) {
            if (state.status === 'open') return state;
            if (state.status === 'halfOpen') return trip(state, now);

            const rolled = roll(state, now, windowMs);
            const next = { ...rolled, currFail: rolled.currFail + 1 };

            const { failed, total } = estimate(next, now, windowMs);
            const tripping = total >= minimumThroughput && failed / total >= failureRatio;

            return tripping ? trip(next, now) : next;
        },
    };
}
