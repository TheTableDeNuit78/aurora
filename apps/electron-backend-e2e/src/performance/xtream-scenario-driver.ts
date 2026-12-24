import type { Locator, Page } from '@playwright/test';

import {
    expectedXtreamWorkerRequestInventory,
    XTREAM_SCENARIO_ID,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import {
    installXtreamCancellationObserver,
    type XtreamCancellationEvidence,
    type XtreamCancellationObserver,
} from './xtream-scenario-cancellation-observer';
import {
    installXtreamOperationWindow,
    type XtreamOperationWindow,
} from './xtream-scenario-operation-observer';
import {
    installXtreamUpdateWindow,
    type XtreamUpdateWindow,
    type XtreamUpdateWindowSnapshot,
} from './xtream-scenario-update-observer';
import {
    prepareXtreamAddTrigger,
    prepareXtreamSourceActionTrigger,
    waitForXtreamCancellationTerminal,
    waitForXtreamCatalogTerminal,
    waitForXtreamUpdateTerminal,
    removeXtreamSource,
    waitForXtreamSourceRowGone,
} from './xtream-scenario-ui';
import { assertXtreamMockOrigin } from './xtream-control-client';
import { assertXtreamBackgroundRefreshActive } from './xtream-renderer-probe';

export const XTREAM_SYNTHETIC_CREDENTIALS = Object.freeze({
    password: 'performance',
    username: 'performance',
} as const);

// The sum of each scenario's worker request inventory: written by hand it
// drifted from the inventory once Aurora's import read more (30 Nov 2026).
export const XTREAM_SCENARIO_DATABASE_REQUEST_COUNT: Readonly<
    Record<XtreamScenarioId, number>
> = Object.freeze(
    Object.fromEntries(
        Object.values(XTREAM_SCENARIO_ID).map((scenarioId) => [
            scenarioId,
            expectedXtreamWorkerRequestInventory(scenarioId).reduce(
                (total, { count }) => total + count,
                0
            ),
        ])
    ) as Record<XtreamScenarioId, number>
);

export interface PrepareXtreamScenarioOptions {
    readonly scenarioId: XtreamScenarioId;
    readonly serverUrl: string;
    readonly sourceTitle: string;
}

/**
 * Since R5 the background refresh is the update in place (C216 a): the
 * renderer has no operation ID nor playlist ID of it — the main process asks
 * the worker itself. The assembly binds it to the marks around each catalog
 * write instead (DB_BEGIN_CATALOG_SYNC_APART, DB_END_CATALOG_SYNC_APART).
 */
export interface XtreamBackgroundActionContext {
    readonly operation: 'xtream-update';
    readonly page: Page;
    readonly sourceTitle: string;
}

export interface XtreamBackgroundProbeEvidence<Result = unknown> {
    readonly completedEpochMs: number;
    readonly operation: 'xtream-update';
    readonly result: Result;
    readonly startedEpochMs: number;
}

export type XtreamBackgroundProbe<Result> = (
    context: XtreamBackgroundActionContext
) => Promise<Result>;

export interface XtreamScenarioTriggerEvidence {
    readonly scenarioId: XtreamScenarioId;
    readonly triggerEpochMs: number;
}

export interface XtreamScenarioTerminalEvidence {
    readonly backgroundProbe: XtreamBackgroundProbeEvidence | null;
    readonly cancellation: XtreamCancellationEvidence | null;
    readonly operation: XtreamUpdateWindowSnapshot | null;
    readonly scenarioId: XtreamScenarioId;
    readonly terminalEpochMs: number;
}

export interface PreparedXtreamScenario {
    readonly backgroundOperation: XtreamUpdateWindow | null;
    readonly expectedDatabaseRequestCount: number;
    readonly scenarioId: XtreamScenarioId;
    readonly sourceTitle: string;
    dispose(): Promise<void>;
    runBackgroundProbe<Result>(
        probe: XtreamBackgroundProbe<Result>
    ): Promise<XtreamBackgroundProbeEvidence<Result>>;
    trigger(): Promise<XtreamScenarioTriggerEvidence>;
    waitForTerminal(): Promise<XtreamScenarioTerminalEvidence>;
}

export async function prepareXtreamScenario(
    page: Page,
    options: PrepareXtreamScenarioOptions
): Promise<PreparedXtreamScenario> {
    validateOptions(options);
    let backgroundOperation: XtreamUpdateWindow | null = null;
    try {
        if (options.scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI) {
            backgroundOperation = await installXtreamUpdateWindow(
                page,
                options.sourceTitle
            );
        }
        const trigger = await prepareFinalTrigger(page, options);
        return createPreparedScenario({
            backgroundOperation,
            cancellationObserver: null,
            deleteOperation: null,
            updateOperation: null,
            options,
            page,
            trigger,
        });
    } catch (error) {
        await Promise.allSettled([backgroundOperation?.dispose()]);
        throw error;
    }
}

interface PreparedState {
    readonly backgroundOperation: XtreamUpdateWindow | null;
    cancellationObserver: XtreamCancellationObserver | null;
    /** The playlist delete, armed before its commit click. */
    deleteOperation: XtreamOperationWindow<'delete-playlist'> | null;
    /**
     * The measured refresh, armed before its click: a Material toast can be
     * replaced by the next one before a polling wait sees it; a mutation
     * observer cannot miss it (30 Nov 2026).
     */
    updateOperation: XtreamUpdateWindow | null;
    readonly options: PrepareXtreamScenarioOptions;
    readonly page: Page;
    readonly trigger: Locator;
}

function createPreparedScenario(state: PreparedState): PreparedXtreamScenario {
    let triggered = false;
    let disposed = false;
    let backgroundProbeStarted = false;
    let backgroundProbe: XtreamBackgroundProbeEvidence | null = null;
    let terminalPromise: Promise<XtreamScenarioTerminalEvidence> | null = null;
    const dispose = async (): Promise<void> => {
        if (disposed) return;
        disposed = true;
        await Promise.allSettled([
            state.cancellationObserver?.dispose(),
            state.backgroundOperation?.dispose(),
            state.deleteOperation?.dispose(),
            state.updateOperation?.dispose(),
        ]);
    };
    const prepared: PreparedXtreamScenario = {
        backgroundOperation: state.backgroundOperation,
        expectedDatabaseRequestCount:
            XTREAM_SCENARIO_DATABASE_REQUEST_COUNT[state.options.scenarioId],
        scenarioId: state.options.scenarioId,
        sourceTitle: state.options.sourceTitle,
        dispose,
        async runBackgroundProbe<Result>(probe: XtreamBackgroundProbe<Result>) {
            if (!triggered) {
                throw new Error('xtream-scenario-not-triggered');
            }
            if (!state.backgroundOperation) {
                throw new Error('xtream-background-operation-unavailable');
            }
            if (backgroundProbeStarted) {
                throw new Error('xtream-background-probe-already-started');
            }
            if (typeof probe !== 'function') {
                throw new Error('xtream-background-probe-invalid');
            }
            backgroundProbeStarted = true;
            await state.backgroundOperation.waitForActive();
            const before = await state.backgroundOperation.assertActive();
            const startedEpochMs = Date.now();
            const result = await probe(actionContext(state, before));
            await assertXtreamBackgroundRefreshActive(state.page);
            await state.backgroundOperation.assertActive();
            const completedEpochMs = Date.now();
            const evidence: XtreamBackgroundProbeEvidence<Result> =
                Object.freeze({
                    completedEpochMs,
                    operation: before.operation,
                    result,
                    startedEpochMs,
                });
            backgroundProbe = evidence;
            return evidence;
        },
        async trigger() {
            if (triggered) {
                throw new Error('xtream-scenario-already-triggered');
            }
            triggered = true;
            if (state.options.scenarioId === XTREAM_SCENARIO_ID.CANCEL_IMPORT) {
                state.cancellationObserver =
                    await installXtreamCancellationObserver(state.page);
            }
            if (state.options.scenarioId === XTREAM_SCENARIO_ID.DELETE_LARGE) {
                // A fast delete can bring its row back and drop it again
                // before a UI wait starts; the operation's own events cannot
                // be missed once armed.
                state.deleteOperation = await installXtreamOperationWindow(
                    state.page,
                    'delete-playlist'
                );
            }
            if (state.options.scenarioId === XTREAM_SCENARIO_ID.REFRESH_LARGE) {
                state.updateOperation = await installXtreamUpdateWindow(
                    state.page,
                    state.options.sourceTitle
                );
            }
            let commit = state.trigger;
            if (state.options.scenarioId === XTREAM_SCENARIO_ID.DELETE_LARGE) {
                commit = await removeXtreamSource(state.page, state.trigger);
            }
            const triggerEpochMs = Date.now();
            await commit.click();
            return {
                scenarioId: state.options.scenarioId,
                triggerEpochMs,
            };
        },
        async waitForTerminal() {
            if (!triggered) {
                throw new Error('xtream-scenario-not-triggered');
            }
            terminalPromise ??= waitForScenarioTerminal(
                state,
                () => backgroundProbe
            ).finally(dispose);
            return terminalPromise;
        },
    };
    return Object.freeze(prepared);
}

async function waitForScenarioTerminal(
    state: PreparedState,
    readBackgroundProbe: () => XtreamBackgroundProbeEvidence | null
): Promise<XtreamScenarioTerminalEvidence> {
    let cancellation: XtreamCancellationEvidence | null = null;
    let operation: XtreamUpdateWindowSnapshot | null = null;
    switch (state.options.scenarioId) {
        case XTREAM_SCENARIO_ID.CANCEL_IMPORT:
            if (!state.cancellationObserver) {
                throw new Error('xtream-cancellation-observer-unavailable');
            }
            cancellation = await state.cancellationObserver.waitForClick();
            await waitForXtreamCancellationTerminal(state.page);
            break;
        case XTREAM_SCENARIO_ID.DELETE_LARGE: {
            if (!state.deleteOperation) {
                throw new Error('xtream-delete-operation-unavailable');
            }
            const deleted = await state.deleteOperation.waitForTerminal();
            if (deleted.terminalStatus !== 'completed') {
                throw new Error('xtream-delete-did-not-complete');
            }
            await waitForXtreamSourceRowGone(
                state.page,
                state.options.sourceTitle
            );
            break;
        }
        case XTREAM_SCENARIO_ID.BACKGROUND_UI:
            if (readBackgroundProbe() === null) {
                throw new Error('xtream-background-probe-incomplete');
            }
            if (!state.backgroundOperation) {
                throw new Error('xtream-background-operation-unavailable');
            }
            // « … is up to date. » ends it wherever the actions left the
            // window: no route change and no catalog reload since R5.
            operation = await state.backgroundOperation.waitForTerminal();
            if (operation.terminalStatus !== 'completed') {
                throw new Error('xtream-background-update-did-not-complete');
            }
            break;
        case XTREAM_SCENARIO_ID.REFRESH_LARGE: {
            if (!state.updateOperation) {
                throw new Error('xtream-update-operation-unavailable');
            }
            const updated = await state.updateOperation.waitForTerminal();
            if (updated.terminalStatus !== 'completed') {
                throw new Error('xtream-update-did-not-complete');
            }
            await waitForXtreamUpdateTerminal(
                state.page,
                state.options.sourceTitle
            );
            break;
        }
        case XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE:
            await waitForXtreamCatalogTerminal(state.page);
            break;
    }
    return {
        backgroundProbe: readBackgroundProbe(),
        cancellation,
        operation,
        scenarioId: state.options.scenarioId,
        terminalEpochMs: Date.now(),
    };
}

async function prepareFinalTrigger(
    page: Page,
    options: PrepareXtreamScenarioOptions
): Promise<Locator> {
    switch (options.scenarioId) {
        case XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE:
        case XTREAM_SCENARIO_ID.CANCEL_IMPORT:
            return prepareXtreamAddTrigger(page, {
                ...XTREAM_SYNTHETIC_CREDENTIALS,
                serverUrl: options.serverUrl,
                sourceTitle: options.sourceTitle,
            });
        case XTREAM_SCENARIO_ID.REFRESH_LARGE:
        case XTREAM_SCENARIO_ID.BACKGROUND_UI:
            return prepareXtreamSourceActionTrigger(
                page,
                options.sourceTitle,
                'refresh'
            );
        case XTREAM_SCENARIO_ID.DELETE_LARGE:
            return prepareXtreamSourceActionTrigger(
                page,
                options.sourceTitle,
                'delete'
            );
    }
}

function actionContext(
    state: PreparedState,
    snapshot: XtreamUpdateWindowSnapshot
): XtreamBackgroundActionContext {
    return {
        operation: snapshot.operation,
        page: state.page,
        sourceTitle: state.options.sourceTitle,
    };
}

function validateOptions(options: PrepareXtreamScenarioOptions): void {
    if (!(options.scenarioId in XTREAM_SCENARIO_DATABASE_REQUEST_COUNT)) {
        throw new Error('xtream-scenario-id-invalid');
    }
    try {
        assertXtreamMockOrigin(options.serverUrl);
    } catch {
        throw new Error('Xtream scenario requires a loopback mock origin');
    }
    if (
        options.sourceTitle.length === 0 ||
        options.sourceTitle.length > 128 ||
        options.sourceTitle.trim() !== options.sourceTitle ||
        hasControlCharacter(options.sourceTitle)
    ) {
        throw new Error('xtream-scenario-source-title-invalid');
    }
}

function hasControlCharacter(value: string): boolean {
    return Array.from(value).some((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint <= 31 || codePoint === 127;
    });
}
