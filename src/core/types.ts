export type StopReason = 'maxAttempts' | 'deadline' | 'nonRetryable' | 'retryAfter';

export interface RetryState {
    attempts: number;
    startedAt: number;
    prevDelayMs: number;
}

export interface Outcome {
    retryable?: boolean;
    retryAfterMs?: number;
}

export interface Decision {
    retry: boolean;
    delayMs: number;
    attempts: number;
    remainingMs: number;
    reason?: StopReason;
}

export interface Policy {
    init(now: number): RetryState;
    next(
        state: RetryState,
        now: number,
        outcome?: Outcome
    ): { state: RetryState; decision: Decision };
    peek(state: RetryState, now: number, outcome?: Outcome): Decision;
}

export type BreakerStatus = 'closed' | 'open' | 'halfOpen';

export interface BreakerVerdict {
    ok: boolean;
    status: BreakerStatus;
    retryAfterMs: number;
}

export interface Breaker<S> {
    init(now: number): S;
    request(state: S, now: number): { state: S; verdict: BreakerVerdict };
    succeed(state: S, now: number): S;
    fail(state: S, now: number): S;
    peek(state: S, now: number): BreakerVerdict;
}
