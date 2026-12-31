# retry-primitives

## 1.1.1

### Patch Changes

- 73abf0f: The development toolchain moves to Vitest 5, tsup 9, size-limit 14 and Changesets 3, with minor updates across ESLint, Prettier and typescript-eslint. TypeScript stays on 6.0 because typescript-eslint does not support 6.1 and later yet.
  
  size-limit 14 measures with Rolldown and reports the `classify` entry 72 B larger for the same build, so its limit moves from 775 B to 850 B.
  
  npm audit reports no vulnerabilities.

## 1.1.0

### Minor Changes

- 764ab23: Breaker phases, `Retry-After` cap and network-error detection.

    - `protect()` only reports a call's outcome to the breaker phase that admitted it. A slow call let through while closed no longer closes a half-open circuit (or re-trips it) when it settles after the breaker moved on. This needs the state's `status` and `changedAt`, which every built-in breaker has.
    - New `maxRetryAfterMs` option on every backoff policy: a `retryAfterMs` above it stops with the new `StopReason` `'retryAfter'` instead of sleeping. Code that switches exhaustively over `StopReason` needs a new case.
    - `isNetworkError` recognises Chromium's `Failed to fetch`, and a `TypeError` without a code now has to carry a message a runtime actually uses for a failed request. A bug whose message merely contains "network" is no longer retried.

## 1.0.1

### Patch Changes

- 30227b4: Fix `instanceof CircuitOpenError` returning `false` for CommonJS consumers.

    The CJS build bundles this class into every entry point that exports it, so
    `retry-primitives`, `retry-primitives/breaker` and `retry-primitives/async` each
    carried their own. An error thrown by `protect` was therefore not `instanceof`
    the `CircuitOpenError` imported from the root, and the `catch` meant to handle
    it fell silently through to a rethrow. `CircuitOpenError` now matches by error
    name through `Symbol.hasInstance`, so every copy agrees — across realms too.
    Subclasses keep the ordinary prototype check. ESM was never affected, and
    `isCircuitOpenError` already matched by name and worked throughout.

## 1.0.0

### Major Changes

- Initial release.
- TypeScript support.
- Documentation.
