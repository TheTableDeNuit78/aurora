/**
 * 5-RELECTURE-TITRES-ECOUTES-F3 (Hugo, 20 Dec 2026: « tres bien reduire tout
 * le temps en ms de chaque truc de l'app »): the titles heard read back away
 * from the main process, on SQLite with the app's own tables and triggers
 * (`testing/backup-heard-apart-scenarios.ts`). The same result as with the
 * rest, in one transaction; few statements, never one per title; the base
 * open between two slices; cut in the middle, the next start takes the rest.
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const RESULT = '@@heard-apart@@';
const STEP_LIMIT_MS = 120_000;

type Out = Record<string, unknown>;

describe('the titles heard, read back apart (5-RELECTURE-TITRES-ECOUTES-F3)', () => {
    let out: Record<string, Out>;

    beforeAll(() => {
        const stdout = execFileSync(
            createRequire(__filename)('electron') as string,
            [
                '--import',
                'tsx',
                resolve(__dirname, 'testing/backup-heard-apart-scenarios.ts'),
            ],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                timeout: STEP_LIMIT_MS,
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        );
        const at = stdout.lastIndexOf(RESULT);
        if (at < 0) throw new Error(`no result: ${stdout}`);
        out = JSON.parse(stdout.slice(at + RESULT.length));
    }, STEP_LIMIT_MS);

    it('gives each title the answer it got with the rest, and leaves the same base', () => {
        const { together, apart } = out['everyAnswer'] as Record<string, Out>;
        expect(apart).toEqual(together);
        expect(apart['outcome']).toEqual({
            error: null,
            read: 21,
            applied: 8,
            kept: 2,
            unchanged: 6,
            waiting: 1,
            ignored: 1,
            failed: 3,
        });
        const rows = apart['rows'] as Out[];
        expect(rows.map((row) => row['title'])).toEqual([
            ...[1, 2, 3, 4, 5, 7, 13, 14, 16].map((id) => `p1:movie:${id}`),
            'p1:series:15',
            'p3:movie:12',
            'p3:movie:18',
        ]);
        expect(rows[2]).toEqual({
            title: 'p1:movie:3',
            f: 1,
            v: 'french',
            n: 'Été à Nîmes — « œuvre »',
            t: 200,
        });
        const shown = apart['shown'] as Record<string, string[]>;
        expect(shown['p1']).toEqual(
            expect.arrayContaining(['movie:3', 'movie:7'])
        );
        expect(shown['p1']).not.toContain('movie:6');
        expect([...shown['p3']].sort()).toEqual(['movie:12', 'movie:18']);
        // Newer here, missing in Firebase, or changed here: sent again. Not
        // 16, nor 12 of the account gone: Firebase's value replaced their
        // older change. Nor 18 of p3: the link wrote it here, Firebase has it.
        expect(apart['marks']).toEqual([
            ...[13, 14, 2, 4, 5].map((id) => `put p1:movie:${id}`),
            'put p3:movie:12',
        ]);
        expect(apart).toMatchObject({ toldHeard: true, dated: true });
    });

    it('titles already here, as each week: the same few statements for 4 or 450, no window told', () => {
        const { few, many } = out['sameTitles'] as Record<string, Out>;
        expect(few).toMatchObject({
            unchanged: 4,
            told: { heard: 0, kinds: [] },
            marks: [],
            dated: true,
        });
        expect(many).toEqual({ ...few, unchanged: 450 });
    });

    it('a new PC prepares the same few statements for 1 title or 450, and waits between two slices', () => {
        const { prepared, waits } = out['preparedOnce'] as Record<
            string,
            number[]
        >;
        expect(prepared[0]).toBeGreaterThan(0);
        expect(prepared[1]).toBe(prepared[0]);
        // 450 titles by 200, a real wait after each slice.
        expect(waits).toEqual([10, 10, 10]);
    });

    it('the base is open between two slices: a title read here meanwhile stays, and is sent; the date comes last', () => {
        const seen = out['changedMeanwhile'];
        expect(seen['pauses']).toEqual(
            // The fourth: after the check's marks.
            [200, 400, 450, 450].map((rows) => ({
                open: true,
                rows,
                dated: false,
            }))
        );
        expect(seen['outcome']).toMatchObject({ applied: 449, kept: 1 });
        expect(seen['title']).toMatchObject({ n: 'Relu ici', t: 900 });
        expect(seen['marks']).toEqual(['put p1:movie:300']);
        expect(seen['dated']).toBe(true);
    });

    it('cut in the middle: no date, nothing to send again; the next start takes the rest', () => {
        const seen = out['cut'];
        expect(seen['first']).toEqual({ error: 'local', errors: ['closed'] });
        expect(seen['between']).toMatchObject({
            rows: 400,
            marks: [],
            dated: false,
        });
        expect(seen['again']).toMatchObject({
            error: null,
            applied: 50,
            unchanged: 400,
        });
        expect(seen['end']).toEqual({
            rows: 450,
            shown: 225,
            marks: [],
            dated: true,
        });
    });
});
