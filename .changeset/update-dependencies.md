---
'retry-primitives': patch
---

The development toolchain moves to Vitest 5, tsup 9, size-limit 14 and Changesets 3, with minor updates across ESLint, Prettier and typescript-eslint. TypeScript stays on 6.0 because typescript-eslint does not support 6.1 and later yet.

size-limit 14 measures with Rolldown and reports the `classify` entry 72 B larger for the same build, so its limit moves from 775 B to 850 B.

npm audit reports no vulnerabilities.
