import {
    XTREAM_SCENARIO_ID,
    type XtreamControlState,
    type XtreamLedgerEntry,
    type XtreamOccurrence,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';

const FULL_ACTIONS = [
    'get_account_info',
    'get_live_categories',
    'get_vod_categories',
    'get_series_categories',
    'get_live_streams',
    'get_vod_streams',
    'get_series',
] as const;
const CATEGORY_ACTIONS = FULL_ACTIONS.slice(1, 4);
/**
 * R5 (C216 a, Hugo, 29 Nov 2026): « Préparer » updates a fully imported
 * account in place. The main process reads each type in turn, its categories
 * then its streams, and the account not at all
 * (apps/electron-backend/src/app/services/xtream-catalog-update.ts, the loop
 * on `types`) — Films, Direct, then Séries on the real smoke s28 of 30 Nov
 * 2026, each request arriving once the one before has answered.
 */
const UPDATE_IN_PLACE_ACTIONS = [
    'get_vod_categories',
    'get_vod_streams',
    'get_live_categories',
    'get_live_streams',
    'get_series_categories',
    'get_series',
] as const;

/**
 * The update in place lasts about a second on the 100k catalog (real smoke
 * m3 of 30 Nov 2026: 1 005 ms from the click to « … is up to date. »), too
 * short for the background actions. In the background scenario the mock
 * holds the update's last list, its series, until the actions are done
 * (R5-e2e-banc-fond, 30 Nov 2026): that request alone passes « blocked »
 * between its arrival and its answer.
 */
export const XTREAM_BACKGROUND_HELD_ACTION = 'get_series';

function heldAction(scenarioId: XtreamScenarioId): string | null {
    return scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI
        ? XTREAM_BACKGROUND_HELD_ACTION
        : null;
}

function updatesInPlace(scenarioId: XtreamScenarioId): boolean {
    return (
        scenarioId === XTREAM_SCENARIO_ID.REFRESH_LARGE ||
        scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI
    );
}

interface ExpectedAction {
    readonly action: string;
    readonly count: number;
}

interface RequestLifecycle {
    readonly arrived: number;
    readonly responded: number;
}

export function assertXtreamScenarioObservations(
    scenarioId: XtreamScenarioId,
    state: XtreamControlState
): void {
    const expected = expectedActions(scenarioId);
    const held = heldAction(scenarioId);
    if (
        state.occurrences.length !== expected.length ||
        state.ledger.length !==
            expected.reduce((total, entry) => total + entry.count * 2, 0) +
                (held === null ? 0 : 1)
    ) {
        throw new Error('action cardinality');
    }

    const lifecycle = new Map<string, readonly RequestLifecycle[]>();
    for (const expectedAction of expected) {
        const occurrences = state.occurrences.filter(
            (entry) => entry.action === expectedAction.action
        );
        const entries = state.ledger.filter(
            (entry) => entry.action === expectedAction.action
        );
        const isHeld = expectedAction.action === held;
        if (
            occurrences.length !== 1 ||
            !isExpectedOccurrence(occurrences[0], expectedAction.count) ||
            entries.length !== expectedAction.count * 2 + (isHeld ? 1 : 0)
        ) {
            throw new Error('action occurrence');
        }

        const requests = Array.from(
            { length: expectedAction.count },
            (_, index) =>
                requestLifecycle(entries, state.epoch, index + 1, isHeld)
        );
        assertOccurrenceStartOrder(requests);
        lifecycle.set(expectedAction.action, requests);
    }
    if (
        state.occurrences.some(
            (entry) => !expected.some(({ action }) => action === entry.action)
        ) ||
        state.ledger.some(
            (entry) => !expected.some(({ action }) => action === entry.action)
        )
    ) {
        throw new Error('unexpected action');
    }
    assertActionOrder(scenarioId, expected, lifecycle);
}

function expectedActions(
    scenarioId: XtreamScenarioId
): readonly ExpectedAction[] {
    if (scenarioId === XTREAM_SCENARIO_ID.DELETE_LARGE) return [];
    if (updatesInPlace(scenarioId)) {
        return UPDATE_IN_PLACE_ACTIONS.map((action) => ({ action, count: 1 }));
    }
    const actions =
        scenarioId === XTREAM_SCENARIO_ID.CANCEL_IMPORT
            ? FULL_ACTIONS.slice(0, 5)
            : FULL_ACTIONS;
    // Aurora reads the account once more than IPTVnator on import (seen on a
    // real smoke run on 30 Nov 2026), and a cancelled import starts the same
    // way (real smoke s36: three reads before the cancellation).
    const accountReads =
        scenarioId === XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE ||
        scenarioId === XTREAM_SCENARIO_ID.CANCEL_IMPORT
            ? 3
            : 2;
    return actions.map((action) => ({
        action,
        count: action === 'get_account_info' ? accountReads : 1,
    }));
}

function requestLifecycle(
    entries: readonly XtreamLedgerEntry[],
    epoch: number,
    occurrence: number,
    held: boolean
): RequestLifecycle {
    const requestEntries = entries.filter(
        (entry) => entry.occurrence === occurrence
    );
    const arrived = requestEntries.find((entry) => entry.status === 'arrived');
    const blocked = requestEntries.find((entry) => entry.status === 'blocked');
    const responded = requestEntries.find(
        (entry) => entry.status === 'responded'
    );
    if (
        requestEntries.length !== (held ? 3 : 2) ||
        !isExpectedLedger(arrived, epoch, occurrence) ||
        !isExpectedLedger(responded, epoch, occurrence) ||
        arrived.status !== 'arrived' ||
        responded.status !== 'responded' ||
        arrived.atMs > responded.atMs ||
        (held &&
            (!isExpectedLedger(blocked, epoch, occurrence) ||
                blocked.atMs < arrived.atMs ||
                blocked.atMs > responded.atMs))
    ) {
        throw new Error('action lifecycle');
    }
    return { arrived: arrived.atMs, responded: responded.atMs };
}

function assertOccurrenceStartOrder(
    requests: readonly RequestLifecycle[]
): void {
    for (let index = 1; index < requests.length; index += 1) {
        if (
            (requests[index - 1]?.arrived ?? Number.POSITIVE_INFINITY) >
            (requests[index]?.arrived ?? Number.NEGATIVE_INFINITY)
        ) {
            throw new Error('occurrence start order');
        }
    }
}

function assertActionOrder(
    scenarioId: XtreamScenarioId,
    expected: readonly ExpectedAction[],
    lifecycle: ReadonlyMap<string, readonly RequestLifecycle[]>
): void {
    if (expected.length === 0) return;
    if (updatesInPlace(scenarioId)) {
        let previous: RequestLifecycle | undefined;
        for (const action of UPDATE_IN_PLACE_ACTIONS) {
            const request = lifecycle.get(action)?.[0];
            if (!request || (previous && previous.responded > request.arrived)) {
                throw new Error('update order');
            }
            previous = request;
        }
        return;
    }
    const accounts = lifecycle.get('get_account_info');
    const account = accounts?.at(-1);
    const liveCategory = lifecycle.get(CATEGORY_ACTIONS[0])?.[0];
    const vodCategory = lifecycle.get(CATEGORY_ACTIONS[1])?.[0];
    const seriesCategory = lifecycle.get(CATEGORY_ACTIONS[2])?.[0];
    const live = lifecycle.get('get_live_streams')?.[0];
    if (
        !account ||
        !liveCategory ||
        !vodCategory ||
        !seriesCategory ||
        account.responded >
            Math.min(
                liveCategory.arrived,
                vodCategory.arrived,
                seriesCategory.arrived
            ) ||
        !live ||
        Math.max(
            liveCategory.responded,
            vodCategory.responded,
            seriesCategory.responded
        ) > live.arrived
    ) {
        throw new Error('action order');
    }
    const vod = lifecycle.get('get_vod_streams')?.[0];
    const series = lifecycle.get('get_series')?.[0];
    if (
        (vod && live.responded > vod.arrived) ||
        (series && (!vod || vod.responded > series.arrived))
    ) {
        throw new Error('content order');
    }
}

function isExpectedOccurrence(
    value: XtreamOccurrence | undefined,
    count: number
): boolean {
    return (
        value?.scenario === 'performance-100k' &&
        value.transport === 'direct' &&
        value.categoryId === 'all' &&
        value.count === count
    );
}

function isExpectedLedger(
    value: XtreamLedgerEntry | undefined,
    epoch: number,
    occurrence: number
): value is XtreamLedgerEntry {
    return (
        value?.scenario === 'performance-100k' &&
        value.transport === 'direct' &&
        value.categoryId === 'all' &&
        value.epoch === epoch &&
        value.occurrence === occurrence
    );
}
