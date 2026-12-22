import { SCHEMA_GENERATION } from './schema-generation';
import { runDatabaseScenario } from './testing/run-database-scenario';

/** 4-24 c: the check of a marked base, on real files (testing/database-check-scenarios.ts). */
const run = (scenario: string) =>
    runDatabaseScenario('database-check-scenarios.ts', scenario);

const DATED = /^base-abimee-2026-12-16_02-18-00$/;

describe('a base damaged while the app ran (4-24 c)', () => {
    it('reads nothing unmarked; a marked sound base stays as it was, its mark gone', () => {
        expect(run('check-sound').seen).toEqual({
            unmarked: 'unmarked',
            state: 'sound',
            // The base at the same byte; SQLite's empty -wal and -shm left by
            // the read-only reader (database-check-scenarios.ts, checkSound).
            changed: ['-wal', '-shm'],
            walBytes: 0,
            markLeft: false,
            setAsideFolders: 0,
        });
    }, 35_000);

    it('rebuilds around a damaged page of the catalogue: only that page is lost', () => {
        const { seen, logged } = run('rebuild-catalogue-page');
        expect(seen).toEqual({
            ownPartial: [],
            cataloguePartial: ['content'],
            folder: expect.stringMatching(DATED),
            keptIsTheDamagedFile: true,
            recentlyViewed: 1000,
            contentLostIsThePage: true,
            firstAfterThePage: 1,
            searchBeforeAndAfter: [true, true],
            ftsWhole: true,
            sequence: 3000,
            outboxSame: true,
            generation: SCHEMA_GENERATION,
            integrity: 'ok',
            leftOver: false,
            markLeft: false,
        });
        expect(logged).toEqual([
            '[DB] The base will be checked at the next start:',
            '[DB] The base is damaged:',
            '[DB] Rebuild: content, 1 damaged stretch(es) skipped',
        ]);
    }, 35_000);

    it('tells a damaged page of his own, the rest of the table back', () => {
        expect(run('rebuild-own-page').seen).toEqual({
            ownPartial: ['recently_viewed'],
            cataloguePartial: [],
            lostIsThePage: true,
            content: 2999,
        });
    }, 35_000);

    it('takes back a row that lived only in the damaged base’s -wal', () => {
        expect(run('rebuild-wal').seen).toEqual({
            state: 'rebuilt',
            rowOnlyInTheWal: ['p2'],
        });
    }, 35_000);

    it('clears a rebuild an earlier start left half done, then rebuilds', () => {
        expect(run('rebuild-left-over').seen).toEqual({
            state: 'rebuilt',
            leftOver: false,
            playlists: 1,
        });
    }, 35_000);

    it('moves nothing when the damaged base cannot be set aside', () => {
        expect(run('rebuild-not-kept').seen).toEqual({
            state: 'not-rebuilt',
            sameBytes: true,
            leftOver: false,
            markLeft: true,
            setAsideFolders: 0,
        });
    }, 35_000);

    it.each(['row', 'index', 'counter'])(
        'stops a rebuild a failed write cuts short (%s): nothing moves, the mark stays',
        (at) => {
            expect(run(`rebuild-cut-${at}`).seen).toEqual({
                state: 'not-rebuilt',
                error: 'disk I/O error',
                sameBytes: true,
                leftOver: false,
                markLeft: true,
                setAsideFolders: 0,
            });
        },
        35_000
    );

    it('leaves a base whose schema is unreadable to the open (4-24 a)', () => {
        expect(run('schema-unreadable').seen).toEqual({
            state: 'not-rebuilt',
            sameBytes: true,
            leftOver: false,
            markLeft: true,
        });
    }, 35_000);
});
