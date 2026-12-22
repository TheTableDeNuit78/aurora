import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';

/**
 * 3R-REPRENDRE-DONNEES-CATALOGUE-F5 (case L421): after « Reprendre tes données
 * du … », Films showed the one film his history named, and nothing loaded the
 * others. Run in Electron against an initialized SQLite database; the
 * scenarios: `testing/titles-of-his-scenarios.ts`.
 */
function run<T>(scenario: string): T {
    const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-titles-of-his-'));
    try {
        return JSON.parse(
            execFileSync(
                createRequire(__filename)('electron'),
                [
                    '--import',
                    'tsx',
                    resolve(__dirname, 'testing/titles-of-his-scenarios.ts'),
                    scenario,
                ],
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
            )
        ) as T;
    } finally {
        rmSync(dataDir, { recursive: true, force: true });
    }
}

interface State {
    readonly categories: number[];
    readonly films: string[];
    readonly history: number[];
    readonly favorites: number[];
    readonly status: string | null;
    readonly hasContent: boolean;
    readonly orphans: unknown[];
}

const WHOLE: State = {
    // The provider's order, the two kept categories in their place.
    categories: [2, 1, 4, 3],
    films: ['101:1', '103:1', '201:2', '301:3', '302:3', '401:4'],
    history: [301],
    favorites: [103],
    status: 'completed',
    hasContent: true,
    orphans: [],
};

describe('The titles of his favorites and his history are no catalog (3R-REPRENDRE-DONNEES-CATALOGUE-F5)', () => {
    it('opened first, the account imports its whole catalog around them', () => {
        const seen = run<{
            before: State;
            after: State;
            sameCategories: boolean;
            sameTitles: boolean;
        }>('route');
        expect(seen.before).toEqual({
            categories: [1, 3],
            films: ['103:1', '301:3'],
            history: [301],
            favorites: [103],
            status: null,
            // Not a saved catalog: Films loads it, instead of showing these.
            hasContent: false,
            orphans: [],
        });
        expect(seen.after).toEqual(WHOLE);
        expect(seen.sameCategories).toBe(true);
        expect(seen.sameTitles).toBe(true);
    }, 35_000);

    it('not opened, the app prepares it whole at startup, and calls nothing new', () => {
        const seen = run<{
            result: XtreamCatalogSyncResult & { addedIds?: number[] };
            after: State;
            again: XtreamCatalogSyncResult;
        }>('prepared');
        expect(seen.result.skipped).toBeUndefined();
        expect(seen.result.applied).toBe(true);
        expect(seen.result.addedIds).toBeUndefined();
        expect(seen.after).toEqual(WHOLE);
        // Then updated by difference, as any imported catalog.
        expect(seen.again.skipped).toBeUndefined();
        expect(seen.again.added + seen.again.removed).toBe(0);
    }, 35_000);

    it('a failed import leaves his history, and the next one writes the rest', () => {
        const seen = run<{ emptied: State; after: State }>('failedImport');
        expect(seen.emptied).toEqual({
            categories: [3],
            films: ['301:3'],
            history: [301],
            // Kept by its identity, found again with the catalog.
            favorites: [],
            status: 'failed',
            hasContent: false,
            orphans: [],
        });
        expect(seen.after).toEqual(WHOLE);
    }, 35_000);

    it('his history in the journal, the old catalog goes whole, and the next one brings it back', () => {
        const seen = run<{ emptied: State; parked: number[]; after: State }>(
            'journaled'
        );
        // Not one title of the former provider left behind.
        expect(seen.emptied).toEqual({
            categories: [],
            films: [],
            history: [],
            favorites: [],
            status: 'failed',
            hasContent: false,
            orphans: [],
        });
        expect(seen.parked).toEqual([301]);
        expect(seen.after).toEqual(WHOLE);
    }, 35_000);

    it('a journal of another type alone does not let his films go', () => {
        const seen = run<{ emptied: State; after: State }>(
            'journaledElsewhere'
        );
        expect(seen.emptied.films).toEqual(['301:3']);
        expect(seen.emptied.history).toEqual([301]);
        expect(seen.after).toEqual(WHOLE);
    }, 35_000);

    it('a catalog imported whole stays as it is, even when every title is his', () => {
        const seen = run<{ saved: number; same: boolean; after: State }>(
            'allHis'
        );
        expect(seen.saved).toBe(2);
        expect(seen.same).toBe(true);
        expect(seen.after).toEqual({
            categories: [3, 1],
            films: ['103:1', '301:3'],
            history: [301],
            favorites: [103],
            status: 'completed',
            hasContent: true,
            orphans: [],
        });
    }, 35_000);
});
