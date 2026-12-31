/**
 * What Hugo did on the phone, waiting to leave for his Firebase backup (the
 * mobile app, 5.1): a favourite, a title watched, a place in a film, a
 * category hidden or shown again, one of his lists. The phone's
 * `backup_outbox`: one mark per title, the last gesture alone, kept from one
 * start to the next until Firebase has it.
 *
 * - An absence is not a deletion: only a write that takes titles off, and adds
 *   none, deletes. The 51st title watched falls off the phone's list when
 *   another one comes; it stays on the PC.
 * - A category is never deleted: shown again, it is said so, as on the PC.
 * - A list (`phone-lists`) is one mark, whatever changed in it: it leaves
 *   joined with the one there (`phone-send-lists`).
 * - The marks are those of one backup (`owner`); connected to another, they go.
 *   Never connected, nothing is noted: what was taken off the phone before
 *   that is not to leave the PC too.
 * - The favourites added here keep their date apart: the phone's list has
 *   none, and without it one taken off on the PC would stay here for ever.
 */
import {
    XTREAM_USER_DATA_KEYS,
    type XtreamUserDataEdit,
} from '@iptvnator/services';
import { PHONE_CATEGORIES_KEY } from '@iptvnator/services/xtream-phone-categories';
import type { PhoneMarkKind } from '@iptvnator/shared/firebase-backup/phone';
import type { PlaylistBackupEntry } from '@iptvnator/shared/interfaces';
import { timeOf } from './phone-dates';

const STORAGE_KEY = 'aurora:phone-firebase-gestures';

/**
 * Whose backup these gestures are for. Typed again after a password changed on
 * a PC, the same address may have other capitals, or a « / » at its end.
 */
export const gesturesOwner = (project: {
    readonly email: string;
    readonly databaseUrl: string;
}): string =>
    JSON.stringify([
        project.email.trim().toLowerCase(),
        project.databaseUrl.trim().replace(/\/+$/, '').toLowerCase(),
    ]);

/** A title of an account of this phone; or one of his lists, of no account. */
export interface PhoneTitle {
    readonly kind: PhoneMarkKind | 'list';
    /** Of a list, `''`, and so is its `type`. */
    readonly playlistId: string;
    /**
     * `live`, `movie` or `series`; of a place in a film, `vod` or `episode`;
     * of a category, `live`, `movies` or `series`.
     */
    readonly type: string;
    /** Of a list, its name (`homeHidden`). */
    readonly id: string;
}

export interface PhoneGesture extends PhoneTitle {
    readonly key: string;
    readonly op: 'put' | 'delete';
    readonly changedAt: number;
    readonly seq: number;
}

/** A title, and when it changed, by this phone's clock. */
export type PhoneTitleAt = PhoneTitle & { readonly at: number };

type Note = PhoneTitleAt & { readonly op: PhoneGesture['op'] };

interface Kept {
    readonly owner: string;
    /** The last one given: never given twice. */
    seq: number;
    readonly marks: Record<string, PhoneGesture>;
    /** Of the favourites added on this phone, by `titleKey`. */
    readonly addedAt: Record<string, number>;
}

const titleKey = ({ kind, playlistId, type, id }: PhoneTitle): string =>
    JSON.stringify([kind, playlistId, type, id]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

function readKept(owner: string): Kept {
    const none: Kept = { owner, seq: 0, marks: {}, addedAt: {} };
    try {
        const kept: unknown = JSON.parse(
            localStorage.getItem(STORAGE_KEY) ?? 'null'
        );
        return isRecord(kept) &&
            kept['owner'] === owner &&
            typeof kept['seq'] === 'number' &&
            isRecord(kept['marks']) &&
            isRecord(kept['addedAt'])
            ? (kept as unknown as Kept)
            : none;
    } catch {
        return none;
    }
}

/** False when the phone has no room left: the next reading finds it again. */
function keep(kept: Kept): boolean {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
        return true;
    } catch {
        return false;
    }
}

/** What the lists hold: a title, and what tells it has changed. */
interface Listed {
    readonly title: Omit<PhoneTitle, 'kind' | 'playlistId'>;
    readonly date: unknown;
}

function typedKey(value: unknown): Listed['title'] | null {
    // A bare number is an older build's: what it names is not known here.
    const found = /^(live|movie|series):([1-9]\d*)$/.exec(String(value));
    return found && { type: found[1], id: found[2] };
}

const LISTS: Readonly<
    Record<
        string,
        {
            readonly kind: PhoneMarkKind;
            readonly read: (item: unknown) => Listed | null;
        }
    >
> = {
    [XTREAM_USER_DATA_KEYS.favorites]: {
        kind: 'favorite',
        read: (item) => {
            const title = typedKey(item);
            return title && { title, date: undefined };
        },
    },
    [XTREAM_USER_DATA_KEYS.recentItems]: {
        kind: 'recent',
        read: (item) => {
            if (!isRecord(item)) return null;
            const title = typedKey(item['id']);
            return title && { title, date: item['viewedAt'] };
        },
    },
    [XTREAM_USER_DATA_KEYS.playbackPositions]: {
        kind: 'position',
        read: (item) => {
            if (!isRecord(item)) return null;
            const id = item['contentXtreamId'];
            const type = item['contentType'];
            return (type === 'vod' || type === 'episode') &&
                Number.isSafeInteger(id)
                ? { title: { type, id: String(id) }, date: item['updatedAt'] }
                : null;
        },
    },
    [PHONE_CATEGORIES_KEY]: {
        kind: 'category',
        read: (item) => {
            if (!isRecord(item)) return null;
            const title = {
                type: String(item['categoryType']),
                id: String(item['xtreamId']),
            };
            return { title, date: undefined };
        },
    },
};

