import { createHash, randomUUID } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';

import type { ElectronApplication } from '@playwright/test';

import type { XtreamIterationProcessEvidence } from './xtream-iteration-assembler';
import {
    XTREAM_STARTUP_RETRY_REASON,
    type XtreamStartupRetryReason,
} from './xtream-summary-contract';

export interface XtreamLaunchIdentity {
    readonly electronPid: number;
    readonly launchId: string;
}

type XtreamElectronPidState = 'exit-observed' | 'running';

/**
 * The Electron main PIDs one benchmark run launched. Windows hands a PID out
 * again once its process is gone (real smoke m2 of 30 Nov 2026 refused a
 * launch with « main-pid-already-seen 17340 » after the earlier launch had
 * closed), so a PID seen before counts as a fresh process again only once the
 * exit of the process that held it was observed.
 */
export class XtreamElectronPidLedger {
    private readonly states = new Map<number, XtreamElectronPidState>();

    /** True unless an earlier launch holds this PID without an observed exit. */
    isFresh(pid: number): boolean {
        return this.states.get(pid) !== 'running';
    }

    recordLaunch(pid: number): void {
        this.states.set(pid, 'running');
    }

    /** Called only after the launch's exit was confirmed. */
    recordExit(pid: number): void {
        if (this.states.get(pid) === 'running') {
            this.states.set(pid, 'exit-observed');
        }
    }

    entries(): readonly (readonly [number, XtreamElectronPidState])[] {
        return [...this.states];
    }
}

export interface XtreamIterationProcessEvidenceOptions extends XtreamLaunchIdentity {
    readonly diagnosticDirectorySha256: string | null;
    readonly iterationDirectory: string;
    readonly startupAttemptCount: number;
    readonly startupRetryReasons: readonly XtreamStartupRetryReason[];
}

/**
 * The child Playwright spawned must be the Electron main process. On Windows
 * Playwright spawns Electron through the shell (`shell: true`, playwright-core
 * 1.66.1 coreBundle.js), so its child is cmd.exe and the main process is that
 * child's own child: there the launcher must be the main process's parent.
 * The recorded PID is always the main process's; one the run saw before is
 * refused until the exit of its earlier process was observed.
 */
export async function captureXtreamLaunchIdentity(
    electronApp: ElectronApplication,
    launcherPid: number | undefined,
    electronPids: XtreamElectronPidLedger,
    createUuid: () => string = randomUUID,
    platform: NodeJS.Platform = process.platform
): Promise<XtreamLaunchIdentity> {
    try {
        const evaluated = (await electronApp.evaluate(async () => ({
            pid: process.pid,
            ppid: process.ppid,
        }))) as unknown;
        const mainPid = readPid(evaluated, 'pid');
        const parentPid = readPid(evaluated, 'ppid');
        const launchedByShell = platform === 'win32' && parentPid === launcherPid;
        // Each refusal names its rule (the real smoke s35 of 30 Nov 2026 said
        // only « …identity-invalid » for one launch out of nine).
        if (!Number.isSafeInteger(launcherPid) || Number(launcherPid) <= 0) {
            invalidProcess('launcher-pid-unreadable');
        }
        if (mainPid !== launcherPid && !launchedByShell) {
            invalidProcess('main-not-launched-by-launcher');
        }
        if (!electronPids.isFresh(mainPid)) {
            invalidProcess(`main-pid-already-seen ${mainPid}`);
        }
        const launchId = `launch-${createUuid()}`;
        if (!/^launch-[a-f0-9-]{36}$/u.test(launchId)) {
            invalidProcess('launch-id-invalid');
        }
        electronPids.recordLaunch(mainPid);
        return Object.freeze({
            electronPid: mainPid,
            launchId,
        });
    } catch (error) {
        if (isProcessIdentityFailure(error)) throw error;
        invalidProcess('main-evaluate-failed');
    }
}

export async function createXtreamIterationProcessEvidence(
    options: XtreamIterationProcessEvidenceOptions
): Promise<XtreamIterationProcessEvidence> {
    try {
        if (
            !Number.isSafeInteger(options.electronPid) ||
            options.electronPid <= 0 ||
            !/^launch-[a-f0-9-]{36}$/u.test(options.launchId) ||
            !validStartupEvidence(
                options.startupAttemptCount,
                options.startupRetryReasons
            )
        ) {
            invalidProcess();
        }
        const stats = await lstat(options.iterationDirectory);
        if (!stats.isDirectory() || stats.isSymbolicLink()) invalidProcess();
        const canonicalDirectory = await realpath(options.iterationDirectory);
        const pathSha256 = sha256(canonicalDirectory);
        const profileDirectorySha256 =
            options.diagnosticDirectorySha256 === null
                ? pathSha256
                : options.diagnosticDirectorySha256;
        if (!/^[a-f0-9]{64}$/u.test(profileDirectorySha256)) {
            invalidProcess();
        }
        return Object.freeze({
            electronPid: options.electronPid,
            freshProcessVerified: true,
            launchId: options.launchId,
            profileDirectorySha256,
            startupAttemptCount: options.startupAttemptCount as 1 | 2,
            startupRetryReasons: Object.freeze([
                ...options.startupRetryReasons,
            ]),
        });
    } catch (error) {
        if (isProcessIdentityFailure(error)) throw error;
        invalidProcess();
    }
}

function validStartupEvidence(
    attemptCount: number,
    retryReasons: readonly XtreamStartupRetryReason[]
): boolean {
    return (
        (attemptCount === 1 || attemptCount === 2) &&
        Array.isArray(retryReasons) &&
        retryReasons.length === attemptCount - 1 &&
        retryReasons.every((reason) =>
            Object.values(XTREAM_STARTUP_RETRY_REASON).includes(reason)
        )
    );
}

function readPid(value: unknown, key: 'pid' | 'ppid'): number {
    const pid =
        typeof value === 'object' && value !== null
            ? (value as Record<string, unknown>)[key]
            : undefined;
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
        invalidProcess(`main-${key}-unreadable`);
    }
    return pid;
}

function sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex');
}

const PROCESS_IDENTITY_INVALID = 'xtream-electron-process-identity-invalid';

function isProcessIdentityFailure(error: unknown): boolean {
    return (
        error instanceof Error &&
        (error.message === PROCESS_IDENTITY_INVALID ||
            error.message.startsWith(`${PROCESS_IDENTITY_INVALID}: `))
    );
}

function invalidProcess(rule?: string): never {
    throw new Error(
        rule === undefined
            ? PROCESS_IDENTITY_INVALID
            : `${PROCESS_IDENTITY_INVALID}: ${rule}`
    );
}
