import {
    cardTitleTranslation,
    translatedTitleDisplay,
} from './card-title-translation.util';
import {
    categoryLanguageCode,
    isCountryCode,
    titleLanguageLabel,
} from './content-language.util';
import { heardFrenchDisplay } from './heard-french-label.util';
import {
    channelNameShown,
    channelsToldApartByCountry,
    channelTagShown,
    createCountryComparison,
    type TitleCountries,
} from './trailing-country.util';

/**
 * A film's or series' name as the old Aurora wrote it, and its label. Written
 * first for the home page (`dashboardTitleDisplay`), shared since the Films
 * grid writes its cards the same way (T7a F5, 18 Nov 2026): one rule for both.
 */
export interface TitleDisplay {
    /**
     * The showcase's big title: without its language tag, quality tags,
     * closing year or closing country (`nomEcrit`, BandeauVitrine.tsx:69-71).
     */
    readonly name: string;
    /**
     * Under a poster: only the language tag leaves, the year stays — "Hope
     * Floats (1998)" under an "EN" poster in 125142.png and 125202.png.
     */
    readonly cardName: string;
    /**
     * The language label framed beside it ("FR", "Québec"), or null. "FR" for
     * a title of another language heard in French (`heardFrenchDisplay`).
     */
    readonly language: string | null;
    /** The year the provider closed the name with ("… (2008)"), or null. */
    readonly year: number | null;
}

/**
 * A tag that is never a word, in any case: "4k", "Uhd", "vostfr" (D1, 18 Nov
 * 2026: "FR - The Prosecutor (2024) vostfr" had no tag). Spelled as letter
 * classes rather than an `i` flag, so it mixes with the capitals-only tags.
 */
const anyCase = (word: string) =>
    word.replace(
        /[A-Za-z]/g,
        (letter) => `[${letter.toUpperCase()}${letter.toLowerCase()}]`
    );
const NEVER_WORDS = ['4K', 'UHD', 'FHD', 'HDR', 'VOSTFR', 'VOST']
    .map(anyCase)
    .join('|');

/**
 * Quality and version tags providers glue to a name. Those that can be words
 * ("Sd", "hd", "french", "multi" inside a real title) match in capitals only,
 * as providers write them; the others in any case.
 */
const QUALITY = `${NEVER_WORDS}|HD|SD|VF|VFF|VFQ|MULTI|TRUEFRENCH`;
const BRACKETED_QUALITIES = new RegExp(
    `\\s*[[(]\\s*(?:${QUALITY})(?:[\\s/|,+-]+(?:${QUALITY}))*\\s*[\\])]`,
    'g'
);
/** A bare tag counts only at the end ("Dune 4K MULTI")… */
const TRAILING_QUALITY = new RegExp(
    `[\\s\\-–—|:·]*(?<![\\p{L}\\p{N}])(?:${QUALITY})$`,
    'u'
);
/** …or at the head before a separator ("4K - Avatar"): "SD Gundam" stays. */
const LEADING_QUALITY = new RegExp(
    `^(?:${QUALITY})(?:[\\s/+]+(?:${QUALITY}))*\\s*[-–—|:]\\s*`
);
/** Only a bracketed year closing the name: "Blade Runner 2049" keeps its. */
const CLOSING_YEAR = /\s*[([]\s*((?:19|20)\d{2})\s*[)\]]\s*$/;
/**
 * A country code closing the name, before or after its year: "Furia (2025)
 * (ES)", "Love Island (US) (2005)" — the country of origin, not a language
 * (`isCountryCode`). The old Aurora wrote it only where it told two series
 * apart (D798); the showcase shows one title at a time and plays exactly
 * that one, so there it leaves (seen on Hugo's showcase, 17 Nov 2026 at
 * 22:53: "Furia (2025) (ES)", "VisionQuest (2026) (US)").
 */
