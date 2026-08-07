import type { BreakerStatus, BreakerVerdict } from '../core/types';
import { assertCount, assertPositive } from '../core/validate';

export interface BreakerCore {
    status: BreakerStatus;
    changedAt: number;
    probes: number;
    successes: number;
}

export interface RecoveryOptions {
    openMs: number;
    halfOpenProbes?: number;
    successThreshold?: number;
    halfOpenMs?: number;
}

export interface Recovery {
    openMs: number;
    halfOpenProbes: number;
    successThreshold: number;
    halfOpenMs: number;
}

export function recovery(options: RecoveryOptions): Recovery {
    const openMs = assertPositive(options.openMs, 'openMs');
    const halfOpenProbes = assertCount(options.halfOpenProbes ?? 1, 'halfOpenProbes');
    const successThreshold = assertCount(
        options.successThreshold ?? halfOpenProbes,
        'successThreshold'
    );

    if (halfOpenProbes === Infinity) {
        throw new TypeError('retry-primitives: halfOpenProbes must be finite — it bounds a trial');
    }
    if (successThreshold > halfOpenProbes) {
        throw new TypeError(
            `retry-primitives: successThreshold ${successThreshold} can never be reached with ` +
                `halfOpenProbes ${halfOpenProbes}`
        );
    }

    return {
        openMs,
        halfOpenProbes,
        successThreshold,
        halfOpenMs: assertPositive(options.halfOpenMs ?? openMs, 'halfOpenMs'),
    };
}

const patch = <S extends BreakerCore>(state: S, changes: Partial<BreakerCore>): S =>
    ({ ...state, ...changes }) as S;

export function open<S extends BreakerCore>(state: S, now: number): S {
    return patch(state, { status: 'open', changedAt: now, probes: 0, successes: 0 });
}

export function close<S extends BreakerCore>(state: S, now: number): S {
    return patch(state, { status: 'closed', changedAt: now, probes: 0, successes: 0 });
}

function probe<S extends BreakerCore>(state: S, now: number, fresh: boolean): S {
    return fresh
        ? patch(state, { status: 'halfOpen', changedAt: now, probes: 1, successes: 0 })
        : patch(state, { status: 'halfOpen', probes: state.probes + 1 });
}

export function probeSucceeded<S extends BreakerCore>(state: S, now: number, config: Recovery): S {
    const successes = state.successes + 1;
    return successes >= config.successThreshold ? close(state, now) : patch(state, { successes });
}

const verdict = (ok: boolean, status: BreakerStatus, retryAfterMs: number): BreakerVerdict => ({
    ok,
    status,
    retryAfterMs,
});

export function request<S extends BreakerCore>(
    state: S,
    now: number,
    config: Recovery
): { state: S; verdict: BreakerVerdict } {
    if (state.status === 'closed') {
        return { state, verdict: verdict(true, 'closed', 0) };
    }

    const elapsed = Math.max(0, now - state.changedAt);

    if (state.status === 'open') {
        return elapsed < config.openMs
            ? { state, verdict: verdict(false, 'open', config.openMs - elapsed) }
            : { state: probe(state, now, true), verdict: verdict(true, 'halfOpen', 0) };
    }

    if (state.probes < config.halfOpenProbes) {
        return { state: probe(state, now, false), verdict: verdict(true, 'halfOpen', 0) };
    }

    return elapsed < config.halfOpenMs
        ? { state, verdict: verdict(false, 'halfOpen', config.halfOpenMs - elapsed) }
        : { state: probe(state, now, true), verdict: verdict(true, 'halfOpen', 0) };
}
