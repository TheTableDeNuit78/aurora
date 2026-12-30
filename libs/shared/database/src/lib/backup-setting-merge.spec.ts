import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE-VIDER-ACCUEIL-F5 (Hugo, 8 Dec 2026: « sur accueil j'aivide sur
 * l'un mais sur l'autre j'ai encore un film l'epreuve du feu faudrait faire
 * gaffe si ca prend bientout les films , serie direct ect dans accueil quand
 * je vide »): the titles taken off the Home page, read back on a PC with a
 * list of its own, merge into it — never kept aside (T3) as before — and a
 * PC holding a mark the other lacks sends its list again; two PCs end with
 * the same marks. Run on SQLite with the app's own tables, as
 * `backup-kind-setting.spec.ts`.
 */
function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        const items = await import(${url('backup-items.ts')});
        const restore = await import(${url('backup-restore-items.ts')});
        const lists = await import(${url('backup-lists.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            outbox.ensureBackupOutbox(sqlite);
            return sqlite;
        };
        const KEY = 'aurora:settings:lists.homeHidden';
        const mark = (account, title, second) => JSON.stringify(['shared', account, title, second]);
        // The row as the page hands it: the JSON of the page's text.
        const putList = (sqlite, list) => sqlite.prepare("INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, JSON.stringify(JSON.stringify(list)));
        const listOf = (sqlite) => { const row = sqlite.prepare('SELECT value FROM app_state WHERE key = ?').get(KEY); return row ? JSON.parse(JSON.parse(row.value)) : null; };
        const marksOf = (sqlite) => outbox.readBackupMarks(sqlite, 100000).filter((m) => m.kind === 'setting').map((m) => m.key);
        const item = (list, at = Date.now()) => ({ kind: 'setting', key: 'lists.homeHidden', at, value: { json: JSON.stringify(JSON.stringify(list)) } });
        const counts = (r) => ({ applied: r.applied, kept: r.kept, unchanged: r.unchanged, failed: r.failed });
        // What this PC would send: its row read as the sender reads it.
        const sent = (sqlite, at = Date.now()) => ({ kind: 'setting', key: 'lists.homeHidden', at, value: items.readBackupItem(sqlite, { kind: 'setting', key: 'lists.homeHidden' }) });
        const out = {};
        ${body}
        process.stdout.write(JSON.stringify(out));
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron') as string,
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
}

const BODY = `
    const A = 'acc-1';
    // 1. Hugo's case: this PC took « L'Épreuve du feu » off; the other PC
    // « Vider » its Home (newer marks, one of a series, one of a live).
    const pc = open();
    putList(pc, ['mine', mark(A, 'movie:1402873', 100)]);
    pc.exec('DELETE FROM backup_outbox');
    const kinds = [];
    out.merged = counts(restore.applyBackupItems(pc, [item(['theirs', mark(A, 'movie:1402873', 200), mark(A, 'series:18577', 150), mark(A, 'live:845452', 90)])], (k) => kinds.push([...k])));
    out.mergedList = listOf(pc);
    out.mergedMarks = marksOf(pc);
    out.mergedKinds = kinds;

    // 2. Nothing newer there, and nothing this PC lacks: no write, no mark.
    const same = open();
    putList(same, [mark(A, 'movie:1', 100)]);
    same.exec('DELETE FROM backup_outbox');
    out.same = counts(restore.applyBackupItems(same, [item([mark(A, 'movie:1', 100)])]));
    out.sameMarks = marksOf(same);

    // 2b. The same title hidden here at a newer view (a second the read-back
    // lacks): nothing written here, and its list leaves again.
    const newer = open();
    putList(newer, [mark(A, 'movie:1', 200)]);
    newer.exec('DELETE FROM backup_outbox');
    out.newer = counts(restore.applyBackupItems(newer, [item([mark(A, 'movie:1', 100)])]));
    out.newerList = listOf(newer);
    out.newerMarks = marksOf(newer);

    // 3. This PC holds a mark the read-back lacks: its list leaves again.
    const more = open();
    putList(more, [mark(A, 'movie:1', 100), mark(A, 'movie:2', 100)]);
    more.exec('DELETE FROM backup_outbox');
    out.more = counts(restore.applyBackupItems(more, [item([mark(A, 'movie:1', 100)])]));
    out.moreMarks = marksOf(more);

    // 4. « Vider » here, not sent yet, and an older read-back with a mark of
    // its own: merged, and this PC's change still leaves (never lost).
    const pending = open();
    putList(pending, [mark(A, 'movie:5', 500)]);
    const pendingSeq = outbox.readBackupMarks(pending, 10).map((m) => m.seq);
    out.pending = counts(restore.applyBackupItems(pending, [item([mark(A, 'movie:6', 50)], 1)]));
    out.pendingList = listOf(pending);
    out.pendingMarks = marksOf(pending);
    out.pendingSeqBefore = pendingSeq;

    // 5. The rules of any setting, unchanged: a new PC takes the list whole
    // (its device marks too), a deleted trace and an unreadable own row keep
    // this PC's, an unreadable read-back fails.
    const fresh = open();
    out.fresh = counts(restore.applyBackupItems(fresh, [item(['theirs', mark(A, 'movie:1', 1)])]));
    out.freshList = listOf(fresh);
    const deleted = open();
    putList(deleted, ['mine']);
    deleted.exec('DELETE FROM backup_outbox');
    out.deleted = counts(restore.applyBackupItems(deleted, [{ kind: 'setting', key: 'lists.homeHidden', at: Date.now(), deleted: true }]));
    out.deletedList = listOf(deleted);
    const brokenOwn = open();
    brokenOwn.prepare("INSERT INTO app_state (key, value, updated_at) VALUES (?, '12', datetime('now'))").run(KEY);
    brokenOwn.exec('DELETE FROM backup_outbox');
    out.brokenOwn = counts(restore.applyBackupItems(brokenOwn, [item([mark(A, 'movie:1', 1)])]));
    const brokenRemote = open();
    putList(brokenRemote, ['mine']);
    brokenRemote.exec('DELETE FROM backup_outbox');
    out.brokenRemote = counts(restore.applyBackupItems(brokenRemote, [{ kind: 'setting', key: 'lists.homeHidden', at: Date.now(), value: { json: '"not a list"' } }]));
    out.brokenRemoteList = listOf(brokenRemote);

    // 6. At the cap (2000), never sent again: each side drops its own oldest.
    const full = open();
    const many = [];
    for (let i = 0; i < 2000; i++) many.push(mark(A, 'movie:' + i, 1000 + i));
    putList(full, many);
    full.exec('DELETE FROM backup_outbox');
    out.full = counts(restore.applyBackupItems(full, [item([mark(A, 'movie:99999', 5000)])]));
    out.fullLength = listOf(full).length;
    out.fullMarks = marksOf(full);

    // 7. Two PCs, each with marks of its own: they exchange what they mark
    // until nothing leaves; both end with every shared mark.
    const one = open();
    const two = open();
    putList(one, ['dev-one', mark(A, 'movie:1', 10), mark(A, 'movie:2', 30)]);
    putList(two, ['dev-two', mark(A, 'movie:2', 20), mark(A, 'series:3', 40)]);
    let turns = 0;
    for (; turns < 6; turns++) {
        const fromOne = marksOf(one).length ? sent(one) : null;
        const fromTwo = marksOf(two).length ? sent(two) : null;
        one.exec('DELETE FROM backup_outbox');
        two.exec('DELETE FROM backup_outbox');
        if (!fromOne && !fromTwo) break;
        if (fromOne) restore.applyBackupItems(two, [fromOne]);
        if (fromTwo) restore.applyBackupItems(one, [fromTwo]);
    }
    out.turns = turns;
    out.oneList = listOf(one);
    out.twoList = listOf(two);

    // 8. Idea 122: his own lists of titles, the same way.
    const NAME = 'lists.titleLists';
    const title = (id, at, off) => ({ account: A, type: 'movie', id, name: 'Film ' + id, at, ...(off ? { off } : {}) });
    const later = (...titles) => [{ id: 'later', name: '', made: 0, named: 0, titles }];
    const theirs = (list) => ({ kind: 'setting', key: NAME, at: Date.now(), value: { json: JSON.stringify(JSON.stringify(list)) } });
    const pcWith = (list) => {
        const sqlite = open();
        lists.keepBackupLists(sqlite, { titleLists: JSON.stringify(list) });
        sqlite.exec('DELETE FROM backup_outbox');
        return sqlite;
    };
    const titlesOf = (sqlite) => JSON.parse(lists.readBackupLists(sqlite).titleLists)[0].titles.map((t) => (t.off ? '-' : '') + t.id);
    out.titles = [
        // They added one, then took one off: nothing to send again.
        [later(title('1', 10)), later(title('2', 20), title('1', 15, true))],
        // Each has one the other lacks: merged, and sent again.
        [later(title('1', 10)), later(title('2', 20))],
        // The same: no write, no mark.
        [later(title('1', 10)), later(title('1', 10))],
        // Theirs is behind: nothing written, sent again.
        [later(title('1', 10), title('2', 20)), later(title('1', 10))],
    ].map(([mine, their]) => {
        const sqlite = pcWith(mine);
        const { applied, unchanged } = counts(restore.applyBackupItems(sqlite, [theirs(their)]));
        return { applied, unchanged, titles: titlesOf(sqlite), marks: marksOf(sqlite) };
    });
    const none = open();
    restore.applyBackupItems(none, [theirs(later(title('1', 10)))]);
    out.titlesNewPc = titlesOf(none);
    const first = pcWith(later(title('1', 10), title('2', 20)));
    const second = pcWith(later(title('3', 30), title('2', 40, true)));
    const read = (sqlite) => ({ kind: 'setting', key: NAME, at: Date.now(), value: items.readBackupItem(sqlite, { kind: 'setting', key: NAME }) });
    const answers = [];
    let from = second;
    let to = first;
    do {
        const letter = read(from);
        from.exec('DELETE FROM backup_outbox');
        restore.applyBackupItems(to, [letter]);
        answers.push(marksOf(to).length);
        [from, to] = [to, from];
    } while (answers[answers.length - 1] > 0 && answers.length < 6);
    out.titlesAnswers = answers;
    out.titlesBoth = [titlesOf(first), titlesOf(second)];

    // 9. DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1: the titles hidden by
    // hand, the versions chosen and the searches waited for, the same way; the
    // TMDB sheets picked too (the mobile app, 5.1).
    const sheet = (id, mode, at) => ['iptvnator:tmdb-match:v1:title:["movie","' + id + '",2021]', JSON.stringify({ mode, at })];
    out.own = [
        ['hiddenTitles', [{ type: 'vod', name: 'Dune', at: 5 }, { type: 'live', name: 'FR - TF1', at: 10 }], [{ off: 'live', name: 'FR - TF1', at: 20 }]],
        ['liveVersions', [['fr|tf1', 'hd'], { channel: 'fr|tf1', at: 10 }], [['fr|tf1', '4k'], { channel: 'fr|tf1', at: 20 }]],
        ['waitedSearches', [{ term: 'dune', playlistId: A, since: 10 }], [{ gone: 'dune', playlistId: A, at: 20 }]],
        ['sheetChoices', [sheet('up', 'provider', 5), sheet('dune', 'provider', 10)], [sheet('dune', 'automatic', 20)]],
    ].map(([name, mine, their]) => {
        const sqlite = open();
        lists.keepBackupLists(sqlite, { [name]: JSON.stringify(mine) });
        sqlite.exec('DELETE FROM backup_outbox');
        const { applied } = counts(restore.applyBackupItems(sqlite, [{ kind: 'setting', key: 'lists.' + name, at: Date.now(), value: { json: JSON.stringify(JSON.stringify(their)) } }]));
        return { applied, kept: JSON.parse(lists.readBackupLists(sqlite)[name]), marks: marksOf(sqlite) };
    });
`;

interface Counts {
    applied: number;
    kept: number;
    unchanged: number;
    failed: number;
}

interface MergeOut {
    merged: Counts;
    mergedList: string[];
    mergedMarks: string[];
    mergedKinds: string[][];
    same: Counts;
    sameMarks: string[];
    newer: Counts;
    newerList: string[];
    newerMarks: string[];
    more: Counts;
    moreMarks: string[];
    pending: Counts;
    pendingList: string[];
    pendingMarks: string[];
    pendingSeqBefore: number[];
    fresh: Counts;
    freshList: string[];
    deleted: Counts;
    deletedList: string[];
    brokenOwn: Counts;
    brokenRemote: Counts;
    brokenRemoteList: string[];
    full: Counts;
    fullLength: number;
    fullMarks: string[];
    turns: number;
    oneList: string[];
    twoList: string[];
    titles: {
        applied: number;
        unchanged: number;
        titles: string[];
        marks: string[];
    }[];
    titlesNewPc: string[];
    titlesAnswers: number[];
    titlesBoth: string[][];
    own: { applied: number; kept: unknown[]; marks: string[] }[];
}

const mark = (title: string, second: number) =>
    JSON.stringify(['shared', 'acc-1', title, second]);

describe('the titles taken off the Home page, merged between two PCs (3R-FIREBASE-VIDER-ACCUEIL-F5)', () => {
    let out: MergeOut;

    beforeAll(() => {
        out = runOnSqlite<MergeOut>(BODY);
    }, 120000);

    it("merges the other PC's « Vider » into this PC's own list — films, series and lives — and keeps its device marks", () => {
        expect(out.merged).toMatchObject({ applied: 1, kept: 0, failed: 0 });
        expect(out.mergedList).toEqual([
            'mine',
            mark('live:845452', 90),
            mark('series:18577', 150),
            mark('movie:1402873', 200),
        ]);
        // The read-back holds all this PC has: nothing to send again.
        expect(out.mergedMarks).toEqual([]);
        // The windows are told (they merge it into their Home page).
        expect(out.mergedKinds).toEqual([['setting']]);
    });

    it('writes nothing and marks nothing when the read-back brings nothing newer', () => {
        expect(out.same).toMatchObject({ unchanged: 1, applied: 0 });
        expect(out.sameMarks).toEqual([]);
    });

    it('sends its list again when it hid the same title at a newer view than the read-back', () => {
        expect(out.newer).toMatchObject({ unchanged: 1, applied: 0 });
        expect(out.newerList).toEqual([mark('movie:1', 200)]);
        expect(out.newerMarks).toEqual(['lists.homeHidden']);
    });

    it('sends its list again when it holds a mark the read-back lacks', () => {
        expect(out.more).toMatchObject({ unchanged: 1, applied: 0 });
        expect(out.moreMarks).toEqual(['lists.homeHidden']);
    });

    it('never loses a « Vider » of this PC not sent yet: merged, and its mark kept', () => {
        expect(out.pendingSeqBefore).toHaveLength(1);
        expect(out.pending).toMatchObject({ applied: 1, kept: 0 });
        expect(out.pendingList).toEqual([
            mark('movie:5', 500),
            mark('movie:6', 50),
        ]);
        expect(out.pendingMarks).toEqual(['lists.homeHidden']);
    });

    it('keeps the rules of any setting: a new PC takes it whole, a deleted trace or an unreadable row keeps its own', () => {
        expect(out.fresh).toMatchObject({ applied: 1 });
        expect(out.freshList).toEqual(['theirs', mark('movie:1', 1)]);
        expect(out.deleted).toMatchObject({ kept: 1, applied: 0 });
        expect(out.deletedList).toEqual(['mine']);
        expect(out.brokenOwn).toMatchObject({ kept: 1, applied: 0 });
        expect(out.brokenRemote).toMatchObject({ failed: 1, applied: 0 });
        expect(out.brokenRemoteList).toEqual(['mine']);
    });

    it('at the cap, merges but never sends again (no endless round trips)', () => {
        expect(out.full).toMatchObject({ applied: 1 });
        expect(out.fullLength).toBe(2000);
        expect(out.fullMarks).toEqual([]);
    });

    it('two PCs end with the same shared marks, each keeping its device marks, in two turns at most', () => {
        expect(out.turns).toBeLessThanOrEqual(2);
        const shared = (list: string[]) =>
            list.filter((m) => m.startsWith('["shared"')).sort();
        expect(shared(out.oneList)).toEqual(shared(out.twoList));
        expect(shared(out.oneList)).toEqual(
            [
                mark('movie:1', 10),
                mark('movie:2', 30),
                mark('series:3', 40),
            ].sort()
        );
        expect(out.oneList).toContain('dev-one');
        expect(out.twoList).toContain('dev-two');
        expect(out.oneList).not.toContain('dev-two');
    });

    // Idea 122 (Hugo, 22 Dec 2026): « des listes par-dessus les favoris […]
    // elle doit partir avec Firebase, sinon tes listes se perdraient ».
    it('merges his own lists of titles, the latest gesture winning, and sends them again only when the other lacks one', () => {
        const marks = ['lists.titleLists'];
        expect(out.titles).toEqual([
            { applied: 1, unchanged: 0, titles: ['2', '-1'], marks: [] },
            { applied: 1, unchanged: 0, titles: ['2', '1'], marks },
            { applied: 0, unchanged: 1, titles: ['1'], marks: [] },
            { applied: 0, unchanged: 1, titles: ['2', '1'], marks },
        ]);
        expect(out.titlesNewPc).toEqual(['1']);
    });

    // Before, a PC with a list of its own kept it whole (T3).
    it('takes the other PC’s last gesture on a title hidden, a version chosen, a search waited for or a sheet picked', () => {
        const key = (name: string) =>
            `iptvnator:tmdb-match:v1:title:["movie","${name}",2021]`;
        expect(out.own).toEqual([
            {
                applied: 1,
                kept: [
                    { type: 'vod', name: 'Dune', at: 5 },
                    { off: 'live', name: 'FR - TF1', at: 20 },
                ],
                // The other PC has no « Dune »: this list leaves again.
                marks: ['lists.hiddenTitles'],
            },
            {
                applied: 1,
                kept: [['fr|tf1', '4k'], { channel: 'fr|tf1', at: 20 }],
                marks: [],
            },
            {
                applied: 1,
                kept: [{ gone: 'dune', playlistId: 'acc-1', at: 20 }],
                marks: [],
            },
            {
                applied: 1,
                kept: [
                    [key('up'), '{"mode":"provider","at":5}'],
                    [key('dune'), '{"mode":"automatic","at":20}'],
                ],
                marks: ['lists.sheetChoices'],
            },
        ]);
    });

    it('two PCs end with the same lists of titles, and stop answering each other', () => {
        expect(out.titlesAnswers).toEqual([1, 0]);
        expect(out.titlesBoth).toEqual([
            ['-2', '3', '1'],
            ['-2', '3', '1'],
        ]);
    });
});
