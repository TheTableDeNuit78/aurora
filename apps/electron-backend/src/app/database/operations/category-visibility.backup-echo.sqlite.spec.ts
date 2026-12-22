import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * 3R-FIREBASE-PC-NEUF-VERIF, correction (a): an import that puts a
 * category's hidden choice back (`insertCategoriesWithChoices`) queues no
 * echo of it for the backup, keeps a click not sent yet exactly as it was,
 * and lets a later click go. On the real base and its triggers, in
 * Electron's Node: `testing/category-visibility-backup-echo-scenarios.ts`.
 */
const RESULT = '@@category-echo@@';
const SCENARIO_LIMIT_MS = 60_000;
const ESSAY_LIMIT_MS = 70_000;
/** 3R-FIREBASE-CLIC-CACHE-RETIRE: wider, the machine is loaded (the sender runs too). */
const SEND_SCENARIO_LIMIT_MS = 110_000;
const SEND_ESSAY_LIMIT_MS = 120_000;
const MOVIES_8 = 'echo-account/movies/8';
const LIVE_8 = 'echo-account/live/8';

interface Mark {
    key: string;
    op: string;
    at: number;
    seq: number;
}

/** `readBackupItem` for live 8, in the scenario's process; its error kept. */
interface Read8 {
    value: { type: string; xtream_id: number; hidden: number } | null;
    thrown: string | null;
}

/** The real `sendBackupMarks`, Firebase faked in memory. */
interface Sending {
    sent: number;
    skipped: number;
    error: string | null;
    /** The place of live 8 in the patch (`backupPath`), or `null`. */
    place8: { v?: unknown; deleted?: true; at: number; by: string } | null;
    /** Each category place patched, `<type>/<id>`. */
    categories: string[];
}

function run<T>(scenario: string, limitMs = SCENARIO_LIMIT_MS): T {
    const dataDir = mkdtempSync(join(tmpdir(), 'aurora-category-echo-'));
    try {
        const out = execFileSync(
            createRequire(__filename)('electron'),
            [
                '--import',
                'tsx',
                resolve(
                    __dirname,
                    'testing/category-visibility-backup-echo-scenarios.ts'
                ),
                scenario,
            ],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                timeout: limitMs,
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
        );
        return JSON.parse(
            out.slice(out.lastIndexOf(RESULT) + RESULT.length)
        ) as T;
    } finally {
        rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
    }
}

describe('An import puts a hidden choice back without echoing it to the backup (category-visibility.ts)', () => {
    it(
        '2. a click not sent yet, then the update that brings its category back: the click’s mark kept as it was',
        () => {
            const seen = run<{
                click: Mark[];
                goneRemoved: number;
                whileGone: Mark[];
                after: Mark[];
                hidden: boolean | null;
            }>('click-kept');
            expect(seen.click).toEqual([
                expect.objectContaining({ key: MOVIES_8, op: 'put' }),
            ]);
            const [click] = seen.click;
            const t = click.at;
            // The category gone for a day, its mark still queued.
            expect(seen.goneRemoved).toBe(1);
            expect(seen.whileGone).toEqual([click]);
            // Back, hidden by the choice; the click's mark as it was.
            expect(seen.hidden).toBe(true);
            const mark8 = seen.after.find((mark) => mark.key === MOVIES_8);
            expect(mark8?.at).toBe(t);
            expect(mark8?.op).toBe(click.op);
            expect(seen.after).toEqual([click]);
        },
        ESSAY_LIMIT_MS
    );

    describe('the click already sent', () => {
        let seen: {
            click: Mark[];
            afterImport: Mark[];
            afterSecond: Mark[];
            hidden: boolean | null;
            afterShow: Mark[];
            shownAfter: boolean | null;
        };
        beforeAll(() => {
            seen = run('no-echo');
        }, ESSAY_LIMIT_MS);

        it('3. the update that puts the choice back queues no category mark, twice in a row', () => {
            expect(seen.click).toHaveLength(1);
            expect(seen.hidden).toBe(true);
            expect(seen.afterImport).toHaveLength(0);
            expect(seen.afterSecond).toHaveLength(0);
        });

        it('4. a click « montrer » after the import: its mark goes', () => {
            expect(seen.shownAfter).toBe(false);
            expect(seen.afterShow).toHaveLength(1);
            expect(seen.afterShow[0]).toMatchObject({
                key: MOVIES_8,
                op: 'put',
            });
            expect(seen.afterShow[0].at).toBeGreaterThan(seen.click[0].at);
        });
    });

    it(
        '3 bis. `saveCategories`: the choice put back queues nothing; a row the window hides itself keeps its mark',
        () => {
            const seen = run<{ marks: Mark[]; hidden: boolean[] }>(
                'save-categories'
            );
            expect(seen.hidden).toEqual([false, true, true]);
            expect(seen.marks.map((mark) => [mark.key, mark.op])).toEqual([
                ['echo-account/live/3', 'put'],
            ]);
        },
        ESSAY_LIMIT_MS
    );
});

/**
 * 3R-FIREBASE-CLIC-CACHE-RETIRE: a click « cacher » or « montrer » not sent
 * yet, then the provider retires its category (the daily update): the mark
 * reads the click from the account's explicit choice
 * (`backup-kind-category.ts`, `read`), so it always reaches the other PC.
 */