/** What a write did, title by title; `now` dates what has no date of its own. */
export function notesOf(
    { key, before, after }: XtreamUserDataEdit,
    now: number
): Note[] {
    if (!Object.prototype.hasOwnProperty.call(LISTS, key)) return [];
    const { kind, read } = LISTS[key];
    const notes: Note[] = [];
    const listed = (list: unknown): Map<string, Listed> => {
        const titles = new Map<string, Listed>();
        for (const item of Array.isArray(list) ? list : []) {
            const one = read(item);
            if (one) titles.set(`${one.title.type}/${one.title.id}`, one);
        }
        return titles;
    };
    const accounts = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const playlistId of accounts) {
        const [had, has] = [before[playlistId], after[playlistId]].map(listed);
        const put = [...has].filter(
            ([name, { date }]) => !had.has(name) || had.get(name)?.date !== date
        );
        for (const [, { title, date }] of put)
            notes.push({
                kind,
                playlistId,
                ...title,
                op: 'put',
                at: timeOf(date) ?? now,
            });
        const shown = kind === 'category';
        if (put.length > 0 && !shown) continue;
        for (const [name, { title }] of had)
            if (!has.has(name))
                notes.push({
                    kind,
                    playlistId,
                    ...title,
                    op: shown ? 'put' : 'delete',
                    at: now,
                });
    }
    return notes;
}

/** Written again and again while a film plays: sent 30 s apart at most. */
export const isPlace = ({ key }: Pick<XtreamUserDataEdit, 'key'>): boolean =>
    key === XTREAM_USER_DATA_KEYS.playbackPositions;

/** Whether there is something new to send. */
export function noteGestures(
    owner: string,
    edit: XtreamUserDataEdit,
    now: number
): boolean {
    const notes = notesOf(edit, now);
    if (notes.length === 0) return false;
    const kept = readKept(owner);
    for (const note of notes) {
        mark(kept, note);
        if (note.kind !== 'favorite') continue;
        if (note.op === 'put') kept.addedAt[titleKey(note)] = note.at;
        else delete kept.addedAt[titleKey(note)];
    }
    return keep(kept);
}

/** These lists changed here, or say more than the backup's (`phone-lists`). */
export function noteLists(
    owner: string,
    names: readonly string[],
    now: number
): boolean {
    if (names.length === 0) return false;
    const kept = readKept(owner);
    for (const id of names)
        mark(kept, {
            kind: 'list',
            playlistId: '',
            type: '',
            id,
            op: 'put',
            at: now,
        });
    return keep(kept);
}

/**
 * What the last reading found newer here than in Firebase, or not there at
 * all. A gesture already waiting says the same, or something newer.
 */
export function noteLater(
    owner: string,
    titles: readonly PhoneTitleAt[]
): boolean {
    const kept = readKept(owner);
    const missing = titles.filter((title) => !(titleKey(title) in kept.marks));
    if (missing.length === 0) return false;
    for (const title of missing) mark(kept, { ...title, op: 'put' });
    return keep(kept);
}

function mark(kept: Kept, { at, op, ...title }: Note): void {
    const { kind, playlistId, type, id } = title;
    const key = titleKey(title);
    kept.seq += 1;
    kept.marks[key] = {
        key,
        kind,
        playlistId,
        type,
        id,
        op,
        changedAt: at,
        seq: kept.seq,
    };
}

/** The oldest first. */
export function waitingGestures(owner: string): PhoneGesture[] {
    return Object.values(readKept(owner).marks).sort((a, b) => a.seq - b.seq);
}

/** Each only if no newer gesture came meanwhile for the same title. */
export function clearGestures(
    owner: string,
    gestures: readonly Pick<PhoneGesture, 'key' | 'seq'>[]
): void {
    if (gestures.length === 0) return;
    const kept = readKept(owner);
    for (const { key, seq } of gestures)
        if (kept.marks[key]?.seq === seq) delete kept.marks[key];
    keep(kept);
}

/** The favourites' own dates, for those the phone's list does not date. */
export function datedFavorites(
    owner: string,
    entries: readonly PlaylistBackupEntry[]
): PlaylistBackupEntry[] {
    const { addedAt } = readKept(owner);
    if (Object.keys(addedAt).length === 0) return [...entries];
    return entries.map((entry) => {
        if (entry.portalType !== 'xtream') return entry;
        const favorites = entry.userState.favorites.map((item) => {
            const at =
                addedAt[
                    titleKey({
                        kind: 'favorite',
                        playlistId: entry.exportedId,
                        type: item.contentType,
                        id: String(item.xtreamId),
                    })
                ];
            return at !== undefined && at > (timeOf(item.addedAt) ?? 0)
                ? { ...item, addedAt: new Date(at).toISOString() }
                : item;
        });
        return { ...entry, userState: { ...entry.userState, favorites } };
    });
}

/** Of favourites the phone never dated, once Firebase says since when. */
export function dateFavorites(
    owner: string,
    titles: readonly PhoneTitleAt[]
): void {
    if (titles.length === 0) return;
    const kept = readKept(owner);
    for (const { at, ...title } of titles) kept.addedAt[titleKey(title)] = at;
    keep(kept);
}

/** « Se déconnecter »: what he does from now on is this phone's alone. */
export function forgetGestures(): void {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {
        // A storage that refuses keeps nothing either.
    }
}
