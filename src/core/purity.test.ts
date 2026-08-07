import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = fileURLToPath(new URL('..', import.meta.url));

const stripComments = (code: string) =>
    code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

function sources(dir: string): Array<[name: string, code: string]> {
    const root = join(srcRoot, dir);
    return readdirSync(root)
        .filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts'))
        .map(file => [`${dir}/${file}`, stripComments(readFileSync(join(root, file), 'utf8'))]);
}

const core = [
    ...sources('backoff'),
    ...sources('breaker'),
    ...sources('classify'),
    ...sources('core'),
];

describe('purity of the core', () => {
    it('has files to check', () => {
        expect(core.length).toBeGreaterThanOrEqual(15);
    });

    it.each(core)('%s never reads a clock', (_name, code) => {
        expect(code).not.toMatch(/Date\.now|performance\.now/);
    });

    it.each(core)('%s never allocates a timer', (_name, code) => {
        expect(code).not.toMatch(/setTimeout|setInterval|queueMicrotask/);
    });

    it.each(core)('%s never imports a node builtin', (_name, code) => {
        expect(code).not.toMatch(/from '(node:|fs|path|crypto|events)/);
    });

    it.each(core)('%s stays synchronous', (_name, code) => {
        expect(code).not.toMatch(/\bawait |\bPromise[.<(]|async \(|async function/);
    });

    it('draws randomness in exactly one place', () => {
        const hits = core.filter(([, code]) => /Math\.random/.test(code));
        expect(hits.map(([name]) => name)).toEqual(['backoff/policy.ts']);
    });

    it('keeps every timer and every clock read in the async module', () => {
        const async = readFileSync(join(srcRoot, 'async/index.ts'), 'utf8');
        expect(async).toMatch(/setTimeout/);
        expect(async).toMatch(/Date\.now/);
    });
});