describe('A click not sent yet reaches Firebase even when the provider retires its category (backup-kind-category.ts)', () => {
    describe('« cacher » 8 not sent, then 8 retired', () => {
        let seen: {
            click8: Mark[];
            goneRemoved: number;
            read: Read8;
            first: Sending;
            second: Sending;
            after: Mark[];
            hidden: boolean | null;
        };
        beforeAll(() => {
            seen = run('retired-hidden', SEND_SCENARIO_LIMIT_MS);
        }, SEND_ESSAY_LIMIT_MS);

        it('1. the item of the retired category is the click, read from the choice', () => {
            expect(seen.click8).toEqual([
                expect.objectContaining({ key: LIVE_8, op: 'put' }),
            ]);
            expect(seen.goneRemoved).toBe(1);
            expect(seen.read.thrown).toBeNull();
            const value = seen.read.value;
            expect(value).toEqual({ type: 'live', xtream_id: 8, hidden: 1 });
        });

        it('3. the real sender sends it once; 8 back echoes nothing', () => {
            const result = seen.first;
            expect(result.error).toBeNull();
            expect(result.skipped).toBe(0);
            expect(result.sent).toBeGreaterThanOrEqual(1);
            expect(result.categories).toEqual(['live/8']);
            const placeOf8 = result.place8;
            expect(placeOf8?.v).toEqual({
                type: 'live',
                xtream_id: 8,
                hidden: 1,
            });
            const second = seen.second;
            expect(second.error).toBeNull();
            expect(second.sent).toBe(0);
            // 8 back, hidden by the choice: no category mark in the queue.
            expect(seen.hidden).toBe(true);
            expect(seen.after).toHaveLength(0);
        });
    });

    it(
        '2. 8 hidden and sent, « montrer » 8 not sent, then 8 retired: the item says shown',
        () => {
            const seen = run<{
                hideSent: Sending;
                showQueued: Mark[];
                goneRemoved: number;
                read: Read8;
            }>('retired-shown', SEND_SCENARIO_LIMIT_MS);
            expect(seen.hideSent.categories).toEqual(['live/8']);
            expect(seen.hideSent.place8?.v).toEqual({
                type: 'live',
                xtream_id: 8,
                hidden: 1,
            });
            expect(seen.showQueued).toEqual([
                expect.objectContaining({ key: LIVE_8, op: 'put' }),
            ]);
            expect(seen.goneRemoved).toBe(1);
            const value = seen.read.value;
            expect(value).toEqual({ type: 'live', xtream_id: 8, hidden: 0 });
        },
        SEND_ESSAY_LIMIT_MS
    );

    it(
        '4. the choice of another category does not count: none for live 8',
        () => {
            const seen = run<{
                only9: Read8;
                movies8: Read8;
                live8: boolean | null;
            }>('other-choice', SEND_SCENARIO_LIMIT_MS);
            expect(seen.live8).toBeNull();
            expect(seen.only9.value).toBeNull();
            // Same provider id, another type: not this category either.
            expect(seen.movies8.value).toBeNull();
        },
        SEND_ESSAY_LIMIT_MS
    );

    it(
        '4b. a choice left behind by an account that is gone: nothing',
        () => {
            const seen = run<{ read: Read8; withAccount: Read8 }>(
                'no-account',
                SEND_SCENARIO_LIMIT_MS
            );
            expect(seen.read.thrown).toBeNull();
            const value = seen.read.value;
            expect(value).toBeNull();
            // The same choice once the account exists: it reads, so only
            // the missing account made it `null`.
            expect(seen.withAccount.value).toEqual({
                type: 'live',
                xtream_id: 8,
                hidden: 1,
            });
        },
        SEND_ESSAY_LIMIT_MS
    );

    it(
        '5. the account deleted after « cacher » 8 not sent: nothing sent for its categories',
        () => {
            const seen = run<{
                click8: Mark[];
                read: Read8;
                sending: Sending;
                after: Mark[];
            }>('account-deleted', SEND_SCENARIO_LIMIT_MS);
            expect(seen.click8).toEqual([
                expect.objectContaining({ key: LIVE_8, op: 'put' }),
            ]);
            const value = seen.read.value;
            expect(value).toBeNull();
            expect(seen.sending.error).toBeNull();
            const sentCategories = seen.sending.categories.length;
            expect(sentCategories).toBe(0);
            expect(seen.after).toHaveLength(0);
        },
        SEND_ESSAY_LIMIT_MS
    );

    it(
        '6. an unreadable choice: `null` without an error, and the other marks still go',
        () => {
            const seen = run<{ read: Read8; sending: Sending; after: Mark[] }>(
                'unreadable-choice',
                SEND_SCENARIO_LIMIT_MS
            );
            // `readBackupItem` runs in the scenario's process: what it threw,
            // or `null` — the proof `not.toThrow()` would give here.
            expect(seen.read.thrown).toBeNull();
            const value = seen.read.value;
            expect(value).toBeNull();
            expect(seen.sending.error).toBeNull();
            expect(seen.sending.categories).toEqual(['live/7']);
            expect(seen.sending.skipped).toBe(1);
            expect(seen.after).toHaveLength(0);
        },
        SEND_ESSAY_LIMIT_MS
    );

    it(
        '7. the row there: read from the row, whatever the choice says',
        () => {
            const seen = run<{
                row: boolean | null;
                read: Read8;
                retired: Read8;
            }>('row-wins', SEND_SCENARIO_LIMIT_MS);
            expect(seen.row).toBe(true);
            const value = seen.read.value;
            expect(value?.hidden).toBe(1);
            expect(value).toEqual({ type: 'live', xtream_id: 8, hidden: 1 });
            // The row retired then: the choice reads « montrer » — it did
            // say the contrary of the row.
            expect(seen.retired.value).toEqual({
                type: 'live',
                xtream_id: 8,
                hidden: 0,
            });
        },
        SEND_ESSAY_LIMIT_MS
    );
});
