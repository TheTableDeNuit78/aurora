import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    expectedXtreamWorkerRequestInventory,
    XTREAM_SCENARIO_ID,
} from './xtream-benchmark-contract';

describe('Xtream database-worker request inventory', () => {
    it('defines the exact operation, outcome, and phase multiset for every scenario', () => {
        // Aurora's import and R5's update in place, from the real smokes of
        // 30 Nov 2026 (s24, s27).
        const expectedTotals = new Map([
            [XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE, 45],
            [XTREAM_SCENARIO_ID.REFRESH_LARGE, 11],
            [XTREAM_SCENARIO_ID.DELETE_LARGE, 2],
            [XTREAM_SCENARIO_ID.CANCEL_IMPORT, 24],
            [XTREAM_SCENARIO_ID.BACKGROUND_UI, 14],
        ]);

        for (const scenarioId of Object.values(XTREAM_SCENARIO_ID)) {
            const inventory = expectedXtreamWorkerRequestInventory(scenarioId);
            assert.equal(
                inventory.reduce((total, entry) => total + entry.count, 0),
                expectedTotals.get(scenarioId)
            );
            assert.ok(
                inventory.every(
                    ({ count, operation, success, phases }) =>
                        Number.isSafeInteger(count) &&
                        count > 0 &&
                        operation.startsWith('DB_') &&
                        typeof success === 'boolean' &&
                        phases.every((phase) => phase.length > 0)
                )
            );
        }
    });

    it('updates an imported account in place: synced in the main, nothing deleted, re-imported or restored (R5)', () => {
        for (const scenarioId of [
            XTREAM_SCENARIO_ID.REFRESH_LARGE,
            XTREAM_SCENARIO_ID.BACKGROUND_UI,
        ]) {
            const inventory = expectedXtreamWorkerRequestInventory(scenarioId);
            const counts = new Map(
                inventory.map(({ count, operation }) => [operation, count])
            );

            assert.equal(counts.get('DB_SYNC_XTREAM_CATALOG'), 3);
            assert.equal(counts.get('DB_UPDATE_PLAYLIST'), 1);
            assert.equal(counts.get('DB_GET_APP_STATE'), 6);
            // The account poster counts the catalogue again afterwards.
            assert.equal(counts.get('DB_COUNT_CONTENT_BY_TYPE'), 1);
            for (const gone of [
                'DB_DELETE_XTREAM_CONTENT',
                'DB_GET_PLAYLIST',
                'DB_SAVE_CATEGORIES',
                'DB_SAVE_CONTENT',
                'DB_RESTORE_XTREAM_USER_DATA',
                'DB_UPSERT_APP_PLAYLIST',
            ]) {
                assert.equal(counts.has(gone), false, gone);
            }
            // The worker marks no phase for the update.
            assert.ok(inventory.every(({ phases }) => phases.length === 0));
        }
    });

    it('attributes the import route hydration and Aurora’s own reads, never to a cancelled import', () => {
        const operations = (scenarioId: (typeof XTREAM_SCENARIO_ID)[keyof typeof XTREAM_SCENARIO_ID]) =>
            new Map(
                expectedXtreamWorkerRequestInventory(scenarioId).map(
                    ({ count, operation }) => [operation, count]
                )
            );
        for (const scenarioId of [
            XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
            XTREAM_SCENARIO_ID.CANCEL_IMPORT,
        ]) {
            const counts = operations(scenarioId);
            assert.equal(counts.get('DB_GET_PLAYLIST'), 1);
            assert.equal(counts.get('DB_GET_ALL_PLAYBACK_POSITIONS'), 1);
        }

        // Aurora's import refreshes its Home rows, favorites, the provider's
        // time zone and its detail answers (real smoke, 30 Nov 2026).
        const imported = operations(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);
        assert.equal(imported.get('DB_GET_GLOBAL_RECENTLY_ADDED'), 3);
        assert.equal(imported.get('DB_SET_PLAYLIST_SERVER_TIMEZONE'), 1);
        assert.equal(imported.get('DB_GET_APP_STATE'), 12);

        const cancelled = operations(XTREAM_SCENARIO_ID.CANCEL_IMPORT);
        for (const auroraRead of [
            'DB_GET_GLOBAL_RECENTLY_ADDED',
            'DB_SET_PLAYLIST_SERVER_TIMEZONE',
            'DB_COUNT_CONTENT_BY_TYPE',
        ]) {
            assert.equal(cancelled.has(auroraRead), false, auroraRead);
        }
    });
});
