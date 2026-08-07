import { describe, expect, it } from 'vitest';

import type { Breaker } from '../core/types';
import { clone, failTimes, T0 } from '../testUtils';
import { consecutiveBreaker } from './consecutiveBreaker';
import { forceClose, forceOpen } from './index';
import type { RecoveryOptions } from './machine';
import { rollingBreaker } from './rollingBreaker';

const OPEN_MS = 1_000;
const TRIP_AT = 3;

interface Case {
    name: string;
    make: (options?: Partial<RecoveryOptions>) => Breaker<any>;
}

const cases: Case[] = [
    {
        name: 'consecutiveBreaker',
        make: (o = {}) => consecutiveBreaker({ failureThreshold: TRIP_AT, openMs: OPEN_MS, ...o }),
    },
    {
        name: 'rollingBreaker',
        make: (o = {}) =>
            rollingBreaker({
                windowMs: 60_000,
                failureRatio: 1,
                minimumThroughput: TRIP_AT,
                openMs: OPEN_MS,
                ...o,
            }),
    },
];

describe.each(cases)('$name contract', ({ make }) => {
    it('starts closed and admits calls', () => {
        const breaker = make();
        const state = breaker.init(T0);

        expect(breaker.peek(state, T0)).toEqual({ ok: true, status: 'closed', retryAfterMs: 0 });
        expect(breaker.request(state, T0).state).toBe(state);
    });

    it('trips after the configured failures and refuses for openMs', () => {
        const breaker = make();
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);

        expect(breaker.peek(tripped, T0)).toEqual({
            ok: false,
            status: 'open',
            retryAfterMs: OPEN_MS,
        });
        expect(breaker.peek(tripped, T0 + 400).retryAfterMs).toBe(600);
        expect(breaker.request(tripped, T0 + 999).verdict.ok).toBe(false);
    });

    it('leaves the state reference untouched when it refuses', () => {
        const breaker = make();
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);
        const snapshot = clone(tripped);

        const refused = breaker.request(tripped, T0 + 100);

        expect(refused.verdict.ok).toBe(false);
        expect(refused.state).toBe(tripped);
        expect(tripped).toEqual(snapshot);
    });

    it('admits one probe once openMs has passed', () => {
        const breaker = make();
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);
        const at = T0 + OPEN_MS;

        const first = breaker.request(tripped, at);
        expect(first.verdict).toEqual({ ok: true, status: 'halfOpen', retryAfterMs: 0 });
        expect(first.state.status).toBe('halfOpen');

        const second = breaker.request(first.state, at);
        expect(second.verdict.ok).toBe(false);
        expect(second.verdict.status).toBe('halfOpen');
        expect(second.verdict.retryAfterMs).toBe(OPEN_MS);
    });

    it('closes when the probe succeeds', () => {
        const breaker = make();
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);
        const probing = breaker.request(tripped, T0 + OPEN_MS).state;

        const closed = breaker.succeed(probing, T0 + OPEN_MS);

        expect(closed.status).toBe('closed');
        expect(breaker.peek(closed, T0 + OPEN_MS).ok).toBe(true);
    });

    it('starts a recovered breaker on a clean slate, however it was opened', () => {
        const breaker = make();
        const banked = failTimes(breaker, breaker.init(T0), T0, TRIP_AT - 1);
        const probing = breaker.request(forceOpen(banked, T0), T0 + OPEN_MS);

        expect(probing.verdict.ok).toBe(true);
        const closed = breaker.succeed(probing.state, T0 + OPEN_MS);
        expect(closed.status).toBe('closed');

        expect(breaker.fail(closed, T0 + OPEN_MS).status).toBe('closed');
    });

    it('re-opens on the first failed probe, without another full run', () => {
        const breaker = make();
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);
        const probing = breaker.request(tripped, T0 + OPEN_MS).state;

        const reopened = breaker.fail(probing, T0 + OPEN_MS);

        expect(reopened.status).toBe('open');
        expect(breaker.peek(reopened, T0 + OPEN_MS).retryAfterMs).toBe(OPEN_MS);
    });

    it('needs successThreshold probes to close', () => {
        const breaker = make({ halfOpenProbes: 2, successThreshold: 2 });
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);
        const at = T0 + OPEN_MS;

        let state = breaker.request(tripped, at).state;
        const second = breaker.request(state, at);
        expect(second.verdict.ok).toBe(true);
        state = second.state;

        state = breaker.succeed(state, at);
        expect(state.status).toBe('halfOpen');

        state = breaker.succeed(state, at);
        expect(state.status).toBe('closed');
    });

    it('starts a fresh trial when probes never report back', () => {
        const breaker = make({ halfOpenMs: 500 });
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);
        const probing = breaker.request(tripped, T0 + OPEN_MS).state;

        expect(breaker.peek(probing, T0 + OPEN_MS + 499).ok).toBe(false);
        expect(breaker.peek(probing, T0 + OPEN_MS + 499).retryAfterMs).toBe(1);

        const retried = breaker.request(probing, T0 + OPEN_MS + 500);
        expect(retried.verdict.ok).toBe(true);
        expect(retried.state.probes).toBe(1);
    });

    it('ignores outcomes recorded while open', () => {
        const breaker = make();
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);

        expect(breaker.succeed(tripped, T0 + 10)).toBe(tripped);
        expect(breaker.fail(tripped, T0 + 10)).toBe(tripped);
        expect(breaker.peek(tripped, T0 + 10).ok).toBe(false);
    });

    it('behaves identically after a JSON round-trip', () => {
        const breaker = make();
        const live = failTimes(breaker, breaker.init(T0), T0, TRIP_AT - 1);
        const revived = clone(live);

        expect(revived).toEqual(live);
        expect(breaker.fail(revived, T0).status).toBe(breaker.fail(live, T0).status);
        expect(breaker.request(revived, T0).verdict).toEqual(breaker.request(live, T0).verdict);
        expect(breaker.succeed(revived, T0)).toEqual(breaker.succeed(live, T0));
    });

    it('tolerates a clock that jumped backwards', () => {
        const breaker = make();
        const tripped = failTimes(breaker, breaker.init(T0), T0, TRIP_AT);

        const verdict = breaker.peek(tripped, T0 - 60_000);

        expect(verdict.ok).toBe(false);
        expect(verdict.retryAfterMs).toBe(OPEN_MS);
    });

    it('can be opened and closed by hand', () => {
        const breaker = make();
        const state = breaker.init(T0);

        const opened = forceOpen(state, T0);
        expect(breaker.peek(opened, T0)).toEqual({
            ok: false,
            status: 'open',
            retryAfterMs: OPEN_MS,
        });

        expect(breaker.peek(forceClose(opened, T0), T0).ok).toBe(true);
    });

    it('rejects nonsense options with a TypeError', () => {
        expect(() => make({ openMs: 0 })).toThrow(TypeError);
        expect(() => make({ halfOpenProbes: 0 })).toThrow(TypeError);
        expect(() => make({ halfOpenProbes: Infinity })).toThrow(TypeError);
        expect(() => make({ halfOpenProbes: 1, successThreshold: 2 })).toThrow(TypeError);
        expect(() => make({ halfOpenMs: -1 })).toThrow(TypeError);
    });
});

describe('consecutiveBreaker', () => {
    it('forgets the run as soon as one call succeeds', () => {
        const breaker = consecutiveBreaker({ failureThreshold: 3, openMs: OPEN_MS });
        let state = failTimes(breaker, breaker.init(T0), T0, 2);

        state = breaker.succeed(state, T0);
        expect(state.failures).toBe(0);

        state = failTimes(breaker, state, T0, 2);
        expect(state.status).toBe('closed');
        expect(breaker.fail(state, T0).status).toBe('open');
    });

    it('does not allocate on a success that changes nothing', () => {
        const breaker = consecutiveBreaker({ failureThreshold: 3, openMs: OPEN_MS });
        const state = breaker.init(T0);

        expect(breaker.succeed(state, T0)).toBe(state);
    });

    it('rejects a threshold that can never be reached', () => {
        expect(() => consecutiveBreaker({ failureThreshold: Infinity, openMs: 1 })).toThrow(
            TypeError
        );
        expect(() => consecutiveBreaker({ failureThreshold: 0, openMs: 1 })).toThrow(TypeError);
    });
});
