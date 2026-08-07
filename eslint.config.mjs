import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
    { ignores: ['dist/', 'coverage/', 'node_modules/'] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: [
            'src/backoff/**/*.ts',
            'src/breaker/**/*.ts',
            'src/classify/**/*.ts',
            'src/core/**/*.ts',
        ],
        ignores: ['**/*.test.ts'],
        rules: {
            'no-restricted-globals': [
                'error',
                { name: 'setTimeout', message: 'Timers belong in src/async only.' },
                { name: 'setInterval', message: 'Timers belong in src/async only.' },
            ],
            'no-restricted-imports': ['error', { patterns: ['node:*'] }],
            'no-restricted-properties': [
                'error',
                { object: 'Date', property: 'now', message: 'The core never reads a clock.' },
                {
                    object: 'Math',
                    property: 'random',
                    message:
                        'Randomness enters through the `random` option, defaulted in backoff/policy.ts.',
                },
            ],
        },
    },
    {
        files: ['src/backoff/policy.ts'],
        rules: { 'no-restricted-properties': 'off' },
    },
    {
        files: ['**/*.test.ts'],
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-non-null-assertion': 'off',
        },
    },
    {
        files: ['scripts/**/*.mjs'],
        languageOptions: {
            globals: {
                console: 'readonly',
                process: 'readonly',
                URL: 'readonly',
            },
        },
    },
    prettier
);
