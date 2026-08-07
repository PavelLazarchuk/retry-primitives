import type { Outcome } from '../core/types';
import { retryAfterOf, type HeaderBag } from './retryAfter';

export function isRetryableStatus(status: number): boolean {
    if (status === 408 || status === 425 || status === 429) return true;
    if (status < 500 || status > 599) return false;

    return status !== 501 && status !== 505;
}

const IDEMPOTENT = new Set(['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'TRACE']);

export function isIdempotentMethod(method: string): boolean {
    return IDEMPOTENT.has(method.toUpperCase());
}

const NOT_PROCESSED = new Set([429, 503]);

export interface HttpResponseLike {
    status: number;
    headers?: HeaderBag | null;
}

export interface HttpOutcomeOptions {
    method?: string;
    idempotent?: boolean;
}

export function httpOutcome(
    response: HttpResponseLike,
    now: number,
    options: HttpOutcomeOptions = {}
): Outcome {
    const retryAfterMs = retryAfterOf(response.headers, now);
    const safe =
        options.idempotent ??
        (options.method === undefined ||
            isIdempotentMethod(options.method) ||
            NOT_PROCESSED.has(response.status));

    const retryable = isRetryableStatus(response.status) && safe;

    return retryAfterMs === undefined ? { retryable } : { retryable, retryAfterMs };
}
