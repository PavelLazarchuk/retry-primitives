import type { Outcome, Policy } from '../core/types';
import { assertCount } from '../core/validate';

export interface PreviewOptions {
    now?: number;
    outcome?: Outcome;
}

export function preview(policy: Policy, attempts: number, options: PreviewOptions = {}): number[] {
    assertCount(attempts, 'attempts');
    if (attempts === Infinity) {
        throw new TypeError(
            'retry-primitives: attempts must be finite — it bounds how far the preview runs'
        );
    }

    let now = options.now ?? 0;
    let state = policy.init(now);
    const delays: number[] = [];

    for (let i = 0; i < attempts; i++) {
        const { state: next, decision } = policy.next(state, now, options.outcome);

        if (!decision.retry) break;

        delays.push(decision.delayMs);
        now += decision.delayMs;
        state = next;
    }

    return delays;
}
