import { join } from 'node:path';

import {
    ELECTRON_RUNTIME_ENVIRONMENT_KEYS,
    type LaunchedElectronApp,
} from '../electron-test-fixtures';
import {
    XTREAM_SCENARIO_ID,
    type XtreamIterationDefinition,
    type XtreamPerformanceManifest,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import { writeXtreamSafeJson } from './xtream-benchmark-artifacts';
import type { XtreamControlClient } from './xtream-control-client';
import { assertXtreamControlStateForScenario } from './xtream-control-client';
import {
    validateXtreamDiagnosticArtifacts,
    type XtreamDiagnosticArtifactEvidence,
} from './xtream-diagnostic-artifacts';
import {
    readXtreamMainCaptureStatus,
    startMainCapture,
    type MainCaptureStartOptions,
    type XtreamMainCaptureResult,
    type XtreamMainCaptureStatus,
} from './m3u-refresh-main-capture';
import {
    describeXtreamMainCaptureOutcomes,
    isXtreamMainCaptureSettled,
} from './xtream-main-settlement';
import type { XtreamRendererCaptureMetrics } from './xtream-renderer-capture';
import {
    assertCompleteXtreamRendererProbe,
    beginXtreamRendererOperation,
    stopXtreamRendererProbe,
    waitForXtreamRendererTerminal,
} from './xtream-renderer-probe-control';
import { installXtreamRendererProbe } from './xtream-renderer-probe';
import { prepareXtreamScenario } from './xtream-scenario-driver';
import type { XtreamArtifactSafetyContext } from './xtream-summary-contract';

export interface SeedXtreamExistingPortalOptions {
    readonly app: LaunchedElectronApp;
    readonly captureOptions: MainCaptureStartOptions;
    readonly control: XtreamControlClient;
    readonly fixture: XtreamPerformanceManifest;
    readonly iterationDirectory: string;
    readonly safety: XtreamArtifactSafetyContext;
    readonly serverUrl: string;
    readonly sourceTitle: string;
}

export async function prearmXtreamDatabaseWorker(
    app: LaunchedElectronApp
): Promise<void> {
    // Main owns schema creation but loads the renderer first. Fence that
    // startup promise before the independent worker opens the fresh database.
    const downloads = await app.mainWindow.evaluate(() =>
        window.electron.downloadsGetList()
    );
    if (!Array.isArray(downloads)) {
        throw new Error('xtream-main-database-readiness-invalid');
    }
    const playlists = await app.mainWindow.evaluate(() =>
        window.electron.dbGetAppPlaylists()
    );
    if (!Array.isArray(playlists)) {
        throw new Error('xtream-database-worker-prearm-invalid');
    }
}

export async function seedXtreamExistingPortal(
    options: SeedXtreamExistingPortalOptions
): Promise<void> {
    const seed = await prepareXtreamScenario(options.app.mainWindow, {
        scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
        serverUrl: options.serverUrl,
        sourceTitle: options.sourceTitle,
    });
    let rendererProbeInstalled = false;
    try {
        await installXtreamRendererProbe(options.app.mainWindow, {
            scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
            sourceTitle: options.sourceTitle,
        });
        rendererProbeInstalled = true;
        await startMainCapture(options.app.electronApp, {
            ...options.captureOptions,
            deferMeasurement: false,
            diagnostic: false,
        });
        const captureGeneration = (
            await readXtreamMainCaptureStatus(options.app.electronApp)
        ).captureGeneration;
        await beginXtreamRendererOperation(options.app.mainWindow);
        await seed.trigger();
        const driverTerminal = seed.waitForTerminal();
        await waitForXtreamRendererTerminal(options.app.mainWindow);
        const rendererProbe = await stopXtreamRendererProbe(
            options.app.mainWindow
        );
        rendererProbeInstalled = false;
        assertCompleteXtreamRendererProbe(rendererProbe);
        await assertXtreamSettlementAfterTerminal({
            captureGeneration,
            readStatus: () =>
                readXtreamMainCaptureStatus(options.app.electronApp),
            scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
            terminal: driverTerminal,
        });
        const state = await options.control.state();
        await writeXtreamSafeJson(
            join(options.iterationDirectory, 'seed-control-state.json'),
            state,
            options.safety
        );
        assertXtreamControlStateForScenario(
            XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
            state,
            options.fixture
        );
    } finally {
        await Promise.allSettled([
            rendererProbeInstalled
                ? stopXtreamRendererProbe(options.app.mainWindow)
                : Promise.resolve(),
            seed.dispose(),
        ]);
    }
}

export interface AssertXtreamSettlementAfterTerminalOptions {
    readonly captureGeneration: number;
    readonly readStatus: () => Promise<XtreamMainCaptureStatus>;
    readonly scenarioId: XtreamScenarioId;
    readonly terminal: Promise<unknown>;
    /** The essays' clock; the real one otherwise. */
    readonly clock?: XtreamFollowUpClock;
}

export interface XtreamFollowUpClock {
    readonly nowMs: () => number;
    readonly sleep: (ms: number) => Promise<void>;
}

/**
 * R5 (C216 a, Hugo, 29 Nov 2026): once « Préparer » lets an account go,
 * Aurora's poster counts its catalogue again (workspace-sources.component.ts,
 * the effect on `countContent`). The figures already shown stay until it
 * answers, so for the eye the update ends at « … is up to date. », and this
 * read may still be in flight then (the real smoke s27 of 30 Nov 2026). It
 * is waited for, bounded, and still counted once in the inventory; any other
 * operation not settled at the terminal fails at the first reading, as ever.
 */
export const XTREAM_FOLLOW_UP_READS: Readonly<
    Partial<Record<XtreamScenarioId, readonly string[]>>
> = Object.freeze({
    [XTREAM_SCENARIO_ID.REFRESH_LARGE]: Object.freeze([
        'DB_COUNT_CONTENT_BY_TYPE',
    ]),
    // Under Aurora's gestures the window is on the search, not the accounts
    // page: no recount, but the category column's total, read again once
    // the update brings the categories (the real smoke s46 of 30 Nov 2026).
    [XTREAM_SCENARIO_ID.BACKGROUND_UI]: Object.freeze([
        'DB_GET_ALL_CATEGORIES',
    ]),
    // A cancelled import: once its cache is cleared, Aurora reads the
    // account's detail answers again, about half a second after the
    // cancellation shows (real smokes s32 and s34 of 30 Nov 2026).
    [XTREAM_SCENARIO_ID.CANCEL_IMPORT]: Object.freeze([
        'DB_GET_XTREAM_DETAIL_ANSWERS',
    ]),
});
export const XTREAM_FOLLOW_UP_READ_TIMEOUT_MS = 10_000;
const XTREAM_FOLLOW_UP_READ_POLL_MS = 25;

const REAL_CLOCK: XtreamFollowUpClock = Object.freeze({
    nowMs: () => performance.now(),
    sleep: (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms)),
});

