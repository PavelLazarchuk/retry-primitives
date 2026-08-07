import { describe, expect, it } from 'vitest';

import { CircuitOpenError, isCircuitOpenError } from './errors';

class ForeignCircuitOpenError extends Error {
    constructor() {
        super('retry-primitives: circuit is open, retry in 1ms');
        this.name = 'CircuitOpenError';
    }
}

describe('CircuitOpenError', () => {
    it('carries the verdict that refused the call', () => {
        const error = new CircuitOpenError('halfOpen', 250);

        expect(error.status).toBe('halfOpen');
        expect(error.retryAfterMs).toBe(250);
        expect(error.name).toBe('CircuitOpenError');
        expect(error.message).toBe('retry-primitives: circuit is halfOpen, retry in 250ms');
        expect(error).toBeInstanceOf(Error);
    });

    it('recognizes its own instances', () => {
        const error = new CircuitOpenError('open', 1);

        expect(error instanceof CircuitOpenError).toBe(true);
        expect(isCircuitOpenError(error)).toBe(true);
    });

    it('recognizes a copy of itself from another bundle', () => {
        const foreign = new ForeignCircuitOpenError();

        expect(foreign instanceof CircuitOpenError).toBe(true);
        expect(isCircuitOpenError(foreign)).toBe(true);
    });

    it('turns down anything else, including a bare Error', () => {
        for (const value of [new Error('nope'), new TypeError('nope'), null, undefined, {}, 'x']) {
            expect(value instanceof CircuitOpenError).toBe(false);
            expect(isCircuitOpenError(value)).toBe(false);
        }
    });

    it('leaves a subclass with the ordinary prototype check', () => {
        class Narrower extends CircuitOpenError {}

        const narrower = new Narrower('open', 1);
        expect(narrower instanceof Narrower).toBe(true);
        expect(narrower instanceof CircuitOpenError).toBe(true);

        expect(new CircuitOpenError('open', 1) instanceof Narrower).toBe(false);
        expect(new ForeignCircuitOpenError() instanceof Narrower).toBe(false);
    });
});
