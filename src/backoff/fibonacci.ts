import type { Policy } from '../core/types';
import { assertPositive } from '../core/validate';
import { backoff, type BackoffOptions } from './policy';

export interface FibonacciOptions extends BackoffOptions {
    baseMs: number;
}

function fib(n: number): number {
    let a = 1;
    let b = 1;
    for (let i = 1; i < n && b < Number.MAX_SAFE_INTEGER; i++) {
        const next = a + b;
        a = b;
        b = next;
    }
    return a;
}

export function fibonacci(options: FibonacciOptions): Policy {
    const baseMs = assertPositive(options.baseMs, 'baseMs');

    return backoff(attempt => baseMs * fib(attempt), options);
}
