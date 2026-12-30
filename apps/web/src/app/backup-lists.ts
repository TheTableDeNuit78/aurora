import { tellTmdbChoicesTaken } from '@iptvnator/services/tmdb-match';
import {
    AURORA_HIDDEN_TITLES_STORAGE_KEY,
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    AURORA_LISTS_TAKEN_EVENT,
    AURORA_LIVE_VERSIONS_STORAGE_KEY,
    AURORA_OWN_LISTS_EVENT,
    AURORA_SHEET_CHOICE_KEY_PREFIX,
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    AURORA_WAITED_SEARCHES_STORAGE_KEY,
    type AuroraBackupLists,
    type ElectronBridgeApi,
} from '@iptvnator/shared/interfaces';
// This whole file loads on demand (`backup-lists.provider.ts`): the marks'
// code comes with it, never on the launch path.
import {
    auroraHomeHiddenMarksOf,
    auroraHomeHiddenWrite,
    auroraTitleListsText,
    mergeAuroraOwnList,
    mergeAuroraTitleLists,
    parseAuroraHomeHiddenStore,
    parseAuroraTitleLists,
    type AuroraOwnListName,
} from '@iptvnator/shared/interfaces/aurora-sync';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « Tout ce qui prend peu
 * de place dans Firebase, sauf les téléchargements »): the titles taken off
 * the Home page live in this window's `localStorage`. In the PC's app only,
 * they are handed to the base at the launch, then again each 30 s and when the
 * window hides — only when their text moved, since the PC's server also writes
 * them for the phone (`hosted-mirror-home-hidden.ts`). A PC that had none at
 * the launch (a new PC) takes those its backup read back, at the launch and
 * after each read-back; a list of its own is never replaced. The ⚠ titles,
 * kept here too, left with 3R-ENLEVER-NE-REPONDENT-PAS-F4.
 *
 * 3R-FIREBASE-VIDER-ACCUEIL-F5 (Hugo, 8 Dec 2026: « sur accueil j'aivide sur
 * l'un mais sur l'autre j'ai encore un film l'epreuve du feu »): the titles
 * taken off the Home page are no longer this PC's alone. Each read-back
 * merges the other PC's shared marks into this window's list (the base
 * merged them first, `backup-setting-merge.ts`), and a change here — « Vider
 * », « Retirer de ton accueil », the phone's — is handed to the base at once,
 * not 30 s later. The marks' code loads on demand: never on the launch path
 * (`aurora-sync.ts`).
 *
 * 3R-SAUVEGARDE-TITRES-CACHES-RECHERCHES-F1 (22 Dec 2026): the titles hidden
 * one by one and the searches he waits for were in no backup, lost with this
 * window's storage. They leave with the Home list; a device that has none
 * takes them whole, one that has its own merges them (below).
 *
 * Idea 44 (23 Dec 2026): the version chosen for a channel, the same way.
 *
 * 3R-SAUVEGARDE-FICHES-CHOISIES-F1 (22 Dec 2026): the TMDB sheets chosen by
 * hand too, a key each here, one list in the base. Merged as the others since
 * the mobile app's 5.1: a device that had chosen one took none of the others'.
 * « Automatique » leaves a trace, so a choice given up never comes back.
 *
 * Idea 122 (22 Dec 2026): his own lists of films and series are merged at
 * each read-back, title by title, as the Home marks are, and handed to the
 * base at each gesture.
 *
 * DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1 (Hugo, 29 Dec 2026 at 20:32):
 * so are the titles hidden one by one, the searches he waits for and the
 * versions chosen (`aurora-own-lists.ts`). A device that had a list of its
 * own, even an empty one, refused every other: a channel hidden on his PC
 * stayed on his phone.
 */
export type BackupLists = AuroraBackupLists;

/** The lists `mergeAuroraOwnList` merges, the latest gesture winning. */
const OWN_LISTS = [
    ['hiddenTitles', AURORA_HIDDEN_TITLES_STORAGE_KEY],
    ['waitedSearches', AURORA_WAITED_SEARCHES_STORAGE_KEY],
    ['liveVersions', AURORA_LIVE_VERSIONS_STORAGE_KEY],
] as const;

/** Where this window keeps each list two devices merge. */
export const WINDOW_LISTS = [
    ['homeHidden', AURORA_HOME_HIDDEN_STORAGE_KEY],
    ['titleLists', AURORA_TITLE_LISTS_STORAGE_KEY],
    ...OWN_LISTS,
] as const;

export type BackupListsBridge = Pick<
    ElectronBridgeApi,
    | 'firebaseBackupKeepLists'
    | 'firebaseBackupReadLists'
    | 'onFirebaseBackupSettingsRestored'
