import type { BreakerStatus } from '../core/types';

export class CircuitOpenError extends Error {
    readonly status: BreakerStatus;
    readonly retryAfterMs: number;

    constructor(status: BreakerStatus, retryAfterMs: number) {
        super(`retry-primitives: circuit is ${status}, retry in ${retryAfterMs}ms`);
        this.name = 'CircuitOpenError';
        this.status = status;
        this.retryAfterMs = retryAfterMs;
    }
}

export function isCircuitOpenError(error: unknown): error is CircuitOpenError {
    return error instanceof Error && error.name === 'CircuitOpenError';
}
