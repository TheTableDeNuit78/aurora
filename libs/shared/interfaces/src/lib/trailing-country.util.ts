/**
 * The country at the end of a channel's name (« TF1 (BE) »), written only
 * where it tells two channels of the account apart, and then in full in the
 * app's language (« TF1 (Belgique) ») — the old Aurora's D798
 * (`src/shared/langue.ts:542-628`, `notes/ecrans-ancien/direct.md:205`):
 * Hugo, 24 Oct 2026 at 02:09, « est-ce que on peut le supprimer dans tous
 * les titres ». On his catalogue, 9 channels out of the 33 that end with a
 * country kept it.
 *
 * Adapted to IPTVnator: a screen gives the account's names once (Direct has
 * all its channels, `liveRootContent`; Films and Series their titles), the
 * set of names they tell apart is worked out from them, and each tile, row,
 * card or title reads it. Old Aurora did it on the titles of films and
 * series too (« Love Island (US) (2019) », `titreSansPays`). A screen given
 * no account (the favourites of several accounts, a playlist) keeps every
 * name as the provider wrote it.
 */

/** « (BE) » at the end, a year after it at most (« (US) (2019) »). */
const TRAILING_COUNTRY =
    /\s\(([A-Z]{2})\)(?=(?:\s*[([]\s*(?:19|20)\d{2}\s*[)\]])?\s*$)/u;

/**
 * Two capitals in brackets that name no country: « (TV) », « (AD) » the
 * audio description, « (EU) », « (UN) »… (the old `CODES_NEUTRES`).
 */
const NOT_A_COUNTRY: ReadonlySet<string> = new Set([
    'TV',
    'NF',
    'AD',
    'EU',
    'UN',
    'EZ',
    'QO',
    'XA',
    'XB',
    'ZZ',
]);

/**
 * The ES2020 `Intl.DisplayNames`, typed here: the web app compiles with the
 * ES2018 library (as `country-short-name.ts` does).
 */
interface RegionNames {
    of(code: string): string | undefined;
}
const DisplayNamesCtor = (
    Intl as unknown as {
        DisplayNames?: new (
            locales: string[],
            options: { type: 'region'; fallback: 'none' }
        ) => RegionNames;
    }
).DisplayNames;

const regionNamesByLanguage = new Map<string, RegionNames | null>();

function regionNamesIn(language: string): RegionNames | null {
    if (!regionNamesByLanguage.has(language)) {
        let names: RegionNames | null;
        try {
            names = DisplayNamesCtor
                ? new DisplayNamesCtor([language], {
                      type: 'region',
                      fallback: 'none',
                  })
                : null;
        } catch {
            // A language tag this engine refuses: English names below.
            names = null;
        }
        regionNamesByLanguage.set(language, names);
    }
    return regionNamesByLanguage.get(language) ?? null;
}

/**
 * A country's name per language and code, asked once: an account's names
 * close with a few codes, again and again (676 codes per language at most).
 */
const countryNames = new Map<string, string | null>();

function countryName(code: string, language: string): string | null {
    const key = `${language}|${code}`;
    let name = countryNames.get(key);
    if (name === undefined) {
        name = lookUpCountryName(code, language);
        countryNames.set(key, name);
    }
    return name;
}

function lookUpCountryName(code: string, language: string): string | null {
    for (const names of [regionNamesIn(language), regionNamesIn('en')]) {
        try {
            const name = names?.of(code);
            if (name) return name;
        } catch {
            // Not a region code for this engine: try the next.
        }
    }
    return null;
}

export interface ChannelTrailingCountry {
    /** The name before « (BE) », without the space. */
    readonly before: string;
    /** What follows it: nothing, or a year (« (2019) »). */
    readonly after: string;
    readonly code: string;
}

