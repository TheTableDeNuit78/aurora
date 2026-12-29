import { SCHEMA_FINGERPRINTS, SCHEMA_GENERATION } from './schema-generation';
import { runDatabaseScenario } from './testing/run-database-scenario';

/**
 * 4-24: the real open, on real files, in Electron as plain node (its
 * better-sqlite3 build) — testing/database-open-guard-scenarios.ts.
 */
const run = (scenario: string) =>
    runDatabaseScenario('database-open-guard-scenarios.ts', scenario);

const DATED = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/;

describe('opening a base that cannot be used (4-24)', () => {
    it('sets an unreadable base aside, whole, and starts on a fresh one', () => {
        const { seen, logged } = run('unreadable');
        expect(seen).toEqual({
            rejected: null,
            reason: 'unreadable',
            folder: expect.stringMatching(/^base-illisible-/),
            keptIsTheOldFile: true,
            freshHasPlaylists: true,
            secondOpen: { rejected: null, setAside: null },
            setAsideFolders: 1,
        });
        expect(
            (seen as { folder: string }).folder.slice('base-illisible-'.length)
        ).toMatch(DATED);
        expect(logged).toEqual(['[DB] The database is unreadable; set aside:']);
    }, 35_000);

    it('keeps a row that lives only in the journal: it moves with the base', () => {
        expect(run('wal-row').seen).toEqual({
            rowInTheBaseAlone: [],
            leftBeside: [],
            inTheFolder: [
                'iptvnator.db',
                'iptvnator.db-shm',
                'iptvnator.db-wal',
            ],
            rowInTheSetAsideBase: ['only-in-the-wal'],
        });
    }, 35_000);

    it('sets aside a base whose schema will not set up, its rows kept', () => {
        const { seen, logged } = run('migration-failed');
        expect(seen).toEqual({
            rejected: null,
            reason: 'migration-failed',
            folder: expect.stringMatching(/^base-migration-ratee-/),
            rowInTheSetAsideBase: ['kept-row'],
            journalsLeftInTheFolder: [],
            freshContentHasXtreamId: true,
            setAsideFolders: 1,
        });
        expect(logged).toEqual(['[DB] The schema setup failed; set aside:']);
    }, 35_000);

    it('never sets a healthy base aside', () => {
        expect(run('healthy')).toEqual({
            seen: {
                first: { rejected: null, setAside: null },
                second: { rejected: null, setAside: null },
                playlists: ['saved'],
                setAsideFolders: 0,
            },
            logged: [],
        });
    }, 35_000);
});

/** The generation of the base a newer Aurora left (newerBase). */
const NEWER = SCHEMA_GENERATION + 1;

const REFUSED = new RegExp(
    `is of generation ${NEWER}; this app knows ${SCHEMA_GENERATION} at most\\. ` +
        'Nothing was written to it\\.$'
);

