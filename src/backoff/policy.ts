import type { Decision, Outcome, Policy, RetryState, StopReason } from '../core/types';
import { assertBound, assertCount, assertDuration } from '../core/validate';

export type JitterMode = 'none' | 'full' | 'equal';

export interface BackoffOptions {
    maxAttempts?: number;
    deadlineMs?: number;
    maxDelayMs?: number;
    maxRetryAfterMs?: number;
    jitter?: JitterMode;
    random?: () => number;
}

export type DelayFor = (attempt: number, prevDelayMs: number, random: () => number) => number;

const applyJitter = (delayMs: number, mode: JitterMode, random: () => number): number => {
    if (mode === 'full') return random() * delayMs;
    if (mode === 'equal') return delayMs / 2 + (random() * delayMs) / 2;
    return delayMs;
};

export function backoff(delayFor: DelayFor, options: BackoffOptions = {}): Policy {
    const maxAttempts = assertCount(options.maxAttempts ?? Infinity, 'maxAttempts');
    const deadlineMs = assertBound(options.deadlineMs ?? Infinity, 'deadlineMs');
    const maxDelayMs = assertBound(options.maxDelayMs ?? 30_000, 'maxDelayMs');
    const maxRetryAfterMs = assertBound(options.maxRetryAfterMs ?? Infinity, 'maxRetryAfterMs');
    const jitter = options.jitter ?? 'full';
    const random = options.random ?? Math.random;

    if (maxAttempts === Infinity && deadlineMs === Infinity && options.maxAttempts === undefined) {
        throw new TypeError(
            'retry-primitives: a policy needs a stopping condition — pass maxAttempts or deadlineMs, ' +
                'or maxAttempts: Infinity to retry forever on purpose'
        );
    }

    function evaluate(state: RetryState, now: number, outcome?: Outcome) {
        const attempts = state.attempts + 1;
        const elapsed = Math.max(0, now - state.startedAt);
        const remainingMs = deadlineMs === Infinity ? Infinity : Math.max(0, deadlineMs - elapsed);

        const stop = (reason: StopReason) => {
            const decision: Decision = { retry: false, delayMs: 0, attempts, remainingMs, reason };
            return { state, decision };
        };

        if (outcome?.retryable === false) return stop('nonRetryable');
        if (attempts >= maxAttempts) return stop('maxAttempts');

        const curve = Math.max(0, delayFor(attempts, state.prevDelayMs, random));
        let delayMs = Math.round(applyJitter(Math.min(curve, maxDelayMs), jitter, random));

        if (outcome?.retryAfterMs !== undefined) {
            const retryAfterMs = assertDuration(outcome.retryAfterMs, 'retryAfterMs');
            if (retryAfterMs > maxRetryAfterMs) return stop('retryAfter');
            delayMs = Math.max(delayMs, retryAfterMs);
        }

        if (!Number.isFinite(delayMs)) {
            throw new RangeError(
                `retry-primitives: the delay for attempt ${attempts} is not finite — cap it with maxDelayMs, or maxRetryAfterMs for a server-supplied delay`
            );
        }

        if (delayMs >= remainingMs) return stop('deadline');

        const decision: Decision = { retry: true, delayMs, attempts, remainingMs };
        return { state: { attempts, startedAt: state.startedAt, prevDelayMs: delayMs }, decision };
    }

    return {
        init: now => ({ attempts: 0, startedAt: now, prevDelayMs: 0 }),
        next: evaluate,
        peek: (state, now, outcome) => evaluate(state, now, outcome).decision,
    };
}
