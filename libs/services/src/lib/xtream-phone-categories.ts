import type {
    XtreamBackupCategoryType,
    XtreamBackupHiddenCategory,
} from '@iptvnator/shared/interfaces';
import { tellXtreamUserDataEdit } from './xtream-user-data-keys';

/**
 * The categories Hugo hides, or shows by hand, kept in the phone app itself
 * (the mobile app, 4.5; Hugo, 23 Dec 2026 at 03:22: « Tout doit se gérer
 * directement dans l'application »). The phone used to read them in its PC's
 * catalog; without a PC, what his backup said of them was dropped, and every
 * category showed.
 *
 * One key of the page, by account then by type, in the provider's ids. The
 * phone's sealed copy takes it with the rest of the page (`phone-copy.ts`);
 * each choice made here leaves for his backup as a favourite does (5.1).
 */
export const PHONE_CATEGORIES_KEY = 'xtream-phone-categories';

/** `detail.playlistId`: the open lists of that account are read again. */
export const PHONE_CATEGORIES_CHANGED_EVENT = 'aurora-phone-categories-changed';

/**
 * `XTREAM_CATALOG_CHANGED_EVENT` of `xtream-daily-refresh`, kept equal by the
 * spec: the open Home reads its newest titles again. Written here rather than
 * imported, that service stays off the phone's lists.
 */
export const HOME_CATALOG_CHANGED_EVENT = 'aurora-xtream-catalog-changed';

export interface PhoneCategoryChoices {
    readonly hidden: readonly number[];
    /** Of another language, shown while « Show French content only » is on. */
    readonly shownByHand: readonly number[];
}

type AccountChoices = Partial<
    Record<XtreamBackupCategoryType, PhoneCategoryChoices>
>;
type ChoicesStorage = Pick<Storage, 'getItem' | 'setItem'>;

const TYPES: readonly XtreamBackupCategoryType[] = ['live', 'movies', 'series'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/** The provider's ids, each once, in order: the same choices, the same text. */
const idsOf = (value: unknown): number[] =>
    Array.isArray(value)
        ? [
              ...new Set(
                  value.filter(
                      (id): id is number => Number.isSafeInteger(id) && id > 0
                  )
              ),
          ].sort((a, b) => a - b)
        : [];

/** Damaged: nothing left to save in it, read as nothing chosen. */
function readAll(storage: Pick<Storage, 'getItem'>): Record<string, unknown> {
    const raw = storage.getItem(PHONE_CATEGORIES_KEY);
    if (raw === null) return {};
    try {
        const all: unknown = JSON.parse(raw);
        return isRecord(all) ? all : {};
    } catch {
        return {};
    }
}

function choicesIn(
    account: unknown,
    type: XtreamBackupCategoryType
): PhoneCategoryChoices {
    const kept = isRecord(account) ? account[type] : undefined;
    return {
        hidden: idsOf(isRecord(kept) ? kept['hidden'] : undefined),
        shownByHand: idsOf(isRecord(kept) ? kept['shownByHand'] : undefined),
    };
}

function write(
    storage: ChoicesStorage,
    playlistId: string,
    next: (type: XtreamBackupCategoryType) => PhoneCategoryChoices
): void {
    const all = readAll(storage);
    const account: AccountChoices = {};
    for (const type of TYPES) {
        const { hidden, shownByHand } = next(type);
        account[type] = {
            hidden: idsOf(hidden),
            shownByHand: idsOf(shownByHand),
        };
    }
    if (JSON.stringify(all[playlistId]) === JSON.stringify(account)) return;
    storage.setItem(
        PHONE_CATEGORIES_KEY,
        JSON.stringify({ ...all, [playlistId]: account })
    );
    for (const event of [
        PHONE_CATEGORIES_CHANGED_EVENT,
        HOME_CATALOG_CHANGED_EVENT,
    ])
        window.dispatchEvent(
            new CustomEvent(event, { detail: { playlistId } })
        );
}

/** What he chose for a type of an account; never throws. */
export function readPhoneCategories(
    storage: Pick<Storage, 'getItem'>,
    playlistId: string,
    type: XtreamBackupCategoryType
): PhoneCategoryChoices {
    try {
        return choicesIn(readAll(storage)[playlistId], type);
    } catch {
        return { hidden: [], shownByHand: [] };
    }
}

/** His choice in « Gérer les catégories ». Throws when it cannot be kept. */
export function keepPhoneCategories(
    storage: ChoicesStorage,
    playlistId: string,
    type: XtreamBackupCategoryType,
    choices: PhoneCategoryChoices
): void {
    const hidden = () => ({
        [playlistId]: hiddenPhoneCategories(storage, playlistId) ?? [],
    });
    const had = hidden();
    const before = readAll(storage)[playlistId];
    write(storage, playlistId, (each) =>
        each === type ? choices : choicesIn(before, each)
    );
    tellXtreamUserDataEdit({
        key: PHONE_CATEGORIES_KEY,
        before: had,
        after: hidden(),
    });
}

/** The hidden ones for a backup; `null`: never said on this phone. */
export function hiddenPhoneCategories(
    storage: Pick<Storage, 'getItem'>,
    playlistId: string
): XtreamBackupHiddenCategory[] | null {
    const account = readAll(storage)[playlistId];
    if (!isRecord(account)) return null;
    const hidden: XtreamBackupHiddenCategory[] = [];
    for (const categoryType of TYPES)
        for (const xtreamId of choicesIn(account, categoryType).hidden)
            hidden.push({ categoryType, xtreamId });
    return hidden;
}

/**
 * The hidden ones a backup says, in place of the account's; those shown by
 * hand stay, no backup names them. Throws when they cannot be kept.
 */
export function restoreHiddenPhoneCategories(
    storage: ChoicesStorage,
    playlistId: string,
    hidden: readonly XtreamBackupHiddenCategory[]
): void {
    const before = readAll(storage)[playlistId];
    // Nothing to hide, nothing ever chosen: nothing to keep.
    if (hidden.length === 0 && before === undefined) return;
    write(storage, playlistId, (type) => ({
        hidden: hidden
            .filter((category) => category.categoryType === type)
            .map((category) => category.xtreamId),
        shownByHand: choicesIn(before, type).shownByHand,
    }));
}

/** An account that leaves takes its choices with it; never throws. */
export function forgetPhoneCategories(
    storage: ChoicesStorage,
    playlistId: string
): void {
    try {
        const { [playlistId]: gone, ...others } = readAll(storage);
        if (gone !== undefined)
            storage.setItem(PHONE_CATEGORIES_KEY, JSON.stringify(others));
    } catch {
        // A few bytes stay, under an account nobody reads.
    }
}