export async function assertXtreamSettlementAfterTerminal(
    options: AssertXtreamSettlementAfterTerminalOptions
): Promise<void> {
    await options.terminal;
    const clock = options.clock ?? REAL_CLOCK;
    const deadline = clock.nowMs() + XTREAM_FOLLOW_UP_READ_TIMEOUT_MS;
    for (;;) {
        const status = await options.readStatus();
        if (status.captureGeneration !== options.captureGeneration) {
            throw new Error('xtream-measured-capture-generation-changed');
        }
        if (isXtreamMainCaptureSettled(status, options.scenarioId)) return;
        if (
            !awaitsOnlyFollowUpReads(status, options.scenarioId) ||
            clock.nowMs() >= deadline
        ) {
            // What the main process ran so far: a missing or late read is
            // named (the real smoke s46 of 30 Nov 2026 needed it).
            throw new Error(
                `xtream-main-not-settled-after-terminal | seen ${describeXtreamMainCaptureOutcomes(status)}`
            );
        }
        await clock.sleep(XTREAM_FOLLOW_UP_READ_POLL_MS);
    }
}

/**
 * Everything but the scenario's follow-up reads is settled, exactly as
 * expected, and those reads are still to come or still running.
 */
function awaitsOnlyFollowUpReads(
    status: XtreamMainCaptureStatus,
    scenarioId: XtreamScenarioId
): boolean {
    const followUp = new Set(XTREAM_FOLLOW_UP_READS[scenarioId] ?? []);
    if (followUp.size === 0) return false;
    if (
        !status.activeOperations.every(({ operation }) =>
            followUp.has(operation)
        )
    ) {
        return false;
    }
    return isXtreamMainCaptureSettled(
        {
            ...status,
            activeOperations: [],
            operationOutcomes: status.operationOutcomes.filter(
                ({ operation }) => !followUp.has(operation)
            ),
        },
        scenarioId,
        followUp
    );
}

export interface FinalizeXtreamCaptureAfterRendererTerminalOptions<
    DriverTerminal,
    MainCapture,
    RendererCapture,
> extends Omit<AssertXtreamSettlementAfterTerminalOptions, 'terminal'> {
    readonly driverTerminal: Promise<DriverTerminal>;
    readonly rendererTerminal: Promise<unknown>;
    readonly stopMain: () => Promise<MainCapture>;
    readonly stopRenderer: () => Promise<RendererCapture>;
}

