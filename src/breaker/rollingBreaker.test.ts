import { describe, expect, it } from 'vitest';

import { T0 } from '../testUtils';
import { rollingBreaker, type RollingBreakerState } from './rollingBreaker';

const record = (
    breaker: ReturnType<typeof rollingBreaker>,
    state: RollingBreakerState,
    now: number,
    outcomes: string
): RollingBreakerState => {
    let next = state;
    for (const outcome of outcomes) {
        next = outcome === 'x' ? breaker.fail(next, now) : breaker.succeed(next, now);
    }
    return next;
};

describe('rollingBreaker', () => {
    const make = () =>
        rollingBreaker({
            windowMs: 10_000,
            failureRatio: 0.5,
            minimumThroughput: 10,
            openMs: 1_000,
        });

    it('trips on the ratio, not on a run', () => {
        const breaker = make();
        const state = record(breaker, breaker.init(T0), T0, 'ox'.repeat(5));

        expect(state.status).toBe('open');
    });

    it('waits for minimumThroughput before it trusts the ratio', () => {
        const breaker = make();
        const state = record(breaker, breaker.init(T0), T0, 'xxxxxxxxx');

        expect(state.status).toBe('closed');
        expect(breaker.fail(state, T0).status).toBe('open');
    });

    it('stays closed while the failure ratio is under the threshold', () => {
        const breaker = make();
        const state = record(breaker, breaker.init(T0), T0, 'ooooooooooooxxxx');

        expect(state.status).toBe('closed');
    });

    it('forgets calls older than two windows', () => {
        const breaker = rollingBreaker({
            windowMs: 1_000,
            failureRatio: 1,
            minimumThroughput: 6,
            openMs: 1_000,
        });

        let state = record(breaker, breaker.init(T0), T0, 'xxx');
        expect(state.status).toBe('closed');

        state = record(breaker, state, T0 + 2_001, 'xxx');
        expect(state.status).toBe('closed');

        state = record(breaker, state, T0 + 2_001, 'xxx');
        expect(state.status).toBe('open');
    });

    it('weights the previous window by how much of it still overlaps', () => {
        const breaker = rollingBreaker({
            windowMs: 1_000,
            failureRatio: 0.5,
            minimumThroughput: 4,
            openMs: 1_000,
        });

        const warm = record(breaker, breaker.init(T0), T0, 'oooo');
        const half = record(breaker, warm, T0 + 1_500, 'xx');
        expect(half.status).toBe('open');

        const cold = record(breaker, warm, T0 + 2_500, 'xx');
        expect(cold.status).toBe('closed');
        expect(cold.prevOk).toBe(0);
    });

    it('starts a reopened breaker with an empty ledger', () => {
        const breaker = make();
        const tripped = record(breaker, breaker.init(T0), T0, 'x'.repeat(10));
        expect(tripped.status).toBe('open');

        const probing = breaker.request(tripped, T0 + 1_000).state;
        const closed = breaker.succeed(probing, T0 + 1_000);

        expect(closed.status).toBe('closed');
        expect(closed).toMatchObject({ prevOk: 0, prevFail: 0, currOk: 0, currFail: 0 });
        expect(record(breaker, closed, T0 + 1_000, 'xxxxx').status).toBe('closed');
    });

    it('rejects nonsense options with a TypeError', () => {
        expect(() => rollingBreaker({ windowMs: 0, openMs: 1 })).toThrow(TypeError);
        expect(() => rollingBreaker({ windowMs: 1, openMs: 1, failureRatio: 0 })).toThrow(
            TypeError
        );
        expect(() => rollingBreaker({ windowMs: 1, openMs: 1, failureRatio: 1.5 })).toThrow(
            TypeError
        );
        expect(() =>
            rollingBreaker({ windowMs: 1, openMs: 1, minimumThroughput: Infinity })
        ).toThrow(TypeError);
    });
});