>;

export interface BackupListsHost {
    readonly storage: Storage;
    readonly window: Pick<
        Window,
        'dispatchEvent' | 'addEventListener' | 'removeEventListener'
    >;
    readonly document: Pick<
        Document,
        'addEventListener' | 'removeEventListener' | 'visibilityState'
    >;
}

/** How often the lists are read again. */
export const BACKUP_LISTS_EVERY_MS = 30_000;

/** This window's lists; `{}` when it has none, or none that can be read. */
export function readWindowLists(storage: Storage): BackupLists {
    const lists: BackupLists = {};
    try {
        for (const [name, key] of WINDOW_LISTS) {
            const text = storage.getItem(key);
            if (text !== null) lists[name] = text;
        }
    } catch {
        return {};
    }
    try {
        const sheets = sheetChoicesOf(storage);
        if (sheets.length > 0) lists.sheetChoices = JSON.stringify(sheets);
    } catch {
        // It does not list its keys: the base's own sheets stay as they are.
    }
    return lists;
}

/** The sheets chosen here, or put back, each with its key. */
function sheetChoicesOf(storage: Storage): [key: string, text: string][] {
    const kept: [string, string][] = [];
    for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (!key?.startsWith(AURORA_SHEET_CHOICE_KEY_PREFIX)) continue;
        const text = storage.getItem(key);
        if (text !== null) kept.push([key, text]);
    }
    // The storage's own order moves: sorted, the same choices stay a text.
    return kept.sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Merges the sheets read back into this window's, and tells those taken. */
function mergeSheetChoices(storage: Storage, read: string): void {
    const taken: [key: string, stored: string, before: string | null][] = [];
    try {
        const mine = JSON.stringify(sheetChoicesOf(storage));
        const { text } = mergeAuroraOwnList('sheetChoices', mine, read);
        if (text === null) return;
        for (const [key, stored] of JSON.parse(text) as [string, string][]) {
            const before = storage.getItem(key);
            if (before === stored) continue;
            storage.setItem(key, stored);
            taken.push([key, stored, before]);
        }
    } catch {
        // A storage that refuses: the next read-back tries again.
    }
    tellTmdbChoicesTaken(taken);
}

/** A text the list's readers can read: a JSON array. */
function isListText(text: unknown): text is string {
    if (typeof text !== 'string') return false;
    try {
        return Array.isArray(JSON.parse(text));
    } catch {
        return false;
    }
}

/** Writes `text` under `key` only where this window has nothing. */
function putIfAbsent(storage: Storage, key: string, text: string): boolean {
    try {
        if (storage.getItem(key) !== null) return false;
        storage.setItem(key, text);
        return true;
    } catch {
        return false; // A storage that refuses: the next read-back tries again.
    }
}

/**
 * Merges the shared marks of a list read back into this window's own; true
 * when the list moved (written, then told to the Home page).
 */
export async function mergeHomeHidden(
    storage: Storage,
    read: string
): Promise<boolean> {
    const { next } = auroraHomeHiddenWrite(
        storage.getItem(AURORA_HOME_HIDDEN_STORAGE_KEY),
        auroraHomeHiddenMarksOf(parseAuroraHomeHiddenStore(read))
    );
    if (next === null) return false;
    storage.setItem(AURORA_HOME_HIDDEN_STORAGE_KEY, next);
    return true;
}

/** Merges his own lists read back into this window's; true when they moved. */
function mergeTitleLists(storage: Storage, read: string): boolean {
    try {
        const kept = storage.getItem(AURORA_TITLE_LISTS_STORAGE_KEY);
        const mine = parseAuroraTitleLists(kept);
        const next = auroraTitleListsText(
            mergeAuroraTitleLists(mine, parseAuroraTitleLists(read))
        );
        if (next === auroraTitleListsText(mine)) return false;
        storage.setItem(AURORA_TITLE_LISTS_STORAGE_KEY, next);
        return true;
    } catch {
        return false; // A storage that refuses: the next read-back tries again.
    }
}

/** Merges one of `OWN_LISTS` read back, or takes it whole; true: it moved. */
function mergeOwnList(
    storage: Storage,
    name: AuroraOwnListName,
    key: string,
    read: string
): boolean {
    try {
        const mine = storage.getItem(key);
        const next =
            mine === null ? read : mergeAuroraOwnList(name, mine, read).text;
        if (next === null) return false;
        storage.setItem(key, next);
        return true;
    } catch {
        return false; // A storage that refuses: the next read-back tries again.
    }
}

/**
 * The lists of a backup read back, merged into this window's (`own`: those it
 * had at the launch). The PC's read-back and the phone's reading of Firebase
 * (the mobile app, 4.2) both come here.
 */
