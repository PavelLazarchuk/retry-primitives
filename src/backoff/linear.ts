import type { Policy } from '../core/types';
import { assertPositive } from '../core/validate';
import { backoff, type BackoffOptions } from './policy';

export interface LinearOptions extends BackoffOptions {
    baseMs: number;
}

export function linear(options: LinearOptions): Policy {
    const baseMs = assertPositive(options.baseMs, 'baseMs');

    return backoff(attempt => baseMs * attempt, options);
}
