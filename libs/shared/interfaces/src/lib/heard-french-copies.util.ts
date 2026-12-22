import {
    categoryLanguageCode,
    isForeignLanguageCategory,
    titleLanguageLabel,
} from './content-language.util';
import {
    heardAsFrench,
    heardFrenchKey,
    isFrenchAudioLanguage,
    titleTwinKey,
    type HeardFrenchEntry,
} from './french-audio.util';
import { releaseTagYear } from './title-normalization.util';

/**
 * A title heard in French that also has its French copy (Hugo, 20 Dec 2026 at
 * 01:16 to 01:25: « NL ou tout autre langue », « fait tout ton plan »): with
 * "Show French content only" on, « NL - Heat (1995) » under « Aussi en
 * français » beside « FR - Heat (1995) » is the same film twice — 60 of his
 * 740 titles heard. Only the French copy is listed then. 102 more have theirs
 * under its French name: « AR - An Easy Girl (2019) » beside « FR - Une fille
 * facile (2019) »; TMDB's number, kept for the cards' names, tells them.
 *
 * Written per account with the copies' own names, so whoever leaves a title
 * out first sees that one of its copies is there and shown: the copy gone, or
 * its category hidden by Hugo, the heard title is back at once. Favorites,
 * history and « Reprendre » never ask: they keep the title he chose.
 *
 * Two titles heard that are one film, without a French copy — « AR - … » and
 * « NF - The Masked Scammer (2022) » —, were listed twice, both labelled
 * « FR »: 25 films of his base (3R-DEUX-COPIES-ETRANGERES-EN-FRANCAIS-F4).
 * Each also names the heard ones that go before it.
 */
export const HEARD_FRENCH_COPIES_PREFIX = 'aurora:heard-french-copies:';

/** One heard title (`movie:<xtreamId>`), and its French copies. */
export interface HeardFrenchCopies {
    /** The heard title, as it was named. */
    readonly n: string;
    /** Each copy: its xtream id and its name. */
    readonly c: readonly (readonly [number, string])[];
    /**
     * The other titles heard that are the same one and go before it: while
     * one is listed, and still heard in French, this one is not. Absent: none.
     */
    readonly h?: readonly (readonly [number, string])[];
}

/** What the rule reads of a catalog row. */
export interface HeardFrenchCopyRow {
    readonly type: string;
    readonly xtreamId: number;
    readonly title: string;
    readonly categoryName: string;
}

/** Subtitled in French is not heard in French: such a copy replaces nothing. */
const SUBTITLED = /VOST|SUBFRENCH|(?<!\p{L})SUB(?:S|BED|TITLES?)?(?!\p{L})/iu;

/**
 * Does the provider file this title as French sound? By its own tag, else,
 * with none, by its category. « BE - » or « CH - » does not say which of the
 * country's languages: no.
 */
function filedAsFrench(title: string, categoryIsFrench: boolean): boolean {
    if (SUBTITLED.test(title)) return false;
    const { language } = titleLanguageLabel(title);
    return language === null
        ? categoryIsFrench
        : isFrenchAudioLanguage(language);
}

/** TMDB's number of a name of the catalog, when the cards' search found it. */
export type TmdbIdOfTitle = (
    type: 'movie' | 'series',
    title: string
) => number | undefined;

/**
 * What makes two titles the same one, each with the years it lets apart: the
 * name (`titleTwinKey`) in no other year — one name may be two films —, and
 * TMDB's number, whose two releases may be a year apart.
 */
function samenessOf(
    type: 'movie' | 'series',
    title: string,
    tmdbIdOf: TmdbIdOfTitle
): { name: string; yearsApart: number }[] {
    const twin = titleTwinKey(title);
    const tmdbId = tmdbIdOf(type, title);
    return [
        ...(twin ? [{ name: `${type}:${twin}`, yearsApart: 0 }] : []),
        ...(tmdbId ? [{ name: `${type}#${tmdbId}`, yearsApart: 1 }] : []),
    ];
}

interface HeardTitle {
    readonly key: string;
    readonly xtreamId: number;
    readonly title: string;
    readonly year: number | null;
    readonly yearsApart: number;
    /** Its sound was read, not only told by its name. */
    readonly sure: boolean;
}

/**
 * Are two titles heard the same one, under a name or a number they share?
 * Stricter than beside a French copy: a name without a year never joins one
 * with a year — « NL - Heat » would tie the films of 1986 and 1995.
 */
function sameHeardTitle(a: HeardTitle, b: HeardTitle): boolean {
    if (a.year === null || b.year === null)
        return a.yearsApart > 0 || a.year === b.year;
    return Math.abs(a.year - b.year) <= a.yearsApart;
}

/**
 * The titles heard that are one film, told to each but the first: the one
 * whose French sound was read, then the provider's oldest. The first stays.
 */
