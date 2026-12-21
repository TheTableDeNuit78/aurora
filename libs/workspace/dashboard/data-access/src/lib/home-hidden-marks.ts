import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_HOME_HIDDEN_CAP,
    auroraHomeHiddenAdd,
    auroraHomeHiddenMarksOf,
    auroraHomeHiddenRaised,
    auroraHomeHiddenRevoked,
    auroraHomeHiddenSecond,
    auroraHomeHiddenSecondOf,
    auroraHomeHiddenTitle,
    parseAuroraHomeHiddenMark,
    parseAuroraHomeHiddenStore,
    type AuroraHomeHiddenMarks,
} from '@iptvnator/shared/interfaces/aurora-sync';

/**
 * Where « Vider » keeps what it took off the Home page, across launches
 * (C137 b, Hugo, 25 Nov 2026 at 15:52: it hides, the history keeps all).
 *
 * C277 b1 (Hugo, 1 Dec 2026 18:31): a row of an Xtream account is marked by
 * what the PC and its phone share — the account, the provider's id of the
 * title, the second of the view — and the PC's server passes those marks on
 * (`aurora-home-hidden-sync`), so « Retirer de ton accueil » on one leaves
 * the other's Home too. Other rows (M3U, Stalker) keep the device-only mark
 * of before: the row at its date. The same list holds both, so a mark of
 * before still hides its row.
 */
export const DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY =
    AURORA_HOME_HIDDEN_STORAGE_KEY;

/** What the marks read of a history row of the Home page. */
export interface HomeHiddenRow {
    id: string | number;
    type: string;
    playlist_id: string;
    xtream_id?: string | number;
    source?: string;
    viewed_at?: unknown;
}

export interface HomeHiddenMarks {
    /** Device-only marks: one row at its date (C137 b). */
    readonly local: ReadonlySet<string>;
    /**
     * Shared marks: account → title → its value, the last second hidden at
     * its version (C346 a, `auroraHomeHiddenSecondOf`).
     */
    readonly shared: AuroraHomeHiddenMarks;
}

/** A shared mark one « Retirer » raised: what « Annuler » takes back. */
export interface HomeHiddenRaise {
    readonly account: string;
    readonly title: string;
    /** The title's value before (0: none). */
    readonly before: number;
    /** The value « Retirer » wrote. */
    readonly wrote: number;
}

/**
 * What one « Retirer » wrote (C346 a): the marks of this device only it
 * added, and the shared marks it raised.
 */
export interface HomeHiddenUndo {
    readonly local: readonly string[];
    readonly shared: readonly HomeHiddenRaise[];
}

/** Which history row this is, whatever its date. */
export function recentIdentity(item: HomeHiddenRow): unknown[] {
    return [item.source, item.playlist_id, item.type, String(item.id)];
}

/**
 * One history row as it was when « Vider » held or hid it: watched again,
 * it has a new date, and so another key.
 */
export function heldRecentKey(item: HomeHiddenRow): string {
    return JSON.stringify([
        ...recentIdentity(item),
        String(item.viewed_at ?? ''),
    ]);
}

/** The shared mark of this row's view; null: a row of this device only. */
export function sharedHomeHiddenOf(
    item: HomeHiddenRow
): { account: string; title: string; second: number } | null {
    if (item.source !== 'xtream' || !item.playlist_id) return null;
    const title = auroraHomeHiddenTitle(item.type, item.xtream_id);
    const second = auroraHomeHiddenSecond(item.viewed_at);
    return title && second !== null
        ? { account: item.playlist_id, title, second }
        : null;
}

export function readHomeHiddenMarks(
    raw: string | null | undefined
): HomeHiddenMarks {
    const store = parseAuroraHomeHiddenStore(raw);
    const local = new Set<string>();
    for (const mark of store)
        if (!parseAuroraHomeHiddenMark(mark)) local.add(mark);
    return { local, shared: auroraHomeHiddenMarksOf(store) };
}

/** This device's marks; none when its storage cannot be read. */
export function loadHomeHiddenMarks(
    storage: Pick<Storage, 'getItem'> = localStorage
): HomeHiddenMarks {
    try {
        return readHomeHiddenMarks(
            storage.getItem(DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY)
        );
    } catch {
        return readHomeHiddenMarks(null);
    }
}

