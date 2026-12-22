import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    XTREAM_SCENARIO_ID,
    type XtreamControlState,
    type XtreamLedgerEntry,
    type XtreamPerformanceManifest,
} from './xtream-benchmark-contract';
import { assertXtreamControlStateForScenario } from './xtream-control-client';

const MANIFEST: XtreamPerformanceManifest = {
    epoch: 1,
    scenario: 'performance-100k',
    seed: 91_001,
    counts: {
        categories: { live: 60, vod: 20, series: 20, total: 100 },
        items: {
            live: 60_000,
            vod: 20_000,
            series: 20_000,
            total: 100_000,
        },
    },
    bytes: 12_345_678,
    catalogSha256:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
};

const FULL_ACTIONS = [
    'get_account_info',
    'get_live_categories',
    'get_vod_categories',
    'get_series_categories',
    'get_live_streams',
    'get_vod_streams',
    'get_series',
] as const;

/** R5: the update in place, as the real smoke s28 of 30 Nov 2026 saw it. */
const UPDATE_IN_PLACE_ACTIONS = [
    'get_vod_categories',
    'get_vod_streams',
    'get_live_categories',
    'get_live_streams',
    'get_series_categories',
    'get_series',
] as const;

const UPDATE_SCENARIOS = [
    XTREAM_SCENARIO_ID.REFRESH_LARGE,
    XTREAM_SCENARIO_ID.BACKGROUND_UI,
] as const;

describe('Xtream mock observation contract', () => {
    it('models exact account-info multiplicity for every measured window', () => {
        // Aurora reads the account three times on import (30 Nov 2026), and
        // as often before a cancellation (real smoke s36).
        assert.doesNotThrow(() =>
            validate(
                XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
                controlState(FULL_ACTIONS, 3)
            )
        );
        assert.doesNotThrow(() =>
            validate(
                XTREAM_SCENARIO_ID.CANCEL_IMPORT,
                controlState(FULL_ACTIONS.slice(0, 5), 3)
            )
        );
        for (const scenarioId of UPDATE_SCENARIOS) {
            assert.doesNotThrow(() =>
                validate(
                    scenarioId,
                    held(scenarioId, controlState(UPDATE_IN_PLACE_ACTIONS, 0))
                )
            );
        }
        assert.doesNotThrow(() =>
            validate(XTREAM_SCENARIO_ID.DELETE_LARGE, controlState([], 0))
        );
    });

    it('rejects account-info multiplicity from a different scenario window', () => {
        for (const [scenarioId, state] of [
            [
                XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
                controlState(FULL_ACTIONS, 2),
            ],
            [
                XTREAM_SCENARIO_ID.CANCEL_IMPORT,
                controlState(FULL_ACTIONS.slice(0, 5), 2),
            ],
        ] as const) {
            assert.throws(
                () => validate(scenarioId, state),
                /invalid Xtream mock observations/
            );
        }

        // The update in place reads no account, and every one of its lists.
        for (const scenarioId of UPDATE_SCENARIOS) {
            for (const state of [
                controlState(FULL_ACTIONS, 2),
                controlState(FULL_ACTIONS, 1),
                controlState(
                    ['get_account_info', ...UPDATE_IN_PLACE_ACTIONS],
                    1
                ),
                controlState(UPDATE_IN_PLACE_ACTIONS.slice(0, 5), 0),
            ]) {
                assert.throws(
                    () => validate(scenarioId, held(scenarioId, state)),
                    /invalid Xtream mock observations/
                );
            }
        }
    });

    it('requires the update in place to read each list once the one before has answered', () => {
        const exact = controlState(UPDATE_IN_PLACE_ACTIONS, 0);
        const at = (action: string, status: string): number => {
            const entry = exact.ledger.find(
                (item) => item.action === action && item.status === status
            );
            assert.ok(entry);
            return entry.atMs;
        };
        const overlapping = {
            ...exact,
            ledger: exact.ledger.map((entry) =>
                entry.action === 'get_live_categories' &&
                entry.status === 'arrived'
                    ? {
                          ...entry,
                          atMs: at('get_vod_streams', 'responded') - 0.5,
                      }
                    : entry
            ),
        };
        const seriesFirst = controlState(
            [
                'get_series_categories',
                'get_series',
                ...UPDATE_IN_PLACE_ACTIONS.slice(0, 4),
            ],
            0
        );
        for (const scenarioId of UPDATE_SCENARIOS) {
            assert.doesNotThrow(() =>
                validate(scenarioId, held(scenarioId, exact))
            );
            for (const invalid of [overlapping, seriesFirst]) {
                assert.throws(
                    () => validate(scenarioId, held(scenarioId, invalid)),
                    /invalid Xtream mock observations: update order/
                );
            }
        }
    });

    // R5-e2e-banc-fond: the background scenario's mock holds the update's
    // series list until Aurora's actions are done, and that request alone
    // passes « blocked » between its arrival and its answer.
    it('requires the background update to hold its series list once, inside its request', () => {
        const background = XTREAM_SCENARIO_ID.BACKGROUND_UI;
        const plain = controlState(UPDATE_IN_PLACE_ACTIONS, 0);
        const exact = held(background, plain);
        const seriesArrival = plain.ledger.find(
            (entry) =>
                entry.action === 'get_series' && entry.status === 'arrived'
        );
        assert.ok(seriesArrival);
        const moveBlocked = (patch: Partial<XtreamLedgerEntry>) => ({
            ...exact,
            ledger: exact.ledger.map((entry) =>
                entry.status === 'blocked' ? { ...entry, ...patch } : entry
            ),
        });

        assert.doesNotThrow(() => validate(background, exact));
        assert.throws(
            () => validate(background, plain),
            /invalid Xtream mock observations: action cardinality/
        );
        // The plain update holds nothing.
        assert.throws(
            () => validate(XTREAM_SCENARIO_ID.REFRESH_LARGE, exact),
            /invalid Xtream mock observations: action cardinality/
        );
        for (const invalid of [
            moveBlocked({ atMs: seriesArrival.atMs - 0.5 }),
            moveBlocked({ atMs: seriesArrival.atMs + 2 }),
        ]) {
            assert.throws(
                () => validate(background, invalid),
                /invalid Xtream mock observations: action lifecycle/
            );
        }
        assert.throws(
            () =>
                validate(
                    background,
                    moveBlocked({ action: 'get_vod_streams' })
                ),
            /invalid Xtream mock observations: action occurrence/
        );
    });

    it('allows account overlap but requires complete route-account causality', () => {
        const exact = controlState(FULL_ACTIONS, 3);
        const duplicateArrival = {
            ...exact,
            ledger: exact.ledger.map((entry) =>
                entry.action === 'get_account_info' &&
                entry.occurrence === 2 &&
                entry.status === 'responded'
                    ? { ...entry, status: 'arrived' }
                    : entry
            ),
        };
        const overlappingAccounts = {
            ...exact,
            ledger: exact.ledger.map((entry) =>
                entry.action === 'get_account_info' &&
                entry.occurrence === 1 &&
                entry.status === 'responded'
                    ? { ...entry, atMs: 25 }
                    : entry
            ),
        };
        // The last account read answers after the categories arrive (40).
        const routeAccountAfterCategories = {
            ...exact,
            ledger: exact.ledger.map((entry) =>
                entry.action === 'get_account_info' &&
                entry.occurrence === 3 &&
                entry.status === 'responded'
                    ? { ...entry, atMs: 45 }
                    : entry
            ),
        };
        const reversedAccountStarts = {
            ...exact,
            ledger: exact.ledger.map((entry) =>
                entry.action === 'get_account_info' &&
                entry.occurrence === 2 &&
                entry.status === 'arrived'
                    ? { ...entry, atMs: 9 }
                    : entry
            ),
        };

        assert.doesNotThrow(() =>
            validate(
                XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
                overlappingAccounts
            )
        );
        for (const invalid of [
            duplicateArrival,
            reversedAccountStarts,
            routeAccountAfterCategories,
        ]) {
            assert.throws(
                () =>
                    validate(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE, invalid),
                /invalid Xtream mock observations/
            );
        }
    });
});

