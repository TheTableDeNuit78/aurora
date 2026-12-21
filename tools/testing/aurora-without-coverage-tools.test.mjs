// Aurora keeps no coverage tooling (Hugo, 18 Dec 2026 at 23:11: "Oui. Pour tout."): IPTVnator's tools/coverage scripts
// only fed its CI, which left the repository (C571); nothing else ran them, and their own tests could not pass on
// Windows (junit-reporting.test.mjs: spawn pnpm ENOENT). Jest's own --coverage stays, and so does the runtime-coverage
// test helper of libs/shared/testing with the two Istanbul packages it loads.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const packageJson = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8')
);
const declared = Object.keys({
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
});

test('the coverage tooling and its package scripts are gone', () => {
    assert.equal(existsSync(path.join(root, 'tools/coverage')), false);
    assert.deepEqual(
        Object.entries(packageJson.scripts)
            .filter(
                ([name, command]) =>
                    /^coverage:/.test(name) || /tools\/coverage\//.test(command)
            )
            .map(([name]) => name),
        []
    );
});

test('the packages only that tooling imported are gone', () => {
    assert.deepEqual(
        declared.filter((name) =>
            /^(jest-junit|istanbul-lib-report|istanbul-reports)$/.test(name)
        ),
        []
    );
    // jest-junit had no other consumer, so it leaves the lockfile too; the
    // two Istanbul packages stay there, as dependencies of Jest's reporters.
    assert.doesNotMatch(
        readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8'),
        /^ {2}'?jest-junit@/m
    );
});

test('the runtime-coverage test helper keeps the packages it loads', () => {
    const helper = readFileSync(
        path.join(root, 'libs/shared/testing/src/lib/runtime-coverage.ts'),
        'utf8'
    );
    const loaded = [...new Set(helper.match(/istanbul-lib-[a-z]+/g) ?? [])];
    assert.deepEqual(loaded.sort(), [
        'istanbul-lib-coverage',
        'istanbul-lib-instrument',
    ]);
    for (const name of loaded) {
        assert.ok(declared.includes(name), `${name} must stay declared`);
    }
});

test('the removed:test script runs every removal guard of this folder', () => {
    // A guard that nothing runs guards nothing. The script takes a pattern,
    // not file names, so a new aurora-without-*.test.mjs is run without
    // touching package.json.
    assert.equal(
        packageJson.scripts['removed:test'],
        'node --test --test-concurrency=1 "tools/testing/aurora-without-*.test.mjs"'
    );
    const guards = readdirSync(here).filter((file) =>
        /^aurora-without-.*\.test\.mjs$/.test(file)
    );
    assert.ok(guards.includes(path.basename(fileURLToPath(import.meta.url))));
    assert.ok(guards.length >= 2, guards.join(', '));
});
