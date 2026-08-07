import { defineConfig } from 'tsup';

export default defineConfig({
    entry: [
        'src/index.ts',
        'src/backoff/index.ts',
        'src/breaker/index.ts',
        'src/classify/index.ts',
        'src/async/index.ts',
    ],
    format: ['esm', 'cjs'],
    dts: true,
    clean: true,
    treeshake: true,
});
