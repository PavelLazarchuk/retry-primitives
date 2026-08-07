import type { Policy } from '../core/types';
import { assertPositive } from '../core/validate';
import { backoff, type BackoffOptions } from './policy';

export interface ConstantOptions extends BackoffOptions {
    delayMs: number;
}

export function constant(options: ConstantOptions): Policy {
    const delayMs = assertPositive(options.delayMs, 'delayMs');

    return backoff(() => delayMs, options);
}
