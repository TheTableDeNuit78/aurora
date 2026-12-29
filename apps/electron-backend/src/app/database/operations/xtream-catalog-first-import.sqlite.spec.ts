import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';

/**
 * 3B-COMPTE-NEUF-PREPARE: the first import of a catalog by the update in
 * place, run in Electron against an initialized SQLite database. The
 * scenarios, which print what they saw: `testing/xtream-catalog-first-import-scenarios.ts`.
 */
function run<T>(scenario: string): T {
    const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-first-import-'));
    try {
        return JSON.parse(
            execFileSync(
                createRequire(__filename)('electron'),
                [
                    '--import',
                    'tsx',
                    resolve(
                        __dirname,
                        'testing/xtream-catalog-first-import-scenarios.ts'
                    ),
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

interface Written {
    readonly rows: number;
    readonly categories: number;
    readonly status: string | null;
}

describe('The first import of a never imported Xtream catalog (3B-COMPTE-NEUF-PREPARE)', () => {
    it('writes all its categories and rows, with the columns of an import, then `completed`', () => {
        const { result, colonnesSync, colonnesImport, status, written, again } =
            run<{
                result: XtreamCatalogSyncResult;
                colonnesSync: string[][];
                colonnesImport: string[][];
                status: string | null;
                written: Written;
                again: XtreamCatalogSyncResult;
            }>('first');
        expect(result.skipped).toBeUndefined();
        expect(result.applied).toBe(true);
        expect(result.added).toBe(3);
        expect(result.categoriesAdded).toBe(2);
        expect(colonnesSync).toHaveLength(3);
        expect(colonnesSync).toEqual(colonnesImport);
        // getAppState(db, 'xtream-import-status:p1:movie'), read in the scenario.
        expect(status).toBe('completed');
        expect(written).toEqual({
            rows: 3,
            categories: 2,
            status: 'completed',
        });
        // Then updated by difference, as any imported catalog.
        expect(again.skipped).toBeUndefined();
        expect(again.added + again.updated + again.removed).toBe(0);
    }, 35_000);

    it('keeps refusing a catalog whose import failed, runs or was stopped', () => {
        const seen = run<
            Array<
                Written & {
                    value: string;
                    skipped?: string;
                    direct: unknown;
                }
            >
        >('refused');
        expect(seen.map((entry) => entry.value)).toEqual([
            'failed',
            'importing',
            'cancelled',
        ]);
        for (const entry of seen) {
            expect(entry.skipped).toBe('not-imported');
            expect(entry.direct).toBeNull();
            expect(entry.rows).toBe(0);
            expect(entry.categories).toBe(0);
            expect(entry.status).toBe(entry.value);
        }
    }, 35_000);

    it('never marks done a list not read, nor a write that failed: nothing stays, and the next pass imports it', () => {
        const seen = run<{
            unreadable: XtreamCatalogSyncResult;
            afterUnreadable: Written;
            error: string;
            afterFailure: Written;
            retried: XtreamCatalogSyncResult;
            afterRetry: Written;
        }>('rolledBack');
        expect(seen.unreadable.skipped).toBe('invalid');
        expect(seen.afterUnreadable.status).not.toBe('completed');
        expect(seen.afterUnreadable).toEqual({
            rows: 0,
            categories: 0,
            status: null,
        });
        expect(seen.error).toContain('first import refused');
        // The transaction undone: no row, no category, no status.
        expect(seen.afterFailure.status).not.toBe('completed');
        expect(seen.afterFailure).toEqual({
            rows: 0,
            categories: 0,
            status: null,
        });
        expect(seen.retried.added).toBe(3);
        expect(seen.afterRetry).toEqual({
            rows: 3,
            categories: 2,
            status: 'completed',
        });
    }, 35_000);

    it("never doubles the route's import of the same catalog", () => {
        const seen = run<{
            afterCategories: XtreamCatalogSyncResult;
            routeRows: { count: number };
            both: Written;
            whileImporting: unknown;
            p2: Written;
            withRows: unknown;
            p3: Written;
            idle: XtreamCatalogSyncResult;
            p4: Written;
        }>('race');
        expect(seen.afterCategories.added).toBe(3);
        expect(seen.afterCategories.categoriesAdded).toBe(0);
        expect(seen.routeRows.count).toBe(3);
        expect(seen.both).toEqual({
            rows: 3,
            categories: 2,
            status: 'completed',
        });
        expect(seen.whileImporting).toBeNull();
        expect(seen.p2).toEqual({
            rows: 0,
            categories: 0,
            status: 'importing',
        });
        expect(seen.withRows).toBeNull();
        expect(seen.p3).toEqual({ rows: 1, categories: 2, status: 'idle' });
        expect(seen.idle.added).toBe(3);
        expect(seen.p4.status).toBe('completed');
    }, 35_000);

    it('fills a catalog completed empty once the provider lists titles: « à jour » is never said over an empty page (Hugo #3070)', () => {
        const seen = run<{
            stillEmpty: XtreamCatalogSyncResult;
            nowhere: XtreamCatalogSyncResult;
            before: Written;
            filled: XtreamCatalogSyncResult;
            after: Written;
        }>('completedEmpty');
        // Empty on both sides: up to date.
        expect(seen.stillEmpty.applied).toBe(true);
        expect(seen.stillEmpty.skipped).toBeUndefined();
        expect(seen.nowhere.skipped).toBe('empty');
        expect(seen.before).toEqual({
            rows: 0,
            categories: 0,
            status: 'completed',
        });
        expect(seen.filled.skipped).toBeUndefined();
        expect(seen.filled.added).toBe(3);
        expect(seen.filled.categoriesAdded).toBe(2);
        expect(seen.after).toEqual({
            rows: 3,
            categories: 2,
            status: 'completed',
        });
    }, 35_000);
});