/** The country a name ends with, when Unicode knows it as one. */
export function channelTrailingCountry(
    name: string
): ChannelTrailingCountry | null {
    const match = TRAILING_COUNTRY.exec(name);
    const code = match?.[1];
    if (!match || !code || NOT_A_COUNTRY.has(code)) return null;
    const before = name.slice(0, match.index);
    if (!before.trim() || !countryName(code, 'en')) return null;
    return { before, after: name.slice(match.index + match[0].length), code };
}

/**
 * Printable ASCII that folds by its case alone: all but « ^ » and « ` »,
 * the two `\p{Diacritic}` removes (the old D810).
 */
const PLAIN_ASCII = /^[\x20-\x5d\x5f\x61-\x7e]*$/;

/**
 * Spaces that fold away: another white space than « », two in a row, one at
 * either end. Without one, a name's spaces are already as folded.
 */
const SPACES_TO_FOLD = /[^\S ]| {2}|^ | $/u;

/** Case, accents and spaces do not tell two names apart. */
function fold(text: string): string {
    const lower = PLAIN_ASCII.test(text)
        ? text.toLowerCase()
        : text
              .normalize('NFD')
              .replace(/\p{Diacritic}/gu, '')
              .toLowerCase();
    return SPACES_TO_FOLD.test(lower)
        ? lower.replace(/\s+/g, ' ').trim()
        : lower;
}

/**
 * A name as it shows without its country, and that country (« » without
 * one). The framed tag counts — « FR » and « BE » are two names already —,
 * the case, the accents and the spaces do not.
 */
export function channelCountryKey(
    prefix: string | null,
    name: string
): { readonly key: string; readonly code: string } {
    const country = channelTrailingCountry(name);
    return {
        key: keyOf(prefix, country ? country.before + country.after : name),
        code: country?.code ?? '',
    };
}

function keyOf(prefix: string | null, base: string): string {
    return `${(prefix ?? '').toUpperCase()}|${fold(base)}`;
}

/** « tele » for « Télé Matin »: the first word, folded as the key folds it. */
function firstWord(base: string): string {
    let start = 0;
    while (start < base.length && base.charCodeAt(start) <= 32) start += 1;
    let end = start;
    while (end < base.length && base.charCodeAt(end) > 32) end += 1;
    const word = base.slice(start, end);
    return PLAIN_ASCII.test(word) ? word.toLowerCase() : fold(word);
}

/**
 * The names of an account whose country tells them apart: a key borne by two
 * countries, or by a country and none (« TF1 (FR) » and « TF1 (BE) », « M6 »
 * and « M6 (BE) »).
 *
 * In two passes, for the account's 21 000 channels at once: the few names
 * that end with a country first (33 of Hugo's), then each other name only
 * when its first word is one of theirs — the rest are never folded whole.
 */
export function channelsToldApartByCountry(
    names: Iterable<CountryEntry>
): ReadonlySet<string> {
    const comparison = createCountryComparison();
    for (const entry of names) comparison.add(entry);
    return comparison.apart();
}

interface CountryEntry {
    readonly prefix: string | null;
    readonly name: string;
}

/** {@link channelsToldApartByCountry}, its names given one at a time. */
export function createCountryComparison<
    T extends CountryEntry = CountryEntry,
>(): {
    add(entry: T): void;
    /** Once every name is given. */
    apart(): ReadonlySet<string>;
    /**
     * Once every name is given: the few that count, those that end with a
     * country and their namesakes. Of any part of the account, they alone
     * give the same answer as the whole part.
     */
    compared(): readonly T[];
} {
    const codes = new Map<string, string>();
    const firstWords = new Set<string>();
    const apart = new Set<string>();
    const withCountry: T[] = [];
    const others: T[] = [];
    const namesakes = () =>
        codes.size === 0
            ? []
            : others.filter(
                  ({ prefix, name }) =>
                      firstWords.has(firstWord(name)) &&
                      codes.has(keyOf(prefix, name))
              );
    return {
        add(entry) {
            const country = entry.name.includes('(')
                ? channelTrailingCountry(entry.name)
                : null;
            if (!country) {
                others.push(entry);
                return;
            }
            withCountry.push(entry);
            const base = country.before + country.after;
            const key = keyOf(entry.prefix, base);
            const seen = codes.get(key);
            if (seen === undefined) codes.set(key, country.code);
            else if (seen !== country.code) apart.add(key);
            firstWords.add(firstWord(base));
        },
        apart() {
            for (const { prefix, name } of namesakes())
                apart.add(keyOf(prefix, name));
            return apart;
        },
        compared: () => [...withCountry, ...namesakes()],
    };
}

