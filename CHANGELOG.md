# retry-primitives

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