export function hasHomeHiddenMarks(marks: HomeHiddenMarks): boolean {
    return marks.local.size > 0 || Object.keys(marks.shared).length > 0;
}

/**
 * Off the Home page: a row marked at its date, or a view no later than the
 * last second hidden for its title — watched again after, it comes back, on
 * whichever device it was watched.
 */
export function hidesFromHome(
    item: HomeHiddenRow,
    marks: HomeHiddenMarks
): boolean {
    if (marks.local.size && marks.local.has(heldRecentKey(item))) return true;
    const shared = sharedHomeHiddenOf(item);
    if (!shared) return false;
    const hidden = marks.shared[shared.account]?.[shared.title];
    return (
        hidden !== undefined &&
        shared.second <= auroraHomeHiddenSecondOf(hidden)
    );
}

/** The newest view of each title among the rows. */
function addView(
    views: AuroraHomeHiddenMarks,
    shared: { account: string; title: string; second: number }
): void {
    const titles = (views[shared.account] ??= Object.create(null));
    titles[shared.title] = Math.max(titles[shared.title] ?? 0, shared.second);
}

/**
 * The views raised over what `store` holds — each over its title's value,
 * at its version (`auroraHomeHiddenRaised`) —; a view already hidden is
 * left out.
 */
function raiseViews(
    store: readonly string[],
    views: AuroraHomeHiddenMarks
): { incoming: AuroraHomeHiddenMarks; raises: HomeHiddenRaise[] } {
    const held = auroraHomeHiddenMarksOf(store);
    const incoming: AuroraHomeHiddenMarks = Object.create(null);
    const raises: HomeHiddenRaise[] = [];
    for (const account of Object.keys(views))
        for (const title of Object.keys(views[account])) {
            const before = held[account]?.[title];
            const wrote = auroraHomeHiddenRaised(before, views[account][title]);
            if (wrote === null) continue;
            (incoming[account] ??= Object.create(null))[title] = wrote;
            raises.push({ account, title, before: before ?? 0, wrote });
        }
    return { incoming, raises };
}

/**
 * The list after « Retirer » — written at once (C346 a), so the other
 * device follows within seconds —, and what its « Annuler » takes back.
 * A device-only mark whose row has a new date (watched again) leaves — the
 * old Aurora's « il revient ici dès que tu le relis » —; one whose row is
 * not in the history read stays: it may be past what was read. Shared marks
 * all stay: one only hides views up to its second, and the server would
 * bring it back. The rows still at their date in the history read again
 * get their mark; one watched again meanwhile has a new date, and stays on
 * the Home page.
 */
export function marksAfterHiding(
    raw: string | null | undefined,
    items: readonly HomeHiddenRow[],
    history: readonly HomeHiddenRow[]
): { store: string[]; undo: HomeHiddenUndo } {
    const keyNow = new Map(
        history.map((row) => [
            JSON.stringify(recentIdentity(row)),
            heldRecentKey(row),
        ])
    );
    const atTheirDate = new Set(history.map(heldRecentKey));
    const views: AuroraHomeHiddenMarks = Object.create(null);
    const fresh = new Set<string>();
    for (const item of items) {
        const key = heldRecentKey(item);
        if (!atTheirDate.has(key)) continue;
        const shared = sharedHomeHiddenOf(item);
        if (shared) addView(views, shared);
        else fresh.add(key);
    }
    const before = parseAuroraHomeHiddenStore(raw);
    const { incoming, raises } = raiseViews(before, views);
    const kept = before.filter((mark) => {
        if (parseAuroraHomeHiddenMark(mark)) return true;
        if (fresh.has(mark)) return false;
        let identity: string;
        try {
            identity = JSON.stringify(
                (JSON.parse(mark) as unknown[]).slice(0, 4)
            );
        } catch {
            return false;
        }
        const now = keyNow.get(identity);
        return now === undefined || now === mark;
    });
    const { store } = auroraHomeHiddenAdd(
        [...kept, ...fresh],
        incoming,
        AURORA_HOME_HIDDEN_CAP
    );
    const had = new Set(before);
    return {
        store: store.slice(-AURORA_HOME_HIDDEN_CAP),
        undo: {
            local: [...fresh].filter((mark) => !had.has(mark)),
            shared: raises,
        },
    };
}