function heardTwins(
    sameOnes: Iterable<readonly HeardTitle[]>
): Map<string, Map<number, string>> {
    const before = new Map<string, Map<number, string>>();
    for (const titles of sameOnes) {
        if (titles.length < 2) continue;
        const ranked = [...titles].sort(
            (a, b) => Number(b.sure) - Number(a.sure) || a.xtreamId - b.xtreamId
        );
        ranked.forEach((title, rank) => {
            for (const first of ranked.slice(0, rank)) {
                if (!sameHeardTitle(first, title)) continue;
                const told = before.get(title.key) ?? new Map();
                told.set(first.xtreamId, first.title);
                before.set(title.key, told);
            }
        });
    }
    return before;
}

/**
 * Each title heard in French that has French copies in the same account: the
 * same kind, and the same name or TMDB's number (`samenessOf`); and the
 * other titles heard that go before it (`heardTwins`).
 */
export function heardFrenchCopies(
    rows: readonly HeardFrenchCopyRow[],
    heard: Readonly<Record<string, HeardFrenchEntry>>,
    tmdbIdOf: TmdbIdOfTitle = () => undefined
): Record<string, HeardFrenchCopies> {
    const wanted = new Map<string, HeardTitle[]>();
    /** Each heard title's name, and its copies by their xtream id. */
    const found = new Map<string, { n: string; c: Map<number, string> }>();
    for (const row of rows) {
        if (row.type !== 'movie' && row.type !== 'series') continue;
        const key = heardFrenchKey(row.type, row.xtreamId);
        const entry = heard[key];
        if (!entry || entry.n !== row.title || !heardAsFrench(entry)) continue;
        if (found.has(key)) continue;
        found.set(key, { n: row.title, c: new Map() });
        const year = releaseTagYear(row.title);
        for (const { name, yearsApart } of samenessOf(
            row.type,
            row.title,
            tmdbIdOf
        )) {
            const same = wanted.get(name) ?? [];
            same.push({
                key,
                xtreamId: row.xtreamId,
                title: row.title,
                year,
                yearsApart,
                sure: entry.v === 'french',
            });
            wanted.set(name, same);
        }
    }
    if (wanted.size === 0) return {};

    const categories = new Map<string, { shown: boolean; french: boolean }>();
    const categoryOf = (name: string) => {
        let known = categories.get(name);
        if (!known) {
            const shown =
                !isForeignLanguageCategory(name) && !SUBTITLED.test(name);
            known = {
                shown,
                french:
                    shown && isFrenchAudioLanguage(categoryLanguageCode(name)),
            };
            categories.set(name, known);
        }
        return known;
    };
    for (const row of rows) {
        if (row.type !== 'movie' && row.type !== 'series') continue;
        const category = categoryOf(row.categoryName);
        if (!category.shown || !filedAsFrench(row.title, category.french))
            continue;
        const year = releaseTagYear(row.title);
        const own = heardFrenchKey(row.type, row.xtreamId);
        for (const { name } of samenessOf(row.type, row.title, tmdbIdOf)) {
            for (const title of wanted.get(name) ?? []) {
                const apart =
                    title.year === null || year === null
                        ? 0
                        : Math.abs(title.year - year);
                if (apart > title.yearsApart || title.key === own) continue;
                found.get(title.key)?.c.set(row.xtreamId, row.title);
            }
        }
    }

    const twins = heardTwins(wanted.values());
    const copies: Record<string, HeardFrenchCopies> = {};
    for (const [key, { n, c }] of found) {
        const h = twins.get(key);
        if (c.size > 0 || h)
            copies[key] = { n, c: [...c], ...(h ? { h: [...h] } : {}) };
    }
    return copies;
}

/** The row as `heardFrenchCopies` gave it; anything unreadable is dropped. */
export function parseHeardFrenchCopies(
    raw: string | null | undefined
): Record<string, HeardFrenchCopies> {
    const copies: Record<string, HeardFrenchCopies> = {};
    let value: unknown;
    try {
        value = raw ? JSON.parse(raw) : null;
    } catch {
        return copies;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return copies;
    for (const [key, entry] of Object.entries(
        value as Record<string, unknown>
    )) {
        const { n, c, h } = (entry ?? {}) as Record<string, unknown>;
        if (!/^(?:movie|series):\d+$/.test(key) || typeof n !== 'string')
            continue;
        if (!Array.isArray(c)) continue;
        const kept = namedIds(c);
        const twins = Array.isArray(h) ? namedIds(h) : [];
        if (kept.length > 0 || twins.length > 0)
            copies[key] = {
                n,
                c: kept,
                ...(twins.length > 0 ? { h: twins } : {}),
            };
    }
    return copies;
}

const namedIds = (values: readonly unknown[]): [number, string][] =>
    values.filter(
        (value): value is [number, string] =>
            Array.isArray(value) &&
            Number.isSafeInteger(value[0]) &&
            typeof value[1] === 'string'
    );
