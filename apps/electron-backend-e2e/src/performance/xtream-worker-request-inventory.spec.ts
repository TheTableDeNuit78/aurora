import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    expectedXtreamWorkerRequestInventory,
    XTREAM_SCENARIO_ID,
} from './xtream-benchmark-contract';

describe('Xtream database-worker request inventory', () => {
    it('defines the exact operation, outcome, and phase multiset for every scenario', () => {
        // Aurora's import, R5's update in place and the single delete, from
        // the real smokes of 30 Nov 2026 (s24, s27, s30).
        const expectedTotals = new Map([
            [XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE, 45],
            [XTREAM_SCENARIO_ID.REFRESH_LARGE, 14],
            [XTREAM_SCENARIO_ID.DELETE_LARGE, 1],
            [XTREAM_SCENARIO_ID.CANCEL_IMPORT, 35],
            [XTREAM_SCENARIO_ID.BACKGROUND_UI, 31],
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

            // Written in a worker of its own: this one gets the marks only.
            assert.equal(counts.get('DB_BEGIN_CATALOG_SYNC_APART'), 3);
            assert.equal(counts.get('DB_END_CATALOG_SYNC_APART'), 3);
            assert.equal(counts.has('DB_SYNC_XTREAM_CATALOG'), false);
            assert.equal(counts.get('DB_UPDATE_PLAYLIST'), 1);
            assert.equal(counts.get('DB_GET_APP_STATE'), 6);
            // The account poster counts the catalogue again afterwards —
            // unless Aurora's gestures took the window off the accounts page.
            assert.equal(
                counts.get('DB_COUNT_CONTENT_BY_TYPE'),
                scenarioId === XTREAM_SCENARIO_ID.REFRESH_LARGE ? 1 : undefined
            );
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
            // The worker marks no phase for the update; under the background
            // update, Aurora's search marks its query and rank, once
            // (R5-e2e-banc-fond, real smoke s48).
            const search = scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI;
            assert.deepEqual(
                inventory
                    .filter(({ phases }) => phases.length > 0)
                    .map(({ count, operation, phases }) => ({
                        count,
                        operation,
                        phases: [...phases],
                    })),
                search
                    ? [
                          {
                              count: 1,
                              operation: 'DB_SEARCH_CONTENT',
                              phases: [
                                  'sqlite.search.query',
                                  'normalize.search-rank',
                              ],
                          },
                      ]
                    : []
            );
        }
    });

    it('attributes Aurora’s reads to a cancelled import only as far as the import got', () => {
        const operations = (
            scenarioId: (typeof XTREAM_SCENARIO_ID)[keyof typeof XTREAM_SCENARIO_ID]
        ) =>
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

        // A cancelled import (real smoke s32 of 30 Nov 2026) has the reads
        // Aurora starts with any import, never those of a completed one.
        const cancelled = operations(XTREAM_SCENARIO_ID.CANCEL_IMPORT);
        assert.equal(cancelled.get('DB_GET_APP_STATE'), 10);
        assert.equal(cancelled.get('DB_GET_GLOBAL_RECENTLY_ADDED'), 2);
        for (const startRead of [
            'DB_SET_PLAYLIST_SERVER_TIMEZONE',
            'DB_COUNT_CONTENT_BY_TYPE',
            'DB_GET_XTREAM_DETAIL_ANSWERS',
        ]) {
            assert.equal(cancelled.get(startRead), 1, startRead);
        }
        for (const completedRead of [
            'DB_GET_ALL_CATEGORIES',
            'DB_GET_FAVORITES',
            'DB_TITLES_TOLD_APART_BY_COUNTRY',
        ]) {
            assert.equal(imported.get(completedRead), 1, completedRead);
            assert.equal(cancelled.has(completedRead), false, completedRead);
        }
    });
});
