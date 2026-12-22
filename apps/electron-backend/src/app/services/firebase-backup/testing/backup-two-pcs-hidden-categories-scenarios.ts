/**
 * 3R-FIREBASE-CATEGORIE-CACHEE-PAS-RECUE (Hugo, 7 Dec 2026 at 00:21: « j'ai
 * fermé complètement dans Film la catégorie FR […] Et dans série, j'ai caché
 * pareil […] je suis allé dans catégorie film et tout le FR est là »): the
 * categories hidden on PC A, read back on PC B in « Français seul ». Each
 * step is one session of one PC (`backup-two-pcs-harness.ts`);
 * `backup-two-pcs-hidden-categories.sqlite.spec.ts` checks what it saw.
 */
import { createPlaylist } from '../../../database/operations/playlist.operations';
import {
    getCategories,
    updateCategoryVisibility,
} from '../../../database/operations/category.operations';
import {
    category,
    film,
} from '../../../database/operations/testing/xtream-catalog-sync-fixtures';
import { syncXtreamCatalog } from '../../../database/operations/xtream-catalog-sync';
import { setFrenchContentOnlyFilter } from '../../../database/content-language-filter';
import { signalCatalogImported } from '../../catalog-imported-signal';
import {
    markKinds,
    runTwoPcsStep,
    settled,
    signIn,
    type Pc,
} from './backup-two-pcs-harness';

/** A's account, brought to B by the backup (the same id on both). */
const ACCOUNT = 'hidden-categories-account';
/** C's own account of the same provider, added on C before the backup. */
const OWN_ACCOUNT = 'hidden-categories-own-account';
const PROVIDER = {
    name: 'Hugo TV',
    serverUrl: 'http://provider.test:8080',
    username: 'hugo-user',
    password: 'pw-secret',
    type: 'xtream' as const,
};
/** The two Hugo hides on A, by their names (`[FR]`: French). */
const TARGETS = ['VOD - Action [FR]', 'SRS - Drame [FR]'];
const MOVIE_CATEGORIES = [
    category(21, 'VOD - Action [FR]'),
    category(22, 'VOD - Comédie [FR]'),
    category(23, 'VOD - Action [EN]'),
];
const SERIES_CATEGORIES = [
    category(31, 'SRS - Drame [FR]'),
    category(32, 'SRS - Drama [EN]'),
];
const FILMS = [
    film(2101, 21, 'Le Casse'),
    film(2201, 22, 'La Fête'),
    film(2301, 23, 'The Heist'),
];
const SERIES = [
    { series_id: 3101, category_id: '31', name: 'Les Liens' },
    { series_id: 3201, category_id: '32', name: 'The Bonds' },
];

/** A category the provider adds later: the update then inserts categories. */
const ADDED = category(24, 'VOD - Nouveautés [FR]');
const ADDED_FILM = film(2401, 24, 'Le Nouveau');

/**
 * The provider's catalog, as the app's update writes it
 * (`XTREAM_UPDATE_CATALOG`); `grown`: with the category it added since.
 */
async function syncLists(
    pc: Pc,
    accountId: string,
    grown = false
): Promise<void> {
    await syncXtreamCatalog(
        pc.db,
        accountId,
        'movie',
        grown ? MOVIE_CATEGORIES.concat([ADDED]) : MOVIE_CATEGORIES,
        grown ? FILMS.concat([ADDED_FILM]) : FILMS
    );
    await syncXtreamCatalog(
        pc.db,
        accountId,
        'series',
        SERIES_CATEGORIES,
        SERIES
    );
}

/** The update, then its signal heard by the backup (`content.events.ts`). */
async function updateLists(
    pc: Pc,
    accountId: string,
    grown = false
): Promise<void> {
    await syncLists(pc, accountId, grown);
    signalCatalogImported();
    await settled(pc);
}

/** The categories' ids on this PC, by their names. */
function idsOf(pc: Pc, accountId: string, names: string[]): number[] {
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

/** What the PC holds and shows of its categories, account by account. */
async function view(pc: Pc) {
    const accounts = (
        pc.sqlite.prepare('SELECT id FROM playlists ORDER BY id').all() as {
            id: string;
        }[]
    ).map((row) => row.id);
    const hidden: Record<string, Record<string, boolean>> = {};
    const shown: Record<string, string[]> = {};
    const choices: Record<string, unknown> = {};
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
        const choice = pc.sqlite
            .prepare('SELECT value FROM app_state WHERE key = ?')
            .get(`xtream-category-visibility:${id}`) as
            { value: string } | undefined;
        choices[id] =
            choice === undefined || choice.value === ''
                ? null
                : JSON.parse(choice.value);
    }
    return { accounts, hidden, shown, choices, marks: markKinds(pc) };
}

/** A shows or hides the two by hand (the explicit choice), then sends. */
async function choose(pc: Pc, hidden: boolean) {
    await pc.service.start();
    await settled(pc);
    await updateCategoryVisibility(
        pc.db,
        idsOf(pc, ACCOUNT, TARGETS),
        hidden,
        true
    );
    const sent = await pc.service.sendNow();
    return { sent: sent.error, ...(await view(pc)) };
}

/** B (or C) started again in « Français seul »: its read-back, then its lists updated. */
async function startsFrenchOnly(pc: Pc, accountId: string) {
    setFrenchContentOnlyFilter(true);
    await pc.service.start();
    const status = await settled(pc);
    const read = await view(pc);
    await updateLists(pc, accountId, true);
    const updated = await view(pc);
    const sent = await pc.service.sendNow();
    return { lastError: status.lastError, read, updated, sent: sent.error };
}

const STEPS: Record<string, (pc: Pc) => Promise<unknown>> = {
    /** A: its account and its catalog, the backup made and sent. */
    'a-keeps': async (pc) => {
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
    /** B, empty, « Français seul », joins: A's account, then its catalog. */
    'b-joins': async (pc) => {
        setFrenchContentOnlyFilter(true);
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
    /** C already has its own account of the provider, then joins. */
    'c-joins-own': async (pc) => {
        setFrenchContentOnlyFilter(true);
        await createPlaylist(pc.db, { id: OWN_ACCOUNT, ...PROVIDER });
        // Before the backup: no engine yet to hear the signal.
        await syncLists(pc, OWN_ACCOUNT);
        const connect = await pc.service.connect(signIn(false));
        await settled(pc);
        const sent = await pc.service.sendNow();
        return {
            connect: connect.error,
            sent: sent.error,
            ...(await view(pc)),
        };
    },
    /** A hides the two by hand, while B and C are closed. */
    'a-hides': (pc) => choose(pc, true),
    /** A shows them again. */
    'a-shows': (pc) => choose(pc, false),
    'b-starts': (pc) => startsFrenchOnly(pc, ACCOUNT),
    'c-starts': (pc) => startsFrenchOnly(pc, OWN_ACCOUNT),
};

runTwoPcsStep(STEPS);