const CLOSING_COUNTRY = /\s*\(\s*([A-Z]{2})\s*\)\s*$/;
/** Separators a removed tag can leave at either end ("Dune - "). */
const LOOSE_ENDS = /^[\s\-–—|:·]+|[\s\-–—|:·]+$/g;

const cache = new Map<string, TitleDisplay>();
const CACHE_LIMIT = 2000;

/** A tag stands alone: not inside a word or a number ("HDTV", "4KIDS"). */
const tag = (pattern: string) =>
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'u');
const DEFINITION_TAGS: readonly [string, RegExp][] = [
    ['4K', tag(`${anyCase('4K')}|${anyCase('UHD')}|2160[pP]`)],
    ['FHD', tag(`${anyCase('FHD')}|1080[pP]`)],
    ['HD', tag('HD|720[pP]')],
];
const HDR_TAG = tag(anyCase('HDR'));
const SUBTITLED_TAG = tag(`${anyCase('VOSTFR')}|${anyCase('VOST')}`);
const FRENCH_AUDIO_TAG = tag('VFF|VFQ|VF|TRUEFRENCH|FRENCH|MULTI');

/**
 * The qualities a provider wrote in a name, as the old Aurora listed them
 * (`qualityTags`, lib.ts:280) — before the running time on the showcase
 * ("4K · 1 h 52"), framed on a poster's corner in the grid: one definition,
 * HDR, then the audio — VOSTFR, or VF for a French or multi-language one.
 * The audio and HD read in capitals only, as providers write them: "The
 * French Dispatch" is not a French version; 4K, UHD, FHD, HDR and VOSTFR in
 * any case, as the old one read them all (lib.ts:280-290).
 */
export function titleQualityTags(
    title: string | null | undefined
): readonly string[] {
    const raw = title ?? '';
    const tags: string[] = [];
    const definition = DEFINITION_TAGS.find(([, pattern]) => pattern.test(raw));
    if (definition) tags.push(definition[0]);
    if (HDR_TAG.test(raw)) tags.push('HDR');
    if (SUBTITLED_TAG.test(raw)) tags.push('VOSTFR');
    else if (FRENCH_AUDIO_TAG.test(raw)) tags.push('VF');
    return tags;
}

/**
 * D798 — a title as the account's countries are worked out from it: its
 * language tag as the provider wrote it (« QC ») and the rest, the cards'
 * own split (`titleLanguageLabel`). « FR - Love Island (US) » and
 * « EN - Love Island (US) » are two names already.
 */
export function titleCountryEntry(title: string | null | undefined): {
    readonly prefix: string | null;
    readonly name: string;
} {
    const label = titleLanguageLabel(title ?? '');
    return { prefix: label.language, name: label.name };
}

/**
 * D798 — the titles of an account whose closing country tells them apart,
 * by the rule Direct reads (`channelsToldApartByCountry`): « Love Island
 * (US) (2019) » beside « Love Island (GB) (2019) », « Shameless » beside
 * « Shameless (US) ». A year already tells two titles apart.
 */
export function titlesToldApartByCountry(
    titles: Iterable<string | null | undefined>
): ReadonlySet<string> {
    return channelsToldApartByCountry(
        (function* () {
            for (const title of titles) yield titleCountryEntry(title);
        })()
    );
}

const apartByAccount = new WeakMap<readonly object[], ReadonlySet<string>>();

/**
 * A store object's title as its card reads it (`grid-list.component.ts`:
 * `item.title ?? item.o_name ?? item.name ?? ''`), so the account and its
 * cards compare the same names.
 */
function accountTitle(item: object): string {
    const { title, o_name, name } = item as {
        title?: unknown;
        o_name?: unknown;
        name?: unknown;
    };
    return String(title ?? o_name ?? name ?? '');
}

/**
 * D798 over an account as the store holds it (`vodStreams`, `serialStreams`:
 * the objects as they are), worked out once per list: the cards and every
 * sheet of that account read the same set, and a sheet opened again costs
 * nothing. The store gives a new list when the account changes.
 */