function validate(
    scenarioId: Parameters<typeof assertXtreamControlStateForScenario>[0],
    state: XtreamControlState
): void {
    assertXtreamControlStateForScenario(scenarioId, state, MANIFEST);
}

/**
 * The background scenario's hold, as the mock records it: its series list
 * « blocked » between its arrival and its answer. Other scenarios unchanged.
 */
function held(
    scenarioId: Parameters<typeof assertXtreamControlStateForScenario>[0],
    state: XtreamControlState
): XtreamControlState {
    if (scenarioId !== XTREAM_SCENARIO_ID.BACKGROUND_UI) return state;
    return {
        ...state,
        ledger: state.ledger.flatMap((entry) =>
            entry.action === 'get_series' && entry.status === 'arrived'
                ? [
                      entry,
                      { ...entry, status: 'blocked', atMs: entry.atMs + 0.5 },
                  ]
                : [entry]
        ),
    };
}

function controlState(
    actions: readonly string[],
    accountCount: number,
    routeAccountAfterContent = false
): XtreamControlState {
    const counts = new Map(
        actions.map((action) => [
            action,
            action === 'get_account_info' ? accountCount : 1,
        ])
    );
    let order = 1;
    return {
        epoch: MANIFEST.epoch,
        prepared: MANIFEST,
        rules: [],
        heldIds: [],
        heldCount: 0,
        occurrences: [...counts].map(([action, count]) => ({
            scenario: 'performance-100k',
            transport: 'direct',
            action,
            categoryId: 'all',
            count,
        })),
        ledger: [...counts].flatMap(([action, count]) =>
            Array.from({ length: count }, (_, index) => {
                const routeAccount =
                    routeAccountAfterContent &&
                    action === 'get_account_info' &&
                    index === 1;
                const arrived = routeAccount ? 1_000 : order++ * 10;
                return [
                    {
                        scenario: 'performance-100k',
                        transport: 'direct',
                        action,
                        categoryId: 'all',
                        epoch: MANIFEST.epoch,
                        occurrence: index + 1,
                        status: 'arrived',
                        atMs: arrived,
                    },
                    {
                        scenario: 'performance-100k',
                        transport: 'direct',
                        action,
                        categoryId: 'all',
                        epoch: MANIFEST.epoch,
                        occurrence: index + 1,
                        status: 'responded',
                        atMs: arrived + 1,
                    },
                ];
            }).flat()
        ),
    };
}
