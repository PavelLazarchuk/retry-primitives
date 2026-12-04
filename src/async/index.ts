import { CircuitOpenError } from '../breaker/errors';
import { isAbortError } from '../classify/errors';
import type { BreakerCore } from '../breaker/machine';
import type { Breaker, BreakerStatus, Decision, Outcome, Policy } from '../core/types';

const abort = () => new DOMException('This operation was aborted', 'AbortError');

const MAX_TIMEOUT = 2_147_483_647;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(abort());

        let remaining = ms;
        let timer: ReturnType<typeof setTimeout>;

        const tick = () => {
            const slice = Math.min(remaining, MAX_TIMEOUT);
            remaining -= slice;
            timer = setTimeout(remaining > 0 ? tick : done, slice);
        };
        function done() {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }
        function onAbort() {
            clearTimeout(timer);
            reject(abort());
        }

        signal?.addEventListener('abort', onAbort, { once: true });
        tick();
    });
}

export interface RetryContext {
    attempt: number;
    signal?: AbortSignal;
}

export interface ClassifyContext {
    attempt: number;
    now: number;
}

export interface RetryInfo {
    error: unknown;
    decision: Decision;
}

export interface RetryOptions {
    policy: Policy;
    signal?: AbortSignal;
    now?: () => number;
    classify?: (error: unknown, context: ClassifyContext) => Outcome | boolean | undefined | void;
    onRetry?: (info: RetryInfo) => void;
    onGiveUp?: (info: RetryInfo) => void;
}

const toOutcome = (value: Outcome | boolean | undefined | void): Outcome =>
    typeof value === 'boolean' ? { retryable: value } : (value ?? {});

export async function retry<T>(
    fn: (context: RetryContext) => Promise<T>,
    options: RetryOptions
): Promise<T> {
    const clock = options.now ?? (() => Date.now());
    const signal = options.signal;
    let state = options.policy.init(clock());

    for (;;) {
        if (signal?.aborted) throw abort();

        const attempt = state.attempts + 1;
        try {
            return await fn({ attempt, signal });
        } catch (error) {
            const now = clock();
            const outcome = toOutcome(
                options.classify?.(error, { attempt, now }) ?? { retryable: !isAbortError(error) }
            );

            const { state: next, decision } = options.policy.next(state, now, outcome);
            if (!decision.retry) {
                options.onGiveUp?.({ error, decision });
                throw error;
            }
            if (!Number.isFinite(decision.delayMs)) {
                throw new RangeError(
                    'retry-primitives: the policy asked for an infinite delay — cap it with maxDelayMs',
                    { cause: error }
                );
            }

            options.onRetry?.({ error, decision });
            state = next;
            await sleep(decision.delayMs, signal);
        }
    }
}

export interface ProtectOptions<S> {
    now?: () => number;
    state?: S;
    onChange?: (state: S) => void;
    isFailure?: (error: unknown) => boolean;
}

export interface Protected<S> {
    call<T>(fn: () => Promise<T>): Promise<T>;
    state(): S;
    load(state: S): void;
    status(): BreakerStatus;
}

export function protect<S>(breaker: Breaker<S>, options: ProtectOptions<S> = {}): Protected<S> {
    const clock = options.now ?? (() => Date.now());
    const isFailure = options.isFailure ?? (error => !isAbortError(error));
    let current = options.state ?? breaker.init(clock());

    const samePhase = (a: S, b: S) => {
        const left = a as Partial<BreakerCore> | null | undefined;
        const right = b as Partial<BreakerCore> | null | undefined;
        return left?.status === right?.status && left?.changedAt === right?.changedAt;
    };

    const commit = (next: S) => {
        if (next === current) return;

        current = next;
        options.onChange?.(next);
    };

    return {
        state: () => current,
        load: state => void (current = state),
        status: () => breaker.peek(current, clock()).status,

        async call<T>(fn: () => Promise<T>): Promise<T> {
            const { state, verdict } = breaker.request(current, clock());
            commit(state);

            if (!verdict.ok) throw new CircuitOpenError(verdict.status, verdict.retryAfterMs);

            const admitted = current;

            try {
                const result = await fn();
                if (samePhase(admitted, current)) commit(breaker.succeed(current, clock()));

                return result;
            } catch (error) {
                if (isFailure(error) && samePhase(admitted, current)) {
                    commit(breaker.fail(current, clock()));
                }

                throw error;
            }
        },
    };
}

export { CircuitOpenError, isCircuitOpenError } from '../breaker/errors';
