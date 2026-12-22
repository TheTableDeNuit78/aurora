import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { applyWeightExceptions } from './font-weight-exceptions.mjs';

const at = (file, value, line = 1) => ({ file, value, line, name: 'font-weight' });
const list = (...entries) => ({
    entries: entries.map(([file, value, count]) => ({
        file,
        value,
        count,
        reason: 'judged',
    })),
});

test('a listed weight passes while its file holds exactly that many', () => {
    const { kept, stale } = applyWeightExceptions(
        [at('a.scss', '650', 3), at('a.scss', '650', 9), at('b.scss', '550')],
        list(['a.scss', '650', 2], ['b.scss', '550', 1])
    );
    assert.deepEqual(kept, []);
    assert.deepEqual(stale, []);
});

test('one more off-scale weight in a listed file is reported with the others of its file', () => {
    const findings = [at('a.scss', '650', 3), at('a.scss', '650', 9)];
    const { kept, stale } = applyWeightExceptions(findings, list(['a.scss', '650', 1]));
    assert.deepEqual(kept, findings);
    assert.equal(stale.length, 1);
    assert.match(stale[0], /keeps 1 × 650, the file has 2/);
});

test('a weight nobody listed is reported, values and files compared exactly', () => {
    const { kept } = applyWeightExceptions(
        [at('a.scss', '650'), at('a.scss', '550'), at('c.scss', '650')],
        list(['a.scss', '650', 1])
    );
    assert.deepEqual(
        kept.map((finding) => `${finding.file} ${finding.value}`),
        ['a.scss 550', 'c.scss 650']
    );
});

test('an entry the workspace no longer matches is reported, so the list shrinks with the code', () => {
    const { kept, stale } = applyWeightExceptions([], list(['gone.scss', '650', 1]));
    assert.deepEqual(kept, []);
    assert.equal(stale.length, 1);
    assert.match(stale[0], /gone\.scss: .*keeps 1 × 650, the file has 0/);
});

test('a computed value (a spec regex) is matched as written', () => {
    const { kept } = applyWeightExceptions(
        [{ ...at('x.spec.ts', '\\s*600'), computed: true }],
        list(['x.spec.ts', '\\s*600', 1])
    );
    assert.deepEqual(kept, []);
});

test('an entry twice, without a count or without its reason is refused', () => {
    assert.throws(
        () => applyWeightExceptions([], list(['a.scss', '650', 1], ['a.scss', '650', 1])),
        /twice/
    );
    assert.throws(() => applyWeightExceptions([], list(['a.scss', '650', 0])), /count/);
    assert.throws(
        () =>
            applyWeightExceptions([], {
                entries: [{ file: 'a.scss', value: '650', count: 1, reason: ' ' }],
            }),
        /reason/
    );
});

test('the repository list is well formed and every entry gives its reason', () => {
    const exceptions = JSON.parse(
        readFileSync(new URL('./font-weight-exceptions.json', import.meta.url), 'utf8')
    );
    assert.ok(exceptions.entries.length > 0);
    assert.doesNotThrow(() => applyWeightExceptions([], exceptions));
    for (const entry of exceptions.entries) {
        assert.ok(entry.reason.length > 20, `${entry.file} ${entry.value}: a reason`);
    }
});