describe('a base of a newer Aurora (4-24 b)', () => {
    it('is refused, not a byte of it or its -wal changes, its last row still reads', () => {
        const { seen, logged } = run('too-recent');
        expect(seen).toEqual({
            rejected: expect.stringMatching(REFUSED),
            walHasFrames: true,
            changed: [],
            rowStillThere: ['only-in-the-wal'],
            setAsideFolders: 0,
        });
        expect(logged).toEqual([]);
    }, 35_000);

    it('without its -shm: the base and its -wal stay as they were', () => {
        expect(run('too-recent-no-shm').seen).toEqual({
            rejected: expect.stringMatching(REFUSED),
            changed: [],
            rowStillThere: ['only-in-the-wal'],
            setAsideFolders: 0,
        });
    }, 35_000);

    it('opened again to start fresh: set aside whole, its last row kept, a fresh base marked', () => {
        const { seen, logged } = run('too-recent-replaced');
        expect(seen).toEqual({
            refused: true,
            reason: 'too-recent',
            folder: expect.stringMatching(/^base-plus-recente-/),
            rowInTheKeptBase: ['only-in-the-wal'],
            keptGeneration: NEWER,
            freshGeneration: SCHEMA_GENERATION,
            freshHasPlaylists: true,
            setAsideFolders: 1,
        });
        expect(
            (seen as { folder: string }).folder.slice(
                'base-plus-recente-'.length
            )
        ).toMatch(DATED);
        expect(logged).toEqual([
            '[DB] The database is of a newer generation; set aside:',
        ]);
    }, 35_000);

    it('the app asks once, every call waits on it, nothing written meanwhile', () => {
        expect(run('asked-fresh').seen).toEqual({
            whileAsked: { asked: [NEWER], settled: [], changed: [] },
            asked: [NEWER],
            sameBase: true,
            reason: 'too-recent',
            rowInTheKeptBase: ['only-in-the-wal'],
            freshGeneration: SCHEMA_GENERATION,
            setAsideFolders: 1,
        });
    }, 35_000);

    it('Quit chosen: refused, the base as it was', () => {
        expect(run('asked-quit').seen).toEqual({
            asked: 1,
            rejected: expect.stringMatching(REFUSED),
            changed: [],
            rowStillThere: ['only-in-the-wal'],
            setAsideFolders: 0,
        });
    }, 35_000);

    it('marks a fresh base, and a base from before 4-24 when it opens', () => {
        expect(run('marked')).toEqual({
            seen: {
                fresh: { rejected: null, setAside: null },
                freshGeneration: SCHEMA_GENERATION,
                reopened: { rejected: null, setAside: null },
                generationAfter: SCHEMA_GENERATION,
                setAsideFolders: 0,
            },
            logged: [],
        });
    }, 35_000);
});

describe('a base whose schema is whole (5-LANCEMENT-SCHEMA-REJOUE-F4)', () => {
    it('is left alone by the next start, and set up again when anything moved', () => {
        const left = false;
        const again = true;
        expect(run('whole')).toEqual({
            seen: {
                fresh: again,
                second: left,
                withRows: left,
                rowsTidied: {
                    taken: [],
                    moved: ['back:7'],
                    shown: ['aurora:heard-french:back'],
                },
                withoutTrigger: again,
                triggerBack: ['heard_french_keep'],
                afterTrigger: left,
                otherMark: again,
                failed: again,
                stillFailing: again,
                mended: again,
                afterMended: left,
                setAsideFolders: 0,
            },
            logged: [],
        });
    }, 35_000);
});

describe('the schema generation guard (4-24 b)', () => {
    it('the schema a fresh base gets is the one of SCHEMA_GENERATION', () => {
        const { fingerprint } = run('fingerprint').seen as {
            fingerprint: string;
        };
        if (fingerprint !== SCHEMA_FINGERPRINTS[SCHEMA_GENERATION]) {
            throw new Error(
                'The schema a fresh base gets has changed. Raise ' +
                    `SCHEMA_GENERATION to ${SCHEMA_GENERATION + 1} ` +
                    '(schema-generation.ts), then add its line to ' +
                    `SCHEMA_FINGERPRINTS: ${SCHEMA_GENERATION + 1}: '${fingerprint}'. ` +
                    'An older Aurora will then refuse a base this one wrote, ' +
                    'instead of mixing two schemas in it.'
            );
        }
    }, 35_000);

    it('one more column changes the fingerprint (the guard sees it)', () => {
        const { fingerprint } = run('fingerprint-one-column-more').seen as {
            fingerprint: string;
        };
        expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
        expect(Object.values(SCHEMA_FINGERPRINTS)).not.toContain(fingerprint);
    }, 35_000);

    it('one line per generation, 1 to SCHEMA_GENERATION, each schema its own', () => {
        const generations = Object.keys(SCHEMA_FINGERPRINTS).map(Number);
        expect(generations).toEqual(
            Array.from({ length: SCHEMA_GENERATION }, (_, i) => i + 1)
        );
        const fingerprints = Object.values(SCHEMA_FINGERPRINTS);
        expect(new Set(fingerprints).size).toBe(fingerprints.length);
    });
});