export interface FinalizedXtreamCapture<
    DriverTerminal,
    MainCapture,
    RendererCapture,
> {
    readonly driverTerminal: DriverTerminal;
    readonly mainCapture: MainCapture;
    readonly rendererCapture: RendererCapture;
}

export async function finalizeXtreamCaptureAfterRendererTerminal<
    DriverTerminal,
    MainCapture,
    RendererCapture,
>(
    options: FinalizeXtreamCaptureAfterRendererTerminalOptions<
        DriverTerminal,
        MainCapture,
        RendererCapture
    >
): Promise<
    FinalizedXtreamCapture<DriverTerminal, MainCapture, RendererCapture>
> {
    await assertXtreamSettlementAfterTerminal({
        captureGeneration: options.captureGeneration,
        readStatus: options.readStatus,
        scenarioId: options.scenarioId,
        terminal: options.rendererTerminal,
    });
    const rendererCapture = options.stopRenderer();
    const mainCapture = options.stopMain();
    const [resolvedRenderer, resolvedMain, driverTerminal] = await Promise.all([
        rendererCapture,
        mainCapture,
        options.driverTerminal,
    ]);
    return Object.freeze({
        driverTerminal,
        mainCapture: resolvedMain,
        rendererCapture: resolvedRenderer,
    });
}

/**
 * Keys the harness never forwards but finds in the Electron main process:
 * Windows adds its logon session keys to the launched process, and the app's
 * profile bootstrap sets IPTVNATOR_DATA_DIR from its own profile
 * (electron-profile-bootstrap.ts). Seen on Windows on 30 Nov 2026. They carry
 * no credential, proxy, or Node option, so they stay accepted.
 */
export const XTREAM_ELECTRON_SELF_SET_ENVIRONMENT_KEYS = Object.freeze([
    'HOMEDRIVE',
    'HOMEPATH',
    'IPTVNATOR_DATA_DIR',
    'LOGONSERVER',
    'PROMPT',
    'SYSTEMDRIVE',
    'USERDOMAIN',
    'USERNAME',
] as const);

export async function assertXtreamBenchmarkEnvironmentIsolated(
    app: LaunchedElectronApp
): Promise<void> {
    const keys = await app.electronApp.evaluate(() => Object.keys(process.env));
    const allowed = new Set(
        [
            ...ELECTRON_RUNTIME_ENVIRONMENT_KEYS,
            'ELECTRON_IS_DEV',
            'IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS',
            'IPTVNATOR_DB_WORKER_BATCH_DELAY_MS',
            'IPTVNATOR_E2E_DATA_DIR',
            'IPTVNATOR_PERF_CAPTURE',
            'IPTVNATOR_PERF_WORKER_PROFILING',
            'IPTVNATOR_TRACE_RENDERER_CONSOLE',
            'NODE_ENV',
            ...XTREAM_ELECTRON_SELF_SET_ENVIRONMENT_KEYS,
        ].map((key) => key.toUpperCase())
    );
    if (!Array.isArray(keys)) {
        throw new Error('xtream-benchmark-environment-reached-electron');
    }
    const leaked = keys.filter(
        (key) => typeof key !== 'string' || !allowed.has(key.toUpperCase())
    );
    if (leaked.length > 0) {
        // Key names only, never their values: they say what to strip.
        throw new Error(
            `xtream-benchmark-environment-reached-electron: ${leaked
                .map((key) => (typeof key === 'string' ? key : typeof key))
                .sort()
                .join(', ')}`
        );
    }
}

export function createXtreamSourceTitle(
    definition: XtreamIterationDefinition
): string {
    return `Synthetic Xtream 100k ${definition.scenarioId} ${definition.runId}`;
}

export async function createXtreamDiagnosticEvidence(
    kind: XtreamIterationDefinition['kind'],
    main: XtreamMainCaptureResult,
    renderer: XtreamRendererCaptureMetrics,
    iterationDirectory: string
): Promise<XtreamDiagnosticArtifactEvidence | null> {
    if (kind !== 'diagnostic') return null;
    return validateXtreamDiagnosticArtifacts(
        {
            main: {
                cpuProfilePath: main.capture.cpuProfilePath,
                heapSnapshotPath: main.capture.heapSnapshotPath,
                workers: main.workers.map(
                    ({
                        kind: workerKind,
                        ordinal,
                        profilePath,
                        snapshotPath,
                    }) => ({
                        kind: workerKind,
                        ordinal,
                        profilePath,
                        snapshotPath,
                    })
                ),
            },
            renderer: {
                cpuProfilePath: renderer.cpuProfilePath,
                heapSnapshotPath: renderer.heapSnapshotPath,
                tracePath: renderer.tracePath,
            },
        },
        iterationDirectory
    );
}
