import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * 4-24: one scenario of `file` (in this folder), on real files in a data
 * folder of its own, in Electron as plain node (its better-sqlite3 build).
 */
export function runDatabaseScenario(
    file: string,
    scenario: string
): { seen: unknown; logged: string[] } {
    const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-database-scenario-'));
    const electronPath = createRequire(__filename)('electron') as string;
    try {
        const output = execFileSync(
            electronPath,
            ['--import', 'tsx', resolve(__dirname, file), scenario],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                timeout: 30_000,
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    IPTVNATOR_E2E_DATA_DIR: dataDir,
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        );
        return JSON.parse(output);
    } finally {
        rmSync(dataDir, { recursive: true, force: true });
    }
}
