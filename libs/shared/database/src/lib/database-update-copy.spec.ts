import { SCHEMA_GENERATION } from './schema-generation';
import { runDatabaseScenario } from './testing/run-database-scenario';

/** 4-24 d: the copy before an update, on real files (testing/database-update-copy-scenarios.ts). */
const run = (scenario: string) =>
    runDatabaseScenario('database-update-copy-scenarios.ts', scenario);

describe('the copy before an update (4-24 d)', () => {
    it('copies his tables and the catalogue rows they name, never the rest', () => {
        expect(run('update-copy').seen).toEqual({
            catalogueInCopy: ['categories', 'content'],
            contentInCopy: [1],
            categoriesInCopy: [1],
            recentInCopy: [1],
            playlistsInCopy: ['p1'],
            outboxInCopy: true,
            copyGeneration: 0,
            baseGeneration: SCHEMA_GENERATION,
            partial: [],
            afterSecondOpen: 1,
            listed: [0],
        });
    }, 35_000);

    it('keeps the two newest copies, and clears one an earlier start cut off', () => {
        expect(run('update-copy-kept').seen).toEqual({
            kept: 2,
            oldestKept: 'avant-mise-a-jour-2026-01-03_10-00-00.db',
            partial: [],
        });
    }, 35_000);

    it('makes no copy of a base with nothing of his: the two kept stay', () => {
        expect(run('update-copy-empty').seen).toEqual({
            hisRows: [],
            copies: [
                'avant-mise-a-jour-2026-01-01_10-00-00.db',
                'avant-mise-a-jour-2026-01-02_10-00-00.db',
            ],
            baseGeneration: SCHEMA_GENERATION,
        });
    }, 35_000);

    it('never stops the update when the copy will not write', () => {
        const { seen, logged } = run('update-copy-fails');
        expect(seen).toEqual({ made: null, copies: [] });
        expect(logged).toEqual(['[DB] No copy before the update; it goes on:']);
    }, 35_000);

    it('puts his rows back into a fresh base; no mark dated today', () => {
        expect(run('restore').seen).toEqual({
            wholeMark: [0],
            playlists: ['p1'],
            recent: [1],
            content: [1],
            // The catalogue did not come back: no mark says it did.
            importMarksInTheCopy: 2,
            importMarks: [],
            hisMark: ['42'],
            outboxAsInTheCopy: true,
            pendingMarks: true,
        });
    }, 35_000);

    it('a base of a newer Aurora: its copy offered, « Reprendre » takes it back into a fresh base', () => {
        expect(run('asked-restore').seen).toEqual({
            offered: [true],
            reason: 'too-recent',
            restoredFromTheCopy: true,
            foreignKeys: 1,
            playlists: ['p1'],
            recent: [1],
            baseGeneration: SCHEMA_GENERATION,
            newerKept: ['only-in-the-wal'],
        });
    }, 35_000);

    it('a copy that cannot be read: a fresh base, its keys on, never said to be his data', () => {
        const { seen, logged } = run('asked-restore-unreadable');
        expect(seen).toEqual({
            offered: [true],
            reason: 'too-recent',
            restoredFromTheCopy: null,
            foreignKeys: 1,
            playlists: [],
            recent: [],
            baseGeneration: SCHEMA_GENERATION,
            newerKept: ['only-in-the-wal'],
        });
        expect(logged).toContain(
            '[DB] The copy could not be taken back; a fresh base:'
        );
    }, 35_000);

    it('never offers a copy of a generation this version does not know', () => {
        expect(run('newer-copy-not-offered').seen).toEqual({
            offered: [null],
            rejected: true,
        });
    }, 35_000);

    it('classifies every table of a fresh base: his, or the catalogue', () => {
        // A new table: put it in OWN_TABLES (copied before each update) or
        // CATALOGUE_TABLES (re-downloads) — database-update-copy.ts.
        expect(run('classified').seen).toEqual({
            unclassified: [],
            inBoth: [],
            listedButAbsent: [],
        });
    }, 35_000);
});
