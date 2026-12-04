import { describe, expect, it } from 'vitest';

import { T0 } from '../testUtils';
import { errorOutcome, isAbortError, isNetworkError, isTimeoutError } from './errors';
import { httpOutcome, isIdempotentMethod, isRetryableStatus } from './http';
import { parseRetryAfter, retryAfterOf } from './retryAfter';

const headers = (bag: Record<string, string>) => ({
    get: (name: string) => bag[name.toLowerCase()] ?? null,
});

describe('parseRetryAfter', () => {
    it('reads delta-seconds', () => {
        expect(parseRetryAfter('120', T0)).toBe(120_000);
        expect(parseRetryAfter('0', T0)).toBe(0);
        expect(parseRetryAfter('  30  ', T0)).toBe(30_000);
    });

    it('reads an HTTP-date relative to the clock it was given', () => {
        const at = new Date(T0 + 90_000).toUTCString();

        expect(parseRetryAfter(at, T0)).toBe(90_000);
        expect(parseRetryAfter(at, T0 + 30_000)).toBe(60_000);
    });

    it('never returns a negative wait for a date already past', () => {
        expect(parseRetryAfter(new Date(T0 - 60_000).toUTCString(), T0)).toBe(0);
    });

    it('returns undefined for anything absent or malformed', () => {
        for (const value of [null, undefined, '', '   ', 'soon', '-5', '1.5', '120s']) {
            expect(parseRetryAfter(value, T0)).toBeUndefined();
        }
    });

    it('reads the header off a Headers-shaped object', () => {
        expect(retryAfterOf(headers({ 'retry-after': '5' }), T0)).toBe(5_000);
        expect(retryAfterOf(headers({}), T0)).toBeUndefined();
        expect(retryAfterOf(null, T0)).toBeUndefined();
    });
});

describe('isRetryableStatus', () => {
    it('retries the statuses that mean "later"', () => {
        for (const status of [408, 425, 429, 500, 502, 503, 504]) {
            expect(isRetryableStatus(status)).toBe(true);
        }
    });

    it('gives up on the ones that describe the request itself', () => {
        for (const status of [200, 301, 400, 401, 403, 404, 409, 422, 501, 505]) {
            expect(isRetryableStatus(status)).toBe(false);
        }
    });
});

describe('httpOutcome', () => {
    it('carries Retry-After into the outcome', () => {
        const outcome = httpOutcome({ status: 429, headers: headers({ 'retry-after': '2' }) }, T0);

        expect(outcome).toEqual({ retryable: true, retryAfterMs: 2_000 });
    });

    it('omits retryAfterMs entirely when the header is absent', () => {
        expect(httpOutcome({ status: 503 }, T0)).toEqual({ retryable: true });
    });

    it('refuses to retry a non-idempotent request the server may have acted on', () => {
        expect(httpOutcome({ status: 500 }, T0, { method: 'POST' }).retryable).toBe(false);
        expect(httpOutcome({ status: 500 }, T0, { method: 'GET' }).retryable).toBe(true);
        expect(httpOutcome({ status: 500 }, T0).retryable).toBe(true);
    });

    it('retries a POST on a status that promises the server did nothing', () => {
        expect(httpOutcome({ status: 429 }, T0, { method: 'POST' }).retryable).toBe(true);
        expect(httpOutcome({ status: 503 }, T0, { method: 'POST' }).retryable).toBe(true);
    });

    it('lets an idempotency key override the method', () => {
        const outcome = httpOutcome({ status: 500 }, T0, { method: 'POST', idempotent: true });
        expect(outcome.retryable).toBe(true);
    });

    it('knows which methods are idempotent', () => {
        expect(isIdempotentMethod('get')).toBe(true);
        expect(isIdempotentMethod('DELETE')).toBe(true);
        expect(isIdempotentMethod('POST')).toBe(false);
        expect(isIdempotentMethod('PATCH')).toBe(false);
    });
});

describe('error classification', () => {
    const withCode = (code: string) => Object.assign(new Error(code), { code });

    it('recognises transport failures by code', () => {
        expect(isNetworkError(withCode('ECONNRESET'))).toBe(true);
        expect(isNetworkError(withCode('UND_ERR_SOCKET'))).toBe(true);
        expect(isNetworkError(withCode('ERR_INVALID_ARG_TYPE'))).toBe(false);
    });

    it('digs the code out of a cause chain, which is where fetch puts it', () => {
        const failure = new TypeError('fetch failed');
        (failure as Error & { cause?: unknown }).cause = withCode('ECONNREFUSED');

        expect(isNetworkError(failure)).toBe(true);
    });

    it('recognises the fetch failure message of every major browser', () => {
        for (const message of [
            'Failed to fetch',
            'NetworkError when attempting to fetch resource.',
            'Load failed',
            'Network request failed',
            'The network connection was lost.',
        ]) {
            expect(isNetworkError(new TypeError(message)), message).toBe(true);
        }
    });

    it('does not mistake a programming error that mentions the network for a network failure', () => {
        const bug = new TypeError("Cannot read properties of undefined (reading 'network')");

        expect(isNetworkError(bug)).toBe(false);
        expect(errorOutcome(bug)).toEqual({ retryable: false });
    });

    it('survives a cause chain that loops', () => {
        const looping = new Error('outer') as Error & { cause?: unknown };
        looping.cause = looping;

        expect(isNetworkError(looping)).toBe(false);
    });

    it('never treats a deliberate abort as retryable', () => {
        const aborted = new DOMException('aborted', 'AbortError');

        expect(isAbortError(aborted)).toBe(true);
        expect(isNetworkError(aborted)).toBe(false);
        expect(errorOutcome(aborted)).toEqual({ retryable: false });
    });

    it('treats an elapsed timeout as retryable', () => {
        const timedOut = new DOMException('timed out', 'TimeoutError');

        expect(isTimeoutError(timedOut)).toBe(true);
        expect(errorOutcome(timedOut)).toEqual({ retryable: true });
    });

    it('gives up on anything that is not a transport failure', () => {
        expect(errorOutcome(new TypeError('x.map is not a function'))).toEqual({
            retryable: false,
        });
        expect(errorOutcome('not even an error')).toEqual({ retryable: false });
    });
});
