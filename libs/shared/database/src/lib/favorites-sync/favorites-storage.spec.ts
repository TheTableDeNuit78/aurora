import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

import { build } from 'esbuild';
import {
    runtimeCoveragePlugins,
    withRuntimeCoverage,
} from '@iptvnator/shared/testing/runtime-coverage';

describe('opt-in favorites persistence in real SQLite', () => {
    it.each(['fresh', '0.19.0', '0.24.0'])(
        'preserves %s user data and survives reopen/rollback',
        async (version) =>
            withRuntimeCoverage(async ({ directory, coverageFile }) => {
                const electron = createRequire(__filename)(
                    'electron'
                ) as string;
                const entry = resolve(
                    __dirname,
                    '../testing/favorites-sync-storage.ts'
                );
                const bundled = join(directory, 'favorites-storage.cjs');
                await build({
                    entryPoints: [entry],
                    outfile: bundled,
                    bundle: true,
                    platform: 'node',
                    format: 'cjs',
                    tsconfig: resolve('tsconfig.base.json'),
                    external: ['better-sqlite3'],
                    plugins: runtimeCoveragePlugins(
                        /favorites-sqlite-|favorites-schema[.]ts$|favorites-storage[.]ts$|favorites-sync-storage[.]ts$/,
                        coverageFile
                    ),
                    define: {
                        __dirname: JSON.stringify(dirname(entry)),
                    },
                    footer: coverageFile
                        ? {
                              js: "process.on('exit', () => require('node:fs').writeFileSync(process.env.IPTVNATOR_TEST_COVERAGE_FILE, JSON.stringify(globalThis.__coverage__ ?? {})));",
                          }
                        : undefined,
                });
                const result = execFileSync(electron, [bundled, version], {
                    cwd: process.cwd(),
                    encoding: 'utf8',
                    timeout: 30_000,
                    env: {
                        ...process.env,
                        ELECTRON_RUN_AS_NODE: '1',
                        ...(coverageFile
                            ? { IPTVNATOR_TEST_COVERAGE_FILE: coverageFile }
                            : {}),
                        TSX_TSCONFIG_PATH: resolve(
                            process.cwd(),
                            'tsconfig.base.json'
                        ),
                    },
                });
                expect(result).toBe('favorites storage verified');
            })
    );
});
