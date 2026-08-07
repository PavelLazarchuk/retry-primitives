import type { Breaker } from '../core/types';
import { assertCount } from '../core/validate';
import {
    open,
    probeSucceeded,
    recovery,
    request,
    type BreakerCore,
    type RecoveryOptions,
} from './machine';

export interface ConsecutiveBreakerOptions extends RecoveryOptions {
    failureThreshold: number;
}

export interface ConsecutiveBreakerState extends BreakerCore {
    failures: number;
}

export function consecutiveBreaker(
    options: ConsecutiveBreakerOptions
): Breaker<ConsecutiveBreakerState> {
    const config = recovery(options);
    const failureThreshold = assertCount(options.failureThreshold, 'failureThreshold');

    if (failureThreshold === Infinity) {
        throw new TypeError('retry-primitives: failureThreshold must be finite — a breaker trips');
    }

    const clear = (state: ConsecutiveBreakerState): ConsecutiveBreakerState =>
        state.failures === 0 ? state : { ...state, failures: 0 };

    const trip = (state: ConsecutiveBreakerState, now: number): ConsecutiveBreakerState =>
        clear(open(state, now));

    return {
        init: now => ({
            status: 'closed',
            changedAt: now,
            probes: 0,
            successes: 0,
            failures: 0,
        }),

        request: (state, now) => request(state, now, config),

        peek: (state, now) => request(state, now, config).verdict,

        succeed(state, now) {
            if (state.status === 'halfOpen') {
                const next = probeSucceeded(state, now, config);

                return next.status === 'closed' ? clear(next) : next;
            }
            if (state.status === 'open') return state;

            return clear(state);
        },

        fail(state, now) {
            if (state.status === 'open') return state;
            if (state.status === 'halfOpen') return trip(state, now);

            const failures = state.failures + 1;

            return failures >= failureThreshold ? trip(state, now) : { ...state, failures };
        },
    };
}