/**
 * « Annuler » (C346 a): the device-only marks its « Retirer » added leave;
 * each shared mark it raised, still the title's value, gives way to the
 * next version hiding only what was hidden before — greater, so the other
 * device takes it too and shows the titles again. A mark the other device
 * raised since stays: its « Retirer » came after.
 */
export function marksAfterUndo(
    raw: string | null | undefined,
    undo: HomeHiddenUndo
): string[] {
    const added = new Set(undo.local);
    const store = parseAuroraHomeHiddenStore(raw).filter(
        (mark) => !added.has(mark)
    );
    const held = auroraHomeHiddenMarksOf(store);
    const incoming: AuroraHomeHiddenMarks = Object.create(null);
    for (const { account, title, before, wrote } of undo.shared) {
        if (held[account]?.[title] !== wrote) continue;
        (incoming[account] ??= Object.create(null))[title] =
            auroraHomeHiddenRevoked(wrote, before);
    }
    const { store: next } = auroraHomeHiddenAdd(
        store,
        incoming,
        AURORA_HOME_HIDDEN_CAP
    );
    return next.slice(-AURORA_HOME_HIDDEN_CAP);
}

/**
 * The marks of before whose Xtream row is still at its date, made shared:
 * they hide the same view, and now on the other device too (« On the
 * Hunt », taken off the phone's Home on 1 Dec 2026 at 14:44, stayed on the
 * PC's) — over a title's value at its version, so one « Annuler » undid
 * (C346 a) hides it again. Null: nothing to share.
 */
export function sharedFromOldMarks(
    raw: string | null | undefined,
    history: readonly HomeHiddenRow[]
): string[] | null {
    const store = parseAuroraHomeHiddenStore(raw);
    const rowAt = new Map<string, HomeHiddenRow>();
    for (const row of history) rowAt.set(heldRecentKey(row), row);
    const views: AuroraHomeHiddenMarks = Object.create(null);
    const shared = new Set<string>();
    for (const mark of store) {
        const row = rowAt.get(mark);
        const view = row ? sharedHomeHiddenOf(row) : null;
        if (!view || parseAuroraHomeHiddenMark(mark)) continue;
        shared.add(mark);
        addView(views, view);
    }
    if (!shared.size) return null;
    const { incoming } = raiseViews(store, views);
    const { store: next } = auroraHomeHiddenAdd(
        store.filter((mark) => !shared.has(mark)),
        incoming,
        AURORA_HOME_HIDDEN_CAP
    );
    return next.slice(-AURORA_HOME_HIDDEN_CAP);
}

/**
 * Saves the list, then says so on this device: its Home reads it again, and
 * the phone's sync sends it at once. Throws when it cannot be saved.
 */
export function saveHomeHiddenMarks(
    store: readonly string[],
    storage: Pick<Storage, 'setItem'> = localStorage,
    target: Pick<Window, 'dispatchEvent'> = window
): HomeHiddenMarks {
    const raw = JSON.stringify(store);
    storage.setItem(DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY, raw);
    target.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
    return readHomeHiddenMarks(raw);
}

/** `sharedFromOldMarks` on this device's list; null when nothing moved. */
export function shareOldHomeHiddenMarks(
    history: readonly HomeHiddenRow[],
    storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
    target: Pick<Window, 'dispatchEvent'> = window
): HomeHiddenMarks | null {
    try {
        const next = sharedFromOldMarks(
            storage.getItem(DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY),
            history
        );
        return next ? saveHomeHiddenMarks(next, storage, target) : null;
    } catch {
        // Not saved: the marks of before keep hiding here, as before.
        return null;
    }
}

/**
 * Calls `changed` with this device's marks each time they moved — a sync
 * brought the other device's, or a hide here. Answers the stop.
 */
export function observeHomeHiddenMarks(
    target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
    changed: (marks: HomeHiddenMarks) => void,
    storage: Pick<Storage, 'getItem'> = localStorage
): () => void {
    const onChange = () => changed(loadHomeHiddenMarks(storage));
    target.addEventListener(AURORA_HOME_HIDDEN_EVENT, onChange);
    return () => target.removeEventListener(AURORA_HOME_HIDDEN_EVENT, onChange);
}
