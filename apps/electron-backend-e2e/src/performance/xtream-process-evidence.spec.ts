import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

import type { ElectronApplication } from '@playwright/test';

import {
    captureXtreamLaunchIdentity,
    createXtreamIterationProcessEvidence,
    XtreamElectronPidLedger,
} from './xtream-process-evidence';

const directories: string[] = [];

afterEach(async () => {
    await Promise.all(
        directories
            .splice(0)
            .map((directory) => rm(directory, { force: true, recursive: true }))
    );
});

describe('Xtream process evidence', () => {
    it('proves the Electron child and evaluated main PID are identical and fresh', async () => {
        const seen = new XtreamElectronPidLedger();
        const first = await captureXtreamLaunchIdentity(
            electronApp(41_001),
            41_001,
            seen,
            () => '00000000-0000-4000-8000-000000000001'
        );
        const second = await captureXtreamLaunchIdentity(
            electronApp(41_002),
            41_002,
            seen,
            () => '00000000-0000-4000-8000-000000000002'
        );

        assert.deepEqual(first, {
            electronPid: 41_001,
            launchId: 'launch-00000000-0000-4000-8000-000000000001',
        });
        assert.equal(second.electronPid, 41_002);
        assert.deepEqual(seen.entries(), [
            [41_001, 'running'],
            [41_002, 'running'],
        ]);
        // Each refusal names its rule (real smoke s35, 30 Nov 2026).
        await assert.rejects(
            () =>
                captureXtreamLaunchIdentity(electronApp(41_001), 41_001, seen),
            /^Error: xtream-electron-process-identity-invalid: main-pid-already-seen 41001$/u
        );
    });

    it('accepts a PID Windows reused only once the earlier exit was observed', async () => {
        // Real smoke m2 of 30 Nov 2026: Windows gave the main PID 17340 of a
        // launch that had closed to the next one, which the run refused.
        const pids = new XtreamElectronPidLedger();
        await captureXtreamLaunchIdentity(
            electronApp(17_340, 17_339),
            17_339,
            pids,
            () => '00000000-0000-4000-8000-000000000004',
            'win32'
        );
        await assert.rejects(
            () =>
                captureXtreamLaunchIdentity(
                    electronApp(17_340, 17_350),
                    17_350,
                    pids,
                    undefined,
                    'win32'
                ),
            /^Error: xtream-electron-process-identity-invalid: main-pid-already-seen 17340$/u
        );

        pids.recordExit(17_340);
        assert.deepEqual(pids.entries(), [[17_340, 'exit-observed']]);
        const reused = await captureXtreamLaunchIdentity(
            electronApp(17_340, 17_350),
            17_350,
            pids,
            () => '00000000-0000-4000-8000-000000000005',
            'win32'
        );

        assert.deepEqual(reused, {
            electronPid: 17_340,
            launchId: 'launch-00000000-0000-4000-8000-000000000005',
        });
        assert.deepEqual(pids.entries(), [[17_340, 'running']]);
        // An exit for a PID the run never launched frees nothing.
        pids.recordExit(41_999);
        assert.deepEqual(pids.entries(), [[17_340, 'running']]);
    });

    it('rejects a launcher PID that differs from the Electron main process', async () => {
        await assert.rejects(
            () =>
                captureXtreamLaunchIdentity(
                    electronApp(41_002),
                    41_001,
                    new XtreamElectronPidLedger()
                ),
            /^Error: xtream-electron-process-identity-invalid: main-not-launched-by-launcher$/u
        );
    });

    it('on Windows, accepts the shell Playwright spawns as the main process parent', async () => {
        const seen = new XtreamElectronPidLedger();
        const identity = await captureXtreamLaunchIdentity(
            electronApp(41_010, 41_009),
            41_009,
            seen,
            () => '00000000-0000-4000-8000-000000000003',
            'win32'
        );

        assert.deepEqual(identity, {
            electronPid: 41_010,
            launchId: 'launch-00000000-0000-4000-8000-000000000003',
        });
        assert.deepEqual(seen.entries(), [[41_010, 'running']]);
        await assert.rejects(
            () =>
                captureXtreamLaunchIdentity(
                    electronApp(41_010, 41_009),
                    41_009,
                    seen,
                    undefined,
                    'win32'
                ),
            /xtream-electron-process-identity-invalid/
        );
        for (const platform of ['linux', 'darwin'] as const) {
            await assert.rejects(
                () =>
                    captureXtreamLaunchIdentity(
                        electronApp(41_020, 41_019),
                        41_019,
                        new XtreamElectronPidLedger(),
                        undefined,
                        platform
                    ),
                /xtream-electron-process-identity-invalid/
            );
        }
        await assert.rejects(
            () =>
                captureXtreamLaunchIdentity(
                    electronApp(41_030, 41_028),
                    41_029,
                    new XtreamElectronPidLedger(),
                    undefined,
                    'win32'
                ),
            /xtream-electron-process-identity-invalid/
        );
    });

    it('hashes the canonical iteration directory outside diagnostics', async () => {
        const root = await temporaryDirectory();
        const iterationDirectory = join(root, 'run-01');
        await mkdir(iterationDirectory);

        const evidence = await createXtreamIterationProcessEvidence({
            diagnosticDirectorySha256: null,
            electronPid: 41_001,
            iterationDirectory,
            launchId: 'launch-00000000-0000-4000-8000-000000000001',
            startupAttemptCount: 1,
            startupRetryReasons: [],
        });

        assert.equal(evidence.freshProcessVerified, true);
        assert.match(evidence.profileDirectorySha256, /^[a-f0-9]{64}$/u);
        assert.equal(evidence.startupAttemptCount, 1);
        assert.deepEqual(evidence.startupRetryReasons, []);
    });

    it('uses validated diagnostic directory evidence verbatim', async () => {
        const root = await temporaryDirectory();
        const iterationDirectory = join(root, 'diagnostic');
        await mkdir(iterationDirectory);
        const directorySha256 = 'a'.repeat(64);

        const evidence = await createXtreamIterationProcessEvidence({
            diagnosticDirectorySha256: directorySha256,
            electronPid: 41_001,
            iterationDirectory,
            launchId: 'launch-00000000-0000-4000-8000-000000000001',
            startupAttemptCount: 2,
            startupRetryReasons: ['sqlite-database-locked'],
        });

        assert.equal(evidence.profileDirectorySha256, directorySha256);
        assert.equal(evidence.startupAttemptCount, 2);
        assert.deepEqual(evidence.startupRetryReasons, [
            'sqlite-database-locked',
        ]);
    });

    it('rejects inconsistent startup attempt evidence', async () => {
        const root = await temporaryDirectory();
        const iterationDirectory = join(root, 'run-01');
        await mkdir(iterationDirectory);

        await assert.rejects(
            createXtreamIterationProcessEvidence({
                diagnosticDirectorySha256: null,
                electronPid: 41_001,
                iterationDirectory,
                launchId: 'launch-00000000-0000-4000-8000-000000000001',
                startupAttemptCount: 2,
                startupRetryReasons: [],
            }),
            /xtream-electron-process-identity-invalid/
        );
    });
});

function electronApp(pid: number, ppid = 1): ElectronApplication {
    return {
        evaluate: async () => ({ pid, ppid }),
    } as unknown as ElectronApplication;
}

async function temporaryDirectory(): Promise<string> {
    const directory = await mkdtemp(
        join(tmpdir(), 'iptvnator-xtream-process-evidence-')
    );
    directories.push(directory);
    return directory;
}
