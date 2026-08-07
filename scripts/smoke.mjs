import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = specifier => import(new URL(specifier, import.meta.url).href);

const [major] = process.versions.node.split('.').map(Number);
assert.ok(major >= 18, `expected Node >= 18, got ${process.versions.node}`);

const { constant, exponential, fibonacci, linear, decorrelatedJitter, preview, backoff } =
    await load('../dist/index.js');
const { consecutiveBreaker, rollingBreaker, forceOpen, isCircuitOpenError } = await load(
    '../dist/breaker/index.js'
);
const { parseRetryAfter, httpOutcome, isRetryableStatus, errorOutcome } = await load(
    '../dist/classify/index.js'
);
const { retry, protect, CircuitOpenError } = await load('../dist/async/index.js');

const T0 = 1_700_000_000_000;
const raw = { jitter: 'none', maxDelayMs: Infinity };

for (const [name, policy, expected] of [
    ['constant', constant({ delayMs: 100, maxAttempts: 4, ...raw }), [100, 100, 100]],
    ['linear', linear({ baseMs: 100, maxAttempts: 4, ...raw }), [100, 200, 300]],
    ['exponential', exponential({ baseMs: 100, maxAttempts: 4, ...raw }), [100, 200, 400]],
    ['fibonacci', fibonacci({ baseMs: 100, maxAttempts: 4, ...raw }), [100, 100, 200]],
    [
        'decorrelatedJitter',
        decorrelatedJitter({ baseMs: 100, maxAttempts: 4, maxDelayMs: Infinity, random: () => 1 }),
        [300, 900, 2700],
    ],
    ['backoff', backoff(attempt => 50 * attempt, { maxAttempts: 4, ...raw }), [50, 100, 150]],
]) {
    assert.deepEqual(preview(policy, 10), expected, `${name} produced the wrong schedule`);

    let state = policy.init(T0);
    for (let i = 0; i < 3; i++) state = policy.next(state, T0).state;
    const last = policy.next(state, T0);
    assert.equal(last.decision.retry, false, `${name} retried past maxAttempts`);
    assert.equal(last.decision.reason, 'maxAttempts');
    assert.equal(last.state, state, `${name} advanced state on a terminal decision`);

    const revived = JSON.parse(JSON.stringify(policy.init(T0)));
    assert.equal(policy.next(revived, T0, { retryable: false }).decision.reason, 'nonRetryable');
    assert.equal(policy.next(revived, T0, { retryAfterMs: 9_000 }).decision.delayMs, 9_000);
}

const budgeted = exponential({ baseMs: 100, deadlineMs: 1_000, maxAttempts: Infinity, ...raw });
assert.deepEqual(preview(budgeted, 20), [100, 200, 400]);

for (const [name, breaker] of [
    ['consecutiveBreaker', consecutiveBreaker({ failureThreshold: 3, openMs: 1_000 })],
    [
        'rollingBreaker',
        rollingBreaker({
            windowMs: 60_000,
            failureRatio: 1,
            minimumThroughput: 3,
            openMs: 1_000,
        }),
    ],
]) {
    let state = breaker.init(T0);
    assert.equal(breaker.peek(state, T0).ok, true, `${name} refused a healthy call`);

    for (let i = 0; i < 3; i++) state = breaker.fail(state, T0);
    assert.equal(state.status, 'open', `${name} did not trip`);
    assert.equal(breaker.peek(state, T0 + 400).retryAfterMs, 600);

    const refused = breaker.request(state, T0 + 400);
    assert.equal(refused.verdict.ok, false);
    assert.equal(refused.state, state, `${name} advanced state on a refusal`);

    const revived = JSON.parse(JSON.stringify(state));
    const probe = breaker.request(revived, T0 + 1_000);
    assert.equal(probe.verdict.ok, true, `${name} refused its own retryAfterMs`);
    assert.equal(probe.verdict.status, 'halfOpen');
    assert.equal(breaker.succeed(probe.state, T0 + 1_000).status, 'closed');
    assert.equal(breaker.fail(probe.state, T0 + 1_000).status, 'open');

    assert.equal(breaker.peek(forceOpen(breaker.init(T0), T0), T0).ok, false);
}

