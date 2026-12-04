---
'retry-primitives': minor
---

Breaker phases, `Retry-After` cap and network-error detection.

- `protect()` only reports a call's outcome to the breaker phase that admitted it. A slow call let through while closed no longer closes a half-open circuit (or re-trips it) when it settles after the breaker moved on. This needs the state's `status` and `changedAt`, which every built-in breaker has.
- New `maxRetryAfterMs` option on every backoff policy: a `retryAfterMs` above it stops with the new `StopReason` `'retryAfter'` instead of sleeping. Code that switches exhaustively over `StopReason` needs a new case.
- `isNetworkError` recognises Chromium's `Failed to fetch`, and a `TypeError` without a code now has to carry a message a runtime actually uses for a failed request. A bug whose message merely contains "network" is no longer retried.
