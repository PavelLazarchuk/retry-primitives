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

    /**
     * `instanceof` matches by name rather than by prototype, because there is
     * more than one copy of this class in a normal install: the CJS build gives
     * each entry point its own, so an error thrown by `retry-primitives/async`
     * would not be `instanceof` the class imported from `retry-primitives` — a
     * `catch` that falls silently through to a rethrow. Name matching makes
     * every copy agree, and works across realms for free.
     *
     * Subclasses keep the ordinary prototype check, so extending this stays
     * predictable.
     */
    static [Symbol.hasInstance](value: unknown): boolean {
        return this === CircuitOpenError
            ? isCircuitOpenError(value)
            : Function.prototype[Symbol.hasInstance].call(this, value);
    }
}

export function isCircuitOpenError(error: unknown): error is CircuitOpenError {
    return error instanceof Error && error.name === 'CircuitOpenError';
}