assert.equal(parseRetryAfter('120', T0), 120_000);
assert.equal(parseRetryAfter(new Date(T0 + 30_000).toUTCString(), T0), 30_000);
assert.equal(parseRetryAfter('nonsense', T0), undefined);
assert.equal(isRetryableStatus(503), true);
assert.equal(isRetryableStatus(404), false);
assert.deepEqual(httpOutcome({ status: 500 }, T0, { method: 'POST' }), { retryable: false });
assert.deepEqual(httpOutcome({ status: 429, headers: { get: () => '2' } }, T0), {
    retryable: true,
    retryAfterMs: 2_000,
});
assert.deepEqual(errorOutcome(Object.assign(new Error('x'), { code: 'ECONNRESET' })), {
    retryable: true,
});

let calls = 0;
const flaky = async () => {
    calls += 1;
    if (calls < 3) throw new Error('nope');
    return 'ok';
};
assert.equal(
    await retry(flaky, { policy: constant({ delayMs: 1, maxAttempts: 5, jitter: 'none' }) }),
    'ok'
);
assert.equal(calls, 3);

const fatal = new RangeError('permanent');
await assert.rejects(
    retry(
        async () => {
            throw fatal;
        },
        { policy: constant({ delayMs: 1, maxAttempts: 2, jitter: 'none' }) }
    ),
    error => error === fatal
);

let clock = T0;
const guarded = protect(consecutiveBreaker({ failureThreshold: 1, openMs: 50 }), {
    now: () => clock,
});
await guarded
    .call(async () => {
        throw new Error('down');
    })
    .catch(() => {});
assert.equal(guarded.status(), 'open');

const refusal = await guarded.call(async () => 'never').catch(error => error);
assert.ok(refusal instanceof CircuitOpenError);
assert.ok(isCircuitOpenError(refusal));
assert.equal(refusal.retryAfterMs, 50);

clock = T0 + 50;
assert.equal(await guarded.call(async () => 'back'), 'back');
assert.equal(guarded.status(), 'closed');

const cjs = require('../dist/index.cjs');
assert.equal(typeof cjs.exponential, 'function');
assert.equal(typeof cjs.consecutiveBreaker, 'function');
assert.equal(typeof require('../dist/async/index.cjs').retry, 'function');
assert.equal(typeof require('../dist/backoff/index.cjs').preview, 'function');
assert.equal(typeof require('../dist/breaker/index.cjs').rollingBreaker, 'function');
assert.equal(typeof require('../dist/classify/index.cjs').parseRetryAfter, 'function');
assert.deepEqual(
    Object.keys(cjs).sort(),
    Object.keys(await load('../dist/index.js')).sort(),
    'CJS and ESM entry points disagree'
);

// Every entry point exporting CircuitOpenError must recognise the errors thrown
// by the others. The CJS build gives each entry its own copy of the class, so
// this is the check that catches a regression: a prototype-based `instanceof`
// between two subpaths of one install fails, and fails silently.
const holders = [
    ['index', '/index'],
    ['breaker', '/breaker/index'],
    ['async', '/async/index'],
];
for (const [format, resolve] of [
    ['cjs', path => require(`../dist${path}.cjs`)],
    ['esm', path => load(`../dist${path}.js`)],
]) {
    const loaded = await Promise.all(holders.map(([, path]) => resolve(path)));

    for (const [thrower, from] of loaded.entries()) {
        const error = new from.CircuitOpenError('open', 1);

        for (const [catcher, against] of loaded.entries()) {
            const where = `${format}: ${holders[thrower][0]} error vs ${holders[catcher][0]}`;
            assert.ok(error instanceof against.CircuitOpenError, `${where}: instanceof failed`);
            assert.ok(against.isCircuitOpenError(error), `${where}: isCircuitOpenError failed`);
        }
    }
}

console.log(`smoke: ok on Node ${process.versions.node}`);