export interface TitleCountries {
    /** {@link channelsToldApartByCountry} over the account's channels. */
    readonly apart: ReadonlySet<string>;
    /** The app's language, the country's name is written in. */
    readonly language: string;
}

/**
 * D820 — Quebec at the end of a name, its year after it at most: « QC »,
 * « (QC) », « [QC] » or « VFQ », the Quebec French version, in capitals as
 * providers write them. Unicode knows no « QC » region, so D798 leaves it;
 * the old Aurora wrote it out, « (Québec) » (`src/shared/langue.ts:546-550`
 * and `615-624`, on every name its `titreSansPays` wrote).
 */
const TRAILING_QUEBEC =
    /\s(?:\(\s*(?:QC|VFQ)\s*\)|\[\s*(?:QC|VFQ)\s*\]|QC|VFQ)(?=(?:\s*[([]\s*(?:19|20)\d{2}\s*[)\]])?\s*$)/u;

/**
 * Tags that say Quebec: « CAFR », French Canada as providers write it, and
 * « QC » (the old `CODES_DU_QUEBEC`), with « QUEBEC » as the cards read it.
 */
const QUEBEC_TAGS: ReadonlySet<string> = new Set(['QC', 'CAFR', 'QUEBEC']);

/**
 * D820 — a tag as it is framed: « Québec » for a Quebec code at its head
 * (« CAFR-[4K] » → « Québec-[4K] »), the others as written. Hugo, 24 Oct
 * 2026 at 16:51: « dire que c'est québécois ou Québec » (the old
 * `libelleDePrefixe`, `src/shared/text.ts:239-252`). The key keeps the code:
 * only what the screen writes changes.
 */
export function channelTagShown(prefix: string): string {
    const code = /^[A-Za-z]+/.exec(prefix)?.[0] ?? '';
    return QUEBEC_TAGS.has(code.toUpperCase())
        ? `Québec${prefix.slice(code.length)}`
        : prefix;
}

/**
 * « TVA QC » → « TVA (Québec) »; nothing more when its tag already says it
 * (« CAFR - Les Boys VFQ » → « Les Boys »). `null`: no Quebec at the end.
 */
function quebecNameShown(prefix: string | null, name: string): string | null {
    const match = name.includes('Q') ? TRAILING_QUEBEC.exec(name) : null;
    if (!match) return null;
    const said = prefix !== null && channelTagShown(prefix) !== prefix;
    return (
        name.slice(0, match.index) +
        (said ? '' : ' (Québec)') +
        name.slice(match.index + match[0].length)
    );
}

/**
 * The name shown: without its country, or with it in full where it tells
 * the channel apart; as it is with no account to compare it with. Quebec at
 * the end (D820) tells nothing apart — it names the version: written out
 * either way.
 */
export function channelNameShown(
    prefix: string | null,
    name: string,
    countries: TitleCountries | null
): string {
    const quebec = quebecNameShown(prefix, name);
    if (quebec !== null) return quebec;
    if (!countries) return name;
    const country = channelTrailingCountry(name);
    if (!country) return name;
    if (!countries.apart.has(channelCountryKey(prefix, name).key)) {
        return (country.before + country.after).trim();
    }
    const full = countryName(country.code, countries.language);
    return `${country.before} (${full ?? country.code})${country.after}`;
}
