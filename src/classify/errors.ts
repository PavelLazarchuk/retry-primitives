import type { Outcome } from '../core/types';

const NETWORK_CODES = new Set([
    'ECONNABORTED',
    'ECONNREFUSED',
    'ECONNRESET',
    'EADDRINUSE',
    'EAI_AGAIN',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'EPIPE',
    'EPROTO',
    'ETIMEDOUT',
    'UND_ERR_BODY_TIMEOUT',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_SOCKET',
]);

export function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

export function isTimeoutError(error: unknown): boolean {
    return error instanceof Error && error.name === 'TimeoutError';
}

export function isNetworkError(error: unknown, depth = 4): boolean {
    if (depth <= 0 || !(error instanceof Error) || isAbortError(error)) return false;

    const code = (error as Error & { code?: unknown }).code;
    if (typeof code === 'string' && NETWORK_CODES.has(code)) return true;

    if (
        error.name === 'TypeError' &&
        /^(?:fetch failed|failed to fetch|load failed|networkerror\b|network request failed|the network connection was lost)/i.test(
            error.message
        )
    ) {
        return true;
    }

    return isNetworkError((error as Error & { cause?: unknown }).cause, depth - 1);
}

export function errorOutcome(error: unknown): Outcome {
    return { retryable: isNetworkError(error) || isTimeoutError(error) };
}
