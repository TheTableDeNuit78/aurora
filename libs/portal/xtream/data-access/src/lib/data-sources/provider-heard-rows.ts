import {
    allSteps,
    ALSO_IN_FRENCH_CATEGORY_IDS,
    ALSO_IN_FRENCH_CATEGORY_NAME,
    HEARD_FRENCH_PREFIX,
    heardAsFrench,
    heardFrenchCopiesSteps,
    heardFrenchKey,
    isAlsoInFrenchCategory,
    parseHeardFrench,
    PHONE_LISTENED_PREFIX,
    phoneApp,
    ROWS_A_STEP,
    type HeardFrenchEntry,
    type Steps,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import {
    frenchOnlyCategories,
    frenchOnlyStreamsSteps,
    markShownByHand,
    type LanguageCategory,
    type LanguageRow,
} from './french-only-rows';
import type { ProviderCategoryChoices } from './provider-category-choices';

/**
 * The titles Hugo's PCs heard in French, on the provider's own lists (the
 * mobile app, 4.7; Hugo, 25 Nov 2026 at 16:15: « je ne veux pas cacher un film
 * en fr »). The app reads in his Firebase backup what the PCs found
 * (`phone-heard.ts`, apps/web), and what it heard itself since (4.8,
 * `provider-listening`) joins it, kept in the page under the PC's own row.
 * Listed as the PC's database lists them
 * (`content-language-filter.ts`): under « Aussi en français » when their
 * category is hidden for its language, in their own otherwise, and not at all
 * beside their French copy.
 */
type HeardType = keyof typeof HEARD_CATEGORY;

const HEARD_CATEGORY = {
    movie: ALSO_IN_FRENCH_CATEGORY_IDS.movies,
    series: ALSO_IN_FRENCH_CATEGORY_IDS.series,
} as const;

/** What was heard of one type of an account. */
export interface ProviderHeard {
    readonly type: HeardType;
    /** Another reading, another text: what was made under this one is over. */
    readonly key: string;
    /** By the provider's id. */
    readonly titles: ReadonlyMap<number, HeardFrenchEntry>;
}

interface KeptRow {
    readonly raw: string;
    readonly movie: ProviderHeard | null;
    readonly series: ProviderHeard | null;
}

/** Each account's row as last read: 740 titles are parsed once. */
const keptRows = new Map<string, KeptRow>();

/** `null`: not the phone app, channels, or nothing heard in French. */
export function providerHeard(
    playlistId: string,
    type: string
): ProviderHeard | null {
    if (type === 'live' || !phoneApp()) return null;
    let raw: string | null;
    try {
        raw = localStorage.getItem(`${HEARD_FRENCH_PREFIX}${playlistId}`);
    } catch {
        return null;
    }
    if (!raw) return null;
    let kept = keptRows.get(playlistId);
    if (kept?.raw !== raw) {
        kept = {
            raw,
            movie: heardOf(raw, 'movie'),
            series: heardOf(raw, 'series'),
        };
        keptRows.set(playlistId, kept);
    }
    return type === 'series' ? kept.series : kept.movie;
}

/** An account that leaves: what his PCs heard in it, and what this phone did. */
export function forgetHeardTitles(playlistId: string): void {
    for (const heard of [HEARD_FRENCH_PREFIX, PHONE_LISTENED_PREFIX])
        localStorage.removeItem(`${heard}${playlistId}`);
}

function heardOf(raw: string, type: HeardType): ProviderHeard | null {
    const titles = new Map<number, HeardFrenchEntry>();
    let latest = 0;
    let ids = 0;
    for (const [key, entry] of Object.entries(parseHeardFrench(raw))) {
        const [heardType, id] = key.split(':');
        if (heardType !== type || !heardAsFrench(entry)) continue;
        titles.set(Number(id), entry);
        latest = Math.max(latest, entry.t);
        ids += Number(id);
    }
    if (titles.size === 0) return null;
    return { type, key: `${titles.size}:${latest}:${ids}`, titles };
}

type ProviderRow = LanguageRow & {
    readonly xtream_id?: unknown;
    readonly stream_id?: unknown;
    readonly series_id?: unknown;
};

const idOf = (row: ProviderRow): number =>
    Number(row.xtream_id ?? row.stream_id ?? row.series_id);
const titleOf = (row: LanguageRow): string => row.title ?? row.name ?? '';

const NONE: ReadonlyMap<never, never> = new Map<never, never>();

/** Per list, what was found in it, and under which choices. */
const foundIn = new WeakMap<
    readonly LanguageRow[],
    { readonly under: string; readonly rows: ReadonlyMap<object, object> }
>();

/**
 * The rows « Show French content only » would take out, and that were heard in
 * French: each with the row to list in its place — itself, or a copy of it
 * under « Aussi en français ». Read once per list: `rows` is the session's own
 * array, and finding the French copies reads the name of every French title.
 */
export function heardRows<T extends LanguageRow>(
    rows: readonly T[],
    categories: readonly LanguageCategory[],
    choices: ProviderCategoryChoices
): ReadonlyMap<T, T> {
    return allSteps(heardRowsSteps(rows, categories, choices));
}

/** `heardRows`, a few rows at a step: what each search found is a new list. */
export function* heardRowsSteps<T extends LanguageRow>(
    rows: readonly T[],
    categories: readonly LanguageCategory[],
    { heard, hidden, key, shownByHand }: ProviderCategoryChoices
): Steps<ReadonlyMap<T, T>> {
    if (!heard) return NONE;
    // The search asks without the hidden ones (`providerRowsUnderBox`).
    const under = [key, hidden.size, categories.length].join('|');
    const before = foundIn.get(rows);
    if (before?.under === under) return before.rows as ReadonlyMap<T, T>;

    const isHidden = (row: T) => hidden.has(Number(row.category_id));
    const byHand = (row: T) => shownByHand.has(Number(row.category_id));
    const left = (some: T[]): Steps<T[]> =>
        frenchOnlyStreamsSteps(some, categories, true, byHand);
    const wasHeard: T[] = [];
    let read = 0;
    for (const row of rows) {
        if (++read % ROWS_A_STEP === 0) yield;
        const entry = heard.titles.get(idOf(row));
        if (entry && entry.n === titleOf(row) && !isHidden(row))
            wasHeard.push(row);
    }
    const there = new Set(yield* left(wasHeard));
    const found = new Map<T, T>();
    const leaving = wasHeard.filter((row) => !there.has(row));
    if (leaving.length > 0) {
        const listed = yield* left(rows.filter((row) => !isHidden(row)));
        const besideACopy = yield* copiesOf(
            heard,
            [...listed, ...leaving],
            categories
        );
        const shown = new Set(frenchOnlyCategories([...categories], true));
        const foreign = new Set(
            categories
                .filter((category) => !shown.has(category))
                .map((category) => Number(category.category_id ?? category.id))
        );
        for (const row of leaving) {
            if (besideACopy.has(idOf(row))) continue;
            const inItsPlace = foreign.has(Number(row.category_id))
                ? { ...row, category_id: HEARD_CATEGORY[heard.type] }
                : row;
            // The screens' own pass leaves it.
            markShownByHand(inItsPlace);
            found.set(row, inItsPlace);
        }
    }
    foundIn.set(rows, { under, rows: found });
    return found;
}

/** The titles heard whose French copy is listed, or another of them first. */
function* copiesOf(
    { titles, type }: ProviderHeard,
    rows: readonly LanguageRow[],
    categories: readonly LanguageCategory[]
): Steps<ReadonlySet<number>> {
    const names = new Map(
        categories.map((category) => [
            Number(category.category_id ?? category.id),
            category.category_name ?? category.name ?? '',
        ])
    );
    const heard: Record<string, HeardFrenchEntry> = {};
    for (const [id, entry] of titles) heard[heardFrenchKey(type, id)] = entry;
    const copies = yield* heardFrenchCopiesSteps(
        rows.map((row) => ({
            type,
            xtreamId: idOf(row),
            title: titleOf(row),
            categoryName: names.get(Number(row.category_id)) ?? '',
        })),
        heard
    );
    return new Set(Object.keys(copies).map((key) => Number(key.split(':')[1])));
}

/**
 * « Aussi en français », first of the categories, when a title is under it;
 * `rows`: the type's own, `undefined` before they came — it is then there as
 * soon as something was heard.
 */
export function alsoInFrenchCategory(
    rows: readonly LanguageRow[] | undefined,
    categories: readonly LanguageCategory[],
    choices: ProviderCategoryChoices
): XtreamCategory | null {
    const { heard } = choices;
    if (!heard) return null;
    if (rows) {
        const listed = [...heardRows(rows, categories, choices).values()];
        if (
            !listed.some((row) =>
                isAlsoInFrenchCategory(heard.type, row.category_id)
            )
        )
            return null;
    }
    return {
        category_id: String(HEARD_CATEGORY[heard.type]),
        category_name: ALSO_IN_FRENCH_CATEGORY_NAME,
        parent_id: 0,
    };
}
