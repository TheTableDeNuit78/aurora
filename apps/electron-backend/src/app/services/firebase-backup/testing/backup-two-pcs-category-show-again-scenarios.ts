/**
 * 3R-CATEGORIES-FR-CACHEES, part B (Hugo, 8 Dec 2026 at 08:18: « 406 c et
 * b »): can the backup lose a category shown again, or give hidden ones to
 * an account added again? The steps of
 * `backup-two-pcs-category-show-again.sqlite.spec.ts`, each one session of
 * one PC in its own process (`backup-two-pcs-harness.ts`), listening
 * (`TWO_PCS_LISTEN=1`). A hides and shows by hand and lets the watch send
 * (`backup-watch.ts`, never `sendNow`); B is in « Français seul » and also
 * has its own account of the provider (the twins, `backup-category-twins.ts`).
 */
import { BACKUP_OUTBOX_TABLE } from '@iptvnator/shared/database';
import {
    getCategories,
    updateCategoryVisibility,
} from '../../../database/operations/category.operations';
import {
    createPlaylist,
    deletePlaylist,
} from '../../../database/operations/playlist.operations';
import {
    category,
    film,
} from '../../../database/operations/testing/xtream-catalog-sync-fixtures';
import { syncXtreamCatalog } from '../../../database/operations/xtream-catalog-sync';
import { setFrenchContentOnlyFilter } from '../../../database/content-language-filter';
import { signalCatalogImported } from '../../catalog-imported-signal';
import {
    ACCOUNT,
    ALL,
    LISTEN_READY,
    MOVIE_CATEGORIES,
    OWN_ACCOUNT,
    PROVIDER,
    READDED_ACCOUNT,
    SAW_ALL_HIDDEN,
    SERIES_CATEGORIES,
    WITNESS_CATEGORIES,
    witness,
} from './backup-two-pcs-category-show-again-catalog';
import {
    markKinds,
    pause,
    runTwoPcsStep,
    settled,
    signIn,
    type Pc,
} from './backup-two-pcs-harness';

const DAY_MS = 86_400_000;
/** A listening step waits this long at most for the other PC's witness. */
const LISTEN_LIMIT_MS = 90_000;
/** The watch looks every 5 s: a category mark leaves well before this. */
const SENT_LIMIT_MS = 40_000;
/** Hidden, shown: four times each. */
const ROUNDS = 4;

/** The provider's catalog, as the app's update writes it. */
async function syncLists(pc: Pc, accountId: string): Promise<void> {
    const movies = MOVIE_CATEGORIES.concat(WITNESS_CATEGORIES);
    await syncXtreamCatalog(
        pc.db,
        accountId,
        'movie',
        movies.map((one) => category(one.id, one.name)),
        movies.map((one) => film(one.id * 10 + 1, one.id, `Film ${one.id}`))
    );
    await syncXtreamCatalog(
        pc.db,
        accountId,
        'series',
        SERIES_CATEGORIES.map((one) => category(one.id, one.name)),
        SERIES_CATEGORIES.map((one) => ({
            series_id: one.id * 10 + 1,
            category_id: String(one.id),
            name: `Série ${one.id}`,
        }))
    );
}

/** The update, then its signal heard by the backup (`content.events.ts`). */
async function updateLists(pc: Pc, accountId: string): Promise<void> {
    await syncLists(pc, accountId);
    signalCatalogImported();
    await settled(pc);
}

/** The categories' ids on this PC, by their names. */
function idsOf(pc: Pc, accountId: string, names: readonly string[]): number[] {
    return names.map((name) => {
        const row = pc.sqlite
            .prepare(
                'SELECT id FROM categories WHERE playlist_id = ? AND name = ?'
            )
            .get(accountId, name) as { id: number } | undefined;
        if (row === undefined) throw new Error(`no category ${name}`);
        return row.id;
    });
}

/** The names hidden on this PC for that account. */
function hiddenNames(pc: Pc, accountId: string): string[] {
    return (
        pc.sqlite
            .prepare(
                'SELECT name FROM categories WHERE playlist_id = ? AND hidden = 1'
            )
            .all(accountId) as { name: string }[]
    ).map((row) => row.name);
}