export function accountTitlesToldApart(
    account: readonly object[]
): ReadonlySet<string> {
    let apart = apartByAccount.get(account);
    if (!apart) {
        apart = titlesToldApartByCountry(
            (function* () {
                for (const item of account) yield accountTitle(item);
            })()
        );
        apartByAccount.set(account, apart);
    }
    return apart;
}

/** Titles read between two looks at the time left. */
const PREPARED_AT_ONCE = 64;

/**
 * {@link accountTitlesToldApart} ahead of its page, a few titles at a time:
 * each call goes on while `timeLeft()` leaves more than 2 ms, and says true
 * once the set is made — here, or by a page that could not wait.
 */
export function prepareAccountTitlesToldApart(
    account: readonly object[]
): (timeLeft: () => number) => boolean {
    const comparison = createCountryComparison();
    let read = 0;
    return (timeLeft) => {
        while (!apartByAccount.has(account)) {
            if (timeLeft() <= 2) return false;
            const end = Math.min(account.length, read + PREPARED_AT_ONCE);
            for (; read < end; read++) {
                comparison.add(titleCountryEntry(accountTitle(account[read])));
            }
            if (read === account.length) {
                apartByAccount.set(account, comparison.apart());
            }
        }
        return true;
    };
}

/**
 * The old Aurora's home page wrote a catalog name clean — "FR - Trance" as
 * "Trance" under a framed "FR", "Dune (2021) [4K]" as "Dune" (`nomEcrit`,
 * BandeauVitrine.tsx:69-71; Hugo's capture 125142.png) — on the showcase and
 * under every poster. Adapted to IPTVnator's titles: the language comes from
 * the one rule that reads it (`titleLanguageLabel`), and nothing but the
 * words on screen changes — search, matching and the stored title keep the
 * provider's name. A name the cleaning would empty stays whole.
 *
 * D798: given the account (`countries`), a closing country stays only where
 * it tells two titles apart, and then in full in the app's language
 * (« Love Island (États-Unis) (2019) »), as the old `titreSansPays` wrote it
 * (src/shared/langue.ts:606-628). Without it, a closing country stays as the
 * provider wrote it: a screen with no account to compare with (several
 * accounts, a playlist, a sheet with nothing read) cannot tell. Quebec at the
 * end (D820) is no such country — it names the version — so it is written out
 * either way (« Les Boys (Québec) »), as the old one did before any index.
 *
 * C144 a: once the renderer's TMDB pass named the title in the app's language
 * (`setCardTitleTranslator`), that name takes the provider's on screen
 * (`translatedTitleDisplay`); `providerTitleDisplay` keeps the provider's.
 */
export function titleDisplay(
    title: string | null | undefined,
    countries: TitleCountries | null = null
): TitleDisplay {
    const display = providerTitleDisplay(title, countries);
    const translated = cardTitleTranslation(title);
    return translated ? translatedTitleDisplay(display, translated) : display;
}

/** `titleDisplay` in the provider's words, whatever TMDB names the title. */
export function providerTitleDisplay(
    title: string | null | undefined,
    countries: TitleCountries | null = null
): TitleDisplay {
    return heardFrenchDisplay(title, writtenTitleDisplay(title, countries));
}

/** The name and the label as the provider wrote them, kept per title. */
function writtenTitleDisplay(
    title: string | null | undefined,
    countries: TitleCountries | null
): TitleDisplay {
    const raw = title ?? '';
    if (!countries) {
        // With no account, what is shown depends on the title alone: a title
        // worked out once costs one lookup, as before D820.
        const known = cache.get(raw);
        if (known) return known;
        const label = titleLanguageLabel(raw);
        const shown = channelNameShown(label.language, label.name, null);
        return displayOf(raw, label, shown);
    }
    const label = titleLanguageLabel(raw);
    const shown = channelNameShown(label.language, label.name, countries);
    // A title the account changes nothing for reads as with no account: it
    // shares that key (one with Quebec at its end never gets here unchanged).
    const key = shown === label.name ? raw : `${raw}\u0000${shown}`;
    return cache.get(key) ?? displayOf(key, label, shown);
}