export function takeBackupLists(
    host: Pick<BackupListsHost, 'storage' | 'window'>,
    kept: unknown,
    own: BackupLists = {},
    stopped: () => boolean = () => false
): void {
    if (typeof kept !== 'object' || kept === null) return;
    const { storage } = host;
    const lists = kept as Record<string, unknown>;
    let taken = false;
    for (const [name, key] of OWN_LISTS) {
        const text = lists[name];
        if (isListText(text) && mergeOwnList(storage, name, key, text))
            taken = true;
    }
    if (taken) host.window.dispatchEvent(new Event(AURORA_LISTS_TAKEN_EVENT));
    const { homeHidden, sheetChoices, titleLists } = lists;
    if (isListText(titleLists) && mergeTitleLists(storage, titleLists))
        host.window.dispatchEvent(new Event(AURORA_TITLE_LISTS_EVENT));
    if (isListText(sheetChoices)) mergeSheetChoices(storage, sheetChoices);
    if (!isListText(homeHidden)) return;
    const moved = (): void => {
        host.window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
    };
    if (
        own.homeHidden === undefined &&
        putIfAbsent(storage, AURORA_HOME_HIDDEN_STORAGE_KEY, homeHidden)
    ) {
        moved();
        return;
    }
    void mergeHomeHidden(storage, homeHidden).then(
        (changed) => {
            if (changed && !stopped()) moved();
        },
        () => {
            // Not merged (a storage that refuses): the next read-back
            // tries again.
        }
    );
}

/** Starts the lists' backup on this window; answers its stop. */
export function startBackupLists(
    bridge: BackupListsBridge,
    host: BackupListsHost
): () => void {
    const keep = bridge.firebaseBackupKeepLists;
    const read = bridge.firebaseBackupReadLists;
    if (!keep && !read) return () => undefined;
    const { storage } = host;
    const atLaunch = readWindowLists(storage);
    let stopped = false;
    let sending = false;
    /** The texts the base was given last; null: none. */
    let sent: string | null = null;

    const send = (): void => {
        // One hand-over at a time: a change during it leaves right after it.
        if (stopped || keep === undefined || sending) return;
        const lists = readWindowLists(storage);
        const text = JSON.stringify(lists);
        if (text === sent) return;
        if (Object.keys(lists).length === 0) {
            sent = null; // Nothing to keep, nothing to remove.
            return;
        }
        sending = true;
        let call: Promise<void>;
        try {
            call = Promise.resolve(keep(lists));
        } catch (error) {
            call = Promise.reject(error);
        }
        void call.then(
            () => {
                sent = text;
                sending = false;
                // A change made meanwhile leaves now (nothing when none was).
                send();
            },
            () => {
                // Refused: the next round hands the lists again.
                sending = false;
            }
        );
    };

    const take = (kept: unknown): void => {
        if (stopped) return;
        takeBackupLists(host, kept, atLaunch, () => stopped);
    };

    const readBack = (): void => {
        if (stopped || read === undefined) return;
        let call: Promise<unknown>;
        try {
            call = Promise.resolve(read());
        } catch (error) {
            call = Promise.reject(error);
        }
        void call.then(take, () => {
            // Not read: the next read-back asks again.
        });
    };

    const timer = setInterval(send, BACKUP_LISTS_EVERY_MS);
    const onVisibility = (): void => {
        if (host.document.visibilityState === 'hidden') send();
    };
    host.document.addEventListener('visibilitychange', onVisibility);
    // « Vider », « Retirer de ton accueil », the phone's marks, a title put in
    // one of his lists, a channel hidden or shown again, a sheet: at once.
    const onMoved = (): void => send();
    host.window.addEventListener(AURORA_HOME_HIDDEN_EVENT, onMoved);
    host.window.addEventListener(AURORA_TITLE_LISTS_EVENT, onMoved);
    host.window.addEventListener(AURORA_OWN_LISTS_EVENT, onMoved);
    // Every read-back: a new PC takes the lists, any PC merges them.
    const stopReadBack = bridge.onFirebaseBackupSettingsRestored?.(() =>
        readBack()
    );
    send();
    readBack();
    return () => {
        stopped = true;
        clearInterval(timer);
        host.document.removeEventListener('visibilitychange', onVisibility);
        host.window.removeEventListener(AURORA_HOME_HIDDEN_EVENT, onMoved);
        host.window.removeEventListener(AURORA_TITLE_LISTS_EVENT, onMoved);
        host.window.removeEventListener(AURORA_OWN_LISTS_EVENT, onMoved);
        stopReadBack?.();
    };
}