/** What the PC holds and lists of its categories, account by account. */
async function view(pc: Pc) {
    const accounts = (
        pc.sqlite.prepare('SELECT id FROM playlists ORDER BY id').all() as {
            id: string;
        }[]
    ).map((row) => row.id);
    const hidden: Record<string, Record<string, boolean>> = {};
    const shown: Record<string, string[]> = {};
    for (const id of accounts) {
        hidden[id] = {};
        for (const row of pc.sqlite
            .prepare(
                'SELECT name, hidden FROM categories WHERE playlist_id = ? ORDER BY name'
            )
            .all(id) as { name: string; hidden: number | null }[])
            hidden[id][row.name] = row.hidden === 1;
        // What Films and Séries list (the worker's filter as set).
        const movies = await getCategories(pc.db, id, 'movies');
        const series = await getCategories(pc.db, id, 'series');
        shown[id] = movies
            .concat(series)
            .map((row) => row.name)
            .sort();
    }
    return { accounts, hidden, shown, marks: markKinds(pc) };
}

async function opened(pc: Pc) {
    await pc.service.start();
    return settled(pc);
}

/** Hugo's click: hidden or shown, the explicit choice. */
async function choose(
    pc: Pc,
    accountId: string,
    names: readonly string[],
    hidden: boolean
): Promise<void> {
    await updateCategoryVisibility(
        pc.db,
        idsOf(pc, accountId, names),
        hidden,
        true
    );
}

/** Until the watch has sent every category mark (never `sendNow`). */
async function categoriesSent(pc: Pc): Promise<void> {
    const end = Date.now() + SENT_LIMIT_MS;
    while (markKinds(pc).indexOf('category') >= 0) {
        if (Date.now() > end) throw new Error('the category marks stayed');
        await pause(100);
    }
    await settled(pc);
}

async function chooseAndSend(
    pc: Pc,
    accountId: string,
    names: readonly string[],
    hidden: boolean
): Promise<void> {
    await choose(pc, accountId, names, hidden);
    await categoriesSent(pc);
}

const countOf = (names: readonly string[]): number =>
    ALL.filter((name) => names.indexOf(name) >= 0).length;

/**
 * Open and listening (after `first`, if any): until the other PC's
 * witness is hidden here — every place sent before it applied —, then this
 * PC's own send pass. `most`: the most of the 45 seen hidden at once.
 */
async function listens(
    pc: Pc,
    accountId: string,
    witnessName: string,
    first?: () => Promise<void>
) {
    const status = await opened(pc);
    if (first !== undefined) await first();
    const before = await view(pc);
    process.stdout.write(`\n${LISTEN_READY}\n`);
    let most = 0;
    let ownMost = 0;
    let saw = false;
    const until = Date.now() + LISTEN_LIMIT_MS;
    for (;;) {
        const hidden = hiddenNames(pc, accountId);
        const count = countOf(hidden);
        most = Math.max(most, count);
        ownMost = Math.max(ownMost, countOf(hiddenNames(pc, OWN_ACCOUNT)));
        if (!saw && count === ALL.length) {
            saw = true;
            process.stdout.write(`\n${SAW_ALL_HIDDEN}\n`);
        }
        if (hidden.indexOf(witnessName) >= 0) break;
        if (Date.now() > until) throw new Error(`no ${witnessName}`);
        await pause(100);
    }
    const heard = await view(pc);
    const sent = await pc.service.sendNow();
    return {
        state: status.state,
        before,
        most,
        ownMost,
        heard,
        sent: sent.error,
        after: await view(pc),
    };
}

/** B: « Français seul », then listening on that account. */
const bListens = (accountId: string, n: number) => (pc: Pc) => {
    setFrenchContentOnlyFilter(true);
    return listens(pc, accountId, witness(n));
};

/** Started again: the read-back, then its own send pass. */
async function reads(pc: Pc) {
    await opened(pc);
    const read = await view(pc);
    const sent = await pc.service.sendNow();
    return { read, sent: sent.error, ...(await view(pc)) };
}

/** A hides the 45 of that account, sent by the watch. */
const aHides = (accountId: string) => async (pc: Pc) => {
    await opened(pc);
    await chooseAndSend(pc, accountId, ALL, true);
    return view(pc);
};

/** A shows the 45 again, sent; then the witness `n`, sent after them. */
const aShows = (accountId: string, n: number) => async (pc: Pc) => {
    await opened(pc);
    await chooseAndSend(pc, accountId, ALL, false);
    await chooseAndSend(pc, accountId, [witness(n)], true);
    return view(pc);
};

