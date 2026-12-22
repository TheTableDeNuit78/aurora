import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
    expectedPlaywrightTargets,
    findInvalidTaskGraphs,
    findMissingTargets,
    MODES,
    playwrightTargets,
} from './check-e2e-task-graphs.mjs';

const playwright = { technologies: ['playwright'] };

/**
 * Mirrors web-e2e as the Playwright plugin infers it without CI: an uncovered
 * mock webServer makes `e2e` non-parallel while `pnpm nx run web:serve` adds a
 * continuous dependency on the dev server.
 */
function graphWithE2eTarget(e2eTarget) {
    const node = (name, targets) => ({
        name,
        type: 'app',
        data: { root: `apps/${name}`, targets },
    });
    return {
        nodes: {
            web: node('web', {
                serve: {
                    executor: '@angular/build:dev-server',
                    continuous: true,
                },
            }),
            'web-e2e': node('web-e2e', {
                e2e: {
                    executor: 'nx:run-commands',
                    options: { command: 'playwright test' },
                    metadata: playwright,
                    ...e2eTarget,
                },
                lint: {
                    executor: '@nx/eslint:lint',
                    parallelism: false,
                    dependsOn: [{ projects: ['web'], target: 'serve' }],
                },
            }),
        },
        dependencies: { web: [], 'web-e2e': [] },
    };
}

test('checks only Playwright-inferred targets', () => {
    const graph = graphWithE2eTarget({ parallelism: false });

    assert.deepEqual(playwrightTargets(graph), [
        { project: 'web-e2e', target: 'e2e' },
    ]);
});

test('reports a non-parallel e2e target that depends on a continuous serve', async () => {
    const graph = graphWithE2eTarget({
        parallelism: false,
        dependsOn: [{ projects: ['web'], target: 'serve' }],
    });

    const failures = await findInvalidTaskGraphs(graph);

    assert.equal(failures.length, 1);
    assert.equal(failures[0].task, 'web-e2e:e2e');
    assert.match(failures[0].message, /web-e2e:e2e -> web:serve/);
});

test('accepts a non-parallel e2e target whose servers Playwright starts', async () => {
    const graph = graphWithE2eTarget({ parallelism: false, dependsOn: [] });

    assert.deepEqual(await findInvalidTaskGraphs(graph), []);
});

/**
 * 3O-E2E-WEB-SERVE-SANS-HMR-F4: the web E2E server is the dev server without
 * hot reload. With it, a page load asked for the `@ng/component` modules of
 * hot replacement and every `@defer` block loaded eagerly (NG0751), so the
 * specs never met a real `@defer`. A command back on plain `web:serve` would
 * bring both back without any spec noticing.
 */
test('the web E2E server is the dev server without hot reload', () => {
    const root = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        '../..'
    );
    const project = JSON.parse(
        readFileSync(path.join(root, 'apps/web/project.json'), 'utf8')
    );
    const e2e = project.targets.serve.configurations.e2e;
    assert.deepEqual(
        {
            buildTarget: e2e.buildTarget,
            hmr: e2e.hmr,
            liveReload: e2e.liveReload,
            watch: e2e.watch,
        },
        {
            buildTarget: 'web:build:development',
            hmr: false,
            liveReload: false,
            watch: false,
        }
    );

    const config = readFileSync(
        path.join(root, 'apps/web-e2e/playwright.config.ts'),
        'utf8'
    );
    assert.match(config, /nx run web:serve:e2e\b/);
    // `web:serve-static` (the static PWA run) stays; any other serve does not.
    assert.doesNotMatch(config, /nx run web:serve(?!:e2e\b|-static\b)/);
});

test('validates both the local and the CI plugin inference', () => {
    assert.deepEqual(MODES, { local: { CI: undefined }, ci: { CI: 'true' } });
});

test('expects the e2e target and one atomized target per spec', () => {
    assert.deepEqual(
        expectedPlaywrightTargets({ 'web-e2e': ['src/basic.e2e.ts'] }),
        ['web-e2e:e2e', 'web-e2e:e2e-ci--src/basic.e2e.ts']
    );
});

test('reports expected targets the plugin no longer infers', () => {
    const graph = graphWithE2eTarget({ parallelism: false, dependsOn: [] });

    assert.deepEqual(
        findMissingTargets(graph, [
            'web-e2e:e2e',
            'web-e2e:e2e-ci--src/basic.e2e.ts',
        ]),
        ['web-e2e:e2e-ci--src/basic.e2e.ts']
    );
});

test('split TV E2E targets require both packaged clients on a clean checkout', async () => {
    const node = (name, targets) => ({
        name,
        type: 'app',
        data: { root: `apps/${name}`, targets },
    });
    const build = {
        executor: 'nx:run-commands',
        options: { command: 'build' },
    };
    for (const includePhone of [false, true]) {
        const graph = {
            nodes: {
                tv: node('tv', { build }),
                'tv-setup': node('tv-setup', { build }),
                'tv-e2e': node('tv-e2e', {
                    'e2e-ci--src/phone-setup.e2e.ts': {
                        executor: 'nx:run-commands',
                        options: { command: 'playwright test' },
                        metadata: playwright,
                        dependsOn: [
                            {
                                projects: includePhone
                                    ? ['tv', 'tv-setup']
                                    : ['tv'],
                                target: 'build',
                            },
                        ],
                    },
                }),
            },
            dependencies: { tv: [], 'tv-setup': [], 'tv-e2e': [] },
        };
        const failures = await findInvalidTaskGraphs(graph);
        if (includePhone) assert.deepEqual(failures, []);
        else {
            assert.equal(failures.length, 1);
            assert.match(failures[0].message, /tv-setup:build/);
        }
    }
});
