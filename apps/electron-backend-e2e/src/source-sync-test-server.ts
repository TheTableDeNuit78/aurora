import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { expect } from '@playwright/test';
import type {
    SourceDefinition,
    SourceInventory,
} from '@iptvnator/shared/interfaces';
import { workerSourceSyncPort } from './e2e-mock-ports';
import { workspaceRoot } from './electron-test-fixtures';

/** A real, isolated NAS backend; never connects to a developer's source data. */
export async function startSourceSyncServer(token = '') {
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-sync-server-'));
    const port = workerSourceSyncPort();
    const apiUrl = `http://127.0.0.1:${port}`;
    const child = spawn(
        process.execPath,
        ['--import', 'tsx', 'apps/web-backend/src/main.ts'],
        {
            cwd: workspaceRoot,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
                ...process.env,
                PORT: port,
                CLIENT_URL: `http://localhost:${process.env['SOURCE_SYNC_WEB_PORT'] ?? '4307'}`,
                IPTVNATOR_STORAGE: 'server',
                IPTVNATOR_DATA_DIR: directory,
                IPTVNATOR_ACCESS_TOKEN: token,
                IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS: '1',
                TSX_TSCONFIG_PATH: 'tsconfig.base.json',
            },
        }
    );
    let output = '';
    child.stdout.on('data', (data) => {
        output += data.toString();
    });
    child.stderr.on('data', (data) => {
        output += data.toString();
    });
    try {
        await expect
            .poll(
                async () => {
                    if (child.exitCode !== null)
                        throw new Error(`Test backend exited: ${output}`);
                    // A leftover process on this port must not satisfy readiness.
                    if (
                        !output.includes(
                            `listening on http://localhost:${port}`
                        )
                    )
                        return 0;
                    try {
                        const response = await fetch(
                            `${apiUrl}/v1/instance/status`,
                            {
                                headers: token
                                    ? { Authorization: `Bearer ${token}` }
                                    : {},
                            }
                        );
                        if (!response.ok) return 0;
                        const { databasePath } = await response.json();
                        return realpathSync(databasePath).startsWith(
                            realpathSync(directory) + sep
                        )
                            ? 200
                            : 0;
                    } catch {
                        return 0;
                    }
                },
                { timeout: 20000 }
            )
            .toBe(200);
    } catch (error) {
        child.kill('SIGTERM');
        rmSync(directory, { recursive: true, force: true });
        throw error;
    }
    let closing: Promise<void> | undefined;
    return {
        apiUrl,
        /** The dialog closes before the source reaches the server: wait for it. */
        firstSource: async (): Promise<SourceDefinition> => {
            let entries: SourceInventory['entries'] = [];
            await expect
                .poll(
                    async () => {
                        const response = await fetch(`${apiUrl}/v1/sources`);
                        ({ entries } = await response.json());
                        return entries.length;
                    },
                    { timeout: 20000 }
                )
                .toBeGreaterThan(0);
            return entries[0].source;
        },
        close: () =>
            (closing ??= (async () => {
                if (child.exitCode === null && child.signalCode === null)
                    await new Promise<void>((resolve) => {
                        const timer = setTimeout(
                            () => child.kill('SIGKILL'),
                            5000
                        );
                        child.once('exit', () => {
                            clearTimeout(timer);
                            resolve();
                        });
                        child.kill('SIGTERM');
                    });
                rmSync(directory, { recursive: true, force: true });
            })()),
    };
}