const STEPS: Record<string, (pc: Pc) => Promise<unknown>> = {
    /** A: its account and its catalog, the backup made and sent. */
    'a-first': async (pc) => {
        await createPlaylist(pc.db, { id: ACCOUNT, ...PROVIDER });
        await syncLists(pc, ACCOUNT);
        const connect = await pc.service.connect(signIn(true));
        await settled(pc);
        const sent = await pc.service.sendNow();
        return {
            connect: connect.error,
            sent: sent.error,
            ...(await view(pc)),
        };
    },
    /** B, « Français seul », has its own account of the provider, then joins. */
    'b-first': async (pc) => {
        setFrenchContentOnlyFilter(true);
        await createPlaylist(pc.db, { id: OWN_ACCOUNT, ...PROVIDER });
        await syncLists(pc, OWN_ACCOUNT);
        const connect = await pc.service.connect(signIn(false));
        await settled(pc);
        await updateLists(pc, ACCOUNT);
        const sent = await pc.service.sendNow();
        return {
            connect: connect.error,
            sent: sent.error,
            ...(await view(pc)),
        };
    },
    'b-listen-1': bListens(ACCOUNT, 1),
    'b-listen-2': bListens(ACCOUNT, 2),
    'b-listen-4': bListens(ACCOUNT, 4),
    'b-listen-5': bListens(READDED_ACCOUNT, 5),
    /** A hides the 45 and shows them again at once, before the watch looks. */
    'a-flip-fast': async (pc) => {
        await opened(pc);
        const start = Date.now();
        await choose(pc, ACCOUNT, ALL, true);
        await choose(pc, ACCOUNT, ALL, false);
        const flipMs = Date.now() - start;
        await categoriesSent(pc);
        await chooseAndSend(pc, ACCOUNT, [witness(1)], true);
        return { flipMs, ...(await view(pc)) };
    },
    'a-hide': aHides(ACCOUNT),
    'a-show-2': aShows(ACCOUNT, 2),
    'a-reads': reads,
    'b-reads': (pc) => {
        setFrenchContentOnlyFilter(true);
        return reads(pc);
    },
    /** A hides the 45 (sent), then listens until B's witness 3. */
    'a-hides-then-listens': (pc) =>
        listens(pc, ACCOUNT, witness(3), () =>
            chooseAndSend(pc, ACCOUNT, ALL, true)
        ),
    /** B, later: started (A's hiding read back), shows the 45 again by hand. */
    'b-shows-3': async (pc) => {
        setFrenchContentOnlyFilter(true);
        await opened(pc);
        const start = await view(pc);
        await chooseAndSend(pc, ACCOUNT, ALL, false);
        await chooseAndSend(pc, ACCOUNT, [witness(3)], true);
        return { start, after: await view(pc) };
    },
    /**
     * A hid the 45 a day ago, offline, and never sent them (the app closed):
     * B showed them since. Started, A takes B's newer choice.
     */
    'a-hides-offline-old': async (pc) => {
        await choose(pc, ACCOUNT, ALL, true);
        pc.sqlite
            .prepare(
                `UPDATE ${BACKUP_OUTBOX_TABLE} SET changed_at = changed_at - ${DAY_MS} WHERE kind = 'category'`
            )
            .run();
        const offline = await view(pc);
        return { offline, ...(await reads(pc)) };
    },
    /** A hides the 45, then quits at once (`flushBeforeQuit`). */
    'a-quits-hidden': async (pc) => {
        await opened(pc);
        await choose(pc, ACCOUNT, ALL, true);
        return view(pc);
    },
    /** A, started again, shows them again, then quits at once. */
    'a-quits-shown': async (pc) => {
        await opened(pc);
        const read = await view(pc);
        await choose(pc, ACCOUNT, ALL, false);
        return { read, ...(await view(pc)) };
    },
    /** Hidden, shown, four times, each sent; then the witness 4. */
    'a-toggles': async (pc) => {
        await opened(pc);
        for (let round = 0; round < ROUNDS; round++) {
            await chooseAndSend(pc, ACCOUNT, ALL, true);
            await chooseAndSend(pc, ACCOUNT, ALL, false);
        }
        await chooseAndSend(pc, ACCOUNT, [witness(4)], true);
        return view(pc);
    },
    /** A deletes its account and adds it again (a new id), its lists updated. */
    'a-readds': async (pc) => {
        await opened(pc);
        await deletePlaylist(pc.db, ACCOUNT);
        await createPlaylist(pc.db, { id: READDED_ACCOUNT, ...PROVIDER });
        await updateLists(pc, READDED_ACCOUNT);
        const sent = await pc.service.sendNow();
        return { sent: sent.error, ...(await view(pc)) };
    },
    /** B, started: the account deleted and the one added read back, its lists updated. */
    'b-starts-readded': async (pc) => {
        setFrenchContentOnlyFilter(true);
        await opened(pc);
        const read = await view(pc);
        await updateLists(pc, READDED_ACCOUNT);
        const sent = await pc.service.sendNow();
        return { read, sent: sent.error, ...(await view(pc)) };
    },
    'a-hide-readded': aHides(READDED_ACCOUNT),
    'a-show-readded': aShows(READDED_ACCOUNT, 5),
};

runTwoPcsStep(STEPS);
