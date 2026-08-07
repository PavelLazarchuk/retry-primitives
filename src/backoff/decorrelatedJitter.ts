import type { Policy } from '../core/types';
import { assertPositive } from '../core/validate';
import { backoff, type BackoffOptions } from './policy';

export interface DecorrelatedJitterOptions extends Omit<BackoffOptions, 'jitter'> {
    baseMs: number;
    factor?: number;
}

/**
 * `delay = random(baseMs, previousDelay * factor)` — AWS's decorrelated jitter.
 *
 * Unlike the other policies, this one is a recurrence: each delay is drawn from
 * a range anchored on the delay before it, so the sequence random-walks upward
 * instead of following a fixed curve. In AWS's simulations it completes work in
 * fewer total calls than exponential-with-full-jitter at a comparable spread,
 * which is why it is the one to pick when you are retrying against a shared
 * dependency alongside many other clients.
 *
 * It jitters by construction, so it takes no `jitter` option. It reads
 * `prevDelayMs` from the state, which means it keeps working across a restart
 * exactly as long as you kept the state.
 *
 * @see https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/
 */
export function decorrelatedJitter(options: DecorrelatedJitterOptions): Policy {
    const baseMs = assertPositive(options.baseMs, 'baseMs');
    const factor = assertPositive(options.factor ?? 3, 'factor');

    return backoff(
        (_attempt, prevDelayMs, random) => {
            const upper = Math.max(baseMs, prevDelayMs) * factor;
            return baseMs + random() * (upper - baseMs);
        },
        { ...options, jitter: 'none' }
    );
}