/**
 * Works a title out and keeps it under `key`. `base`: the name D798 and D820
 * write (the provider's own when they change nothing).
 */
function displayOf(
    key: string,
    label: { readonly language: string | null },
    base: string
): TitleDisplay {
    let name = base
        .replace(BRACKETED_QUALITIES, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(LEADING_QUALITY, '');
    // Tags, the closing year and country, peeled from the end in any order:
    // "Dune 4K (2021)", "Avatar (2009) VOSTFR", "Furia (2025) (ES)".
    // Something always stays before them.
    let year: number | null = null;
    let countryLeft = false;
    for (;;) {
        const tag: RegExpExecArray | null = TRAILING_QUALITY.exec(name);
        if (tag && tag.index > 0) {
            name = name.slice(0, tag.index).replace(/\s+$/, '');
            continue;
        }
        const closing: RegExpExecArray | null =
            year === null ? CLOSING_YEAR.exec(name) : null;
        if (closing && closing.index > 0) {
            year = Number(closing[1]);
            name = name.slice(0, closing.index).replace(/\s+$/, '');
            continue;
        }
        const country: RegExpExecArray | null = countryLeft
            ? null
            : CLOSING_COUNTRY.exec(name);
        if (country && country.index > 0 && isCountryCode(country[1])) {
            countryLeft = true;
            name = name.slice(0, country.index).replace(/\s+$/, '');
            continue;
        }
        break;
    }
    name = name.replace(LOOSE_ENDS, '');

    const display: TitleDisplay = {
        name: name || base,
        cardName: base,
        language: label.language && channelTagShown(label.language),
        year: name ? year : null,
    };
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(key, display);
    return display;
}

/**
 * The language a category names, written as a title's own tag is (« VOD | QC
 * | Films » → « Québec », « EU | GERMANY SPORT » → « DE »): what a page or a
 * card wears when its title has no tag (the old Aurora's D1202,
 * `langueDuTitre`). Null: the category tells none.
 */
export function categoryLanguageShown(
    categoryName: string | null | undefined
): string | null {
    const code = categoryLanguageCode(categoryName);
    return code && channelTagShown(code);
}

/**
 * How long a title the provider added keeps its « Nouveau » mark: two weeks,
 * as the old Aurora's poster badge (its D1186). Hugo's choice C46, 17 Nov
 * 2026 at 17:40: no banner, « juste écrit nouveau sur les nouveaux film et
 * série » — on the home rows, then on the Films grid's cards (T7a F5).
 */
export const NEW_TITLE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A date as written out: « 2026-11-17 », its time or zone after it or not. */
const WRITTEN_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/;

/**
 * Whether a provider addition is still new. `addedAt` is the catalog's
 * `added` column — epoch seconds, normalised to 10 digits at import, as the
 * Films grid and an actor's page carry it — or that date written out, as the
 * home rows carry it (`mapDbRecentlyAddedToItem` hands it on through
 * `normalizeStalkerDate`, an ISO string, which `Number` made NaN: no
 * « NOUVEAU » ever reached the home rows).
 */
export function isNewTitle(
    addedAt: string | number | null | undefined,
    now: number
): boolean {
    const added = addedAtMs(addedAt);
    return added !== null && added > now - NEW_TITLE_DAYS * DAY_MS;
}

function addedAtMs(addedAt: string | number | null | undefined): number | null {
    if (addedAt === null || addedAt === undefined) return null;
    const text = String(addedAt).trim();
    if (text === '') return null;
    const seconds = Number(text);
    if (Number.isFinite(seconds)) return seconds > 0 ? seconds * 1000 : null;
    // Only a date written out: `Date.parse` alone reads « x 2030 » as 2030.
    if (!WRITTEN_DATE.test(text)) return null;
    const ms = Date.parse(text);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
}
