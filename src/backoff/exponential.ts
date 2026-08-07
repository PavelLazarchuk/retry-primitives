import type { Policy } from '../core/types';
import { assertPositive } from '../core/validate';
import { backoff, type BackoffOptions } from './policy';

export interface ExponentialOptions extends BackoffOptions {
    baseMs: number;
    factor?: number;
}

export function exponential(options: ExponentialOptions): Policy {
    const baseMs = assertPositive(options.baseMs, 'baseMs');
    const factor = assertPositive(options.factor ?? 2, 'factor');

    return backoff(attempt => baseMs * Math.pow(factor, attempt - 1), options);
}
