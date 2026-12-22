/**
 * Aurora is built on Hugo's PC, never on GitHub's machines: its workflows left
 * the repository (C571), and nothing is sent there. No tool waits for a
 * GitHub runner any more (Hugo, 18 Dec 2026 at 02:09: "le code mort, on
 * supprime").
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = resolve(dirname(here), '../..');

function filesBelow(folder) {
    return readdirSync(join(root, folder), {
        recursive: true,
        withFileTypes: true,
    })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name));
}

describe('an app built on one PC', () => {
    test('has no workflow of GitHub', () => {
        assert.equal(existsSync(join(root, '.github')), false);
    });

    test('has no tool that waits for a GitHub runner', () => {
        const names = filesBelow('tools').filter((name) => name !== here);
        assert.ok(names.length > 50, `${names.length} files read`);
        assert.deepEqual(
            names.filter((name) =>
                /\bGITHUB_ACTIONS\b/.test(readFileSync(name, 'utf8'))
            ),
            []
        );
    });

    test('has no package patched for a GitHub runner or a Mac', () => {
        const { patchedDependencies } = JSON.parse(
            readFileSync(join(root, 'package.json'), 'utf8')
        ).pnpm;
        const patches = filesBelow('patches');
        assert.ok(patches.length > 0);
        assert.deepEqual(
            patches.filter((name) =>
                /\bGITHUB_ACTIONS\b|\/usr\/bin\/(?:security|codesign)/.test(
                    readFileSync(name, 'utf8')
                )
            ),
            []
        );
        // A patch left behind, or declared without its file, patches nothing.
        assert.deepEqual(
            Object.values(patchedDependencies)
                .map((name) => join(root, name))
                .sort(),
            patches.sort()
        );
    });
});
