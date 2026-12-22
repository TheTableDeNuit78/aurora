/**
 * "Show French content only" (Hugo, 17 Nov 2026 at 03:51: « Français seul,
 * coché d'office »): one rule, in one place, for every list that shows
 * catalog titles or categories — the grids, the search, the dashboard rails
 * and the recently added. Adapted from the old Aurora (`src/shared/langue.ts`,
 * D304, D564, D796, D797, D887, D1152, D1156), without its audio-track
 * corrections (D818, D1109), which need a background probe Aurora does not
 * have here.
 *
 * The principle (D304, measured on Hugo's catalog): only what is EXPLICITLY
 * of another language is hidden. A title prefix tells the provider's section,
 * not the language of the film, and an untagged title is not a foreign one:
 * "French tag only" would have hidden 92 % of his 104,354 films. So:
 * - a title with a French or French-speaking tag is kept (`french-tagged`);
 * - a title with no tag is kept (`untagged`), unless it is WRITTEN in another
 *   script (D564: Arabic, Hebrew, CJK…);
 * - a title with any other language tag is hidden (`foreign`).
 * Categories follow their own rule (`isForeignLanguageCategory`): the old
 * title rule hid every "VOD | …" category.
 */
import { bouquetTag } from './title-bouquet.util';

/** A title's verdict: kept with a French tag, kept untagged, or hidden. */
export type TitleLanguage = 'french-tagged' | 'untagged' | 'foreign';

/** A set of upper-case words, written as one space-separated list. */
function wordSet(list: string): ReadonlySet<string> {
    return new Set(list.split(/\s+/).filter(Boolean));
}

/**
 * French, its versions (VF, VFF, VFQ, VOSTFR, TRUEFRENCH…) and the places
 * where it is spoken, folded to upper case.
 */
const FRENCH_WORDS = wordSet(`
    FR FRA FRE FRANCE FRENCH FRANCAIS FRANCAISE FRANCAISES VF VFF VFQ VFI VFB
    VOSTFR SUBFRENCH TRUEFRENCH BE BELGIQUE BELGIUM BELGE SUISSE LUXEMBOURG
    MONACO QC QUEBEC QUEBECOIS CAFR REUNION GUADELOUPE MARTINIQUE GUYANE
    MAYOTTE ANTILLES CORSE
`);

/** Region codes where French is spoken: as a tag they do not make it foreign. */
const FRENCH_SPEAKING_CODES = wordSet(`
    FR BE CH LU MC QC RE GP MQ GF YT PF NC PM WF BL MF TF
`);

/** One set for a title tag, read once per title (D887). */
const FRENCH_TAGS: ReadonlySet<string> = new Set([
    ...FRENCH_WORDS,
    ...FRENCH_SPEAKING_CODES,
]);

/**
 * Codes Unicode knows that providers use for something else: TV, NF
 * (Netflix), AD (audio description), EU, UN…
 */
const NEUTRAL_CODES = wordSet('TV NF AD EU UN EZ QO XA XB ZZ');

/** Languages of France: "Breton", "Corsican" or "Basque" stay French. */
const FRENCH_REGIONAL_LANGUAGES = wordSet('fr br co oc eu ca wa lb ty');

/**
 * Filing words a provider puts before the language of a category
 * ("VOD | AR | Action"), and that say no language.
 */
const FILING_WORDS = wordSet(`
    VOD SRS SERIE SERIES FILM FILMS MOVIE MOVIES EU NEW TOP TV LIVE 4K UHD FHD
    HD SD HEVC VIP PPV
`);

/**
 * Three-letter codes of providers (ISO 639-2, 3166 alpha-3, or their
 * habits): Unicode does not validate them all.
 */
const THREE_LETTER_CODES = wordSet(`
    ALB ARA ARB AFR BLN ENG GER DEU ESP SPA ITA POR PRT TUR POL RUS NLD DUT
    SWE NOR DAN DEN FIN GRE GRC ELL SRB SRP HRV CRO BOS BIH BUL BGR ROU RUM
    HUN CZE CES SVK SLO SVN UKR HEB ISR PER FAS IRN KUR URD HIN IND PAK BEN
    TAM TEL CHI CHN ZHO JPN JAP KOR VIE VNM THA IDN MYS PHI PHL FIL LAT AFG
    USA CAN MEX BRA ARG COL CHL AUS NZL IRL SCO MKD ARM AZE GEO KAZ UZB IRQ
    SYR LBN LEB JOR KSA UAE EGY MAR DZA ALG TUN LBY SDN SOM ETH NGA GHA KEN
    ZAF RSA MLT CYP ISL EST LVA LTU BLR MDA MNE KOS CUB BOL ECU VEN URY PRY
    CRI GTM HND SLV NIC JAM TTO PRK TWN HKG SGP MNG NPL LKA MMR KHM BGD QAT
    KWT BHR OMN YEM PSE
`);

/** Provider names of regions and languages Unicode does not have as such. */
const EXTRA_FOREIGN_NAMES = [
    ...wordSet(`
        LATAM LATINO LATINA EXYU BALKAN BALKANS ASIA AFRICA ARAB ARABIA MENA
        CARIBBEAN NORDIC SCANDINAVIA KURDISTAN INDIAN USA
    `),
    'EX YU',
];

/**
 * A country's or language's own forms that providers write and Unicode does
 * not give ("Polski", "Polska", "Magyar" are drawn from it), each with its
 * code: « SRS - POLSKIE SERIALE / PROGRAMY », « SRS - HUNGARIA SOROZAT » were
 * shown on Hugo's provider with « Français seul » ticked, while their "[PL]"
 * and "[HU]" twins were hidden (the 1, 7 Dec 2026 at 19:14).
 */
const EXTRA_OWN_NAMES: Readonly<Record<string, string>> = {
    PL: 'POLSKIE',
    HU: 'HUNGARIA',
};

/** Country names that are also common words or first names: alone, mute. */
const AMBIGUOUS_NAMES = wordSet('JORDAN GEORGIA JERSEY CHAD MAURICE CHILI');

/**
 * A letter of another script than Latin; digits, punctuation and shared
 * signs (Common, Inherited) do not count.
 */
const OTHER_SCRIPT =
    /(?![\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])\p{L}/u;

const TAG_BETWEEN_BARS = /^\s*\|\s*([\p{L}0-9 +-]{1,10}?)\s*\|/u;
const TAG_BETWEEN_BRACKETS = /^\s*\[\s*([\p{L}0-9 +-]{1,10}?)\s*\]/u;
/**
 * A head code, alone or compound — "EN - ", "IT: ", "FR|TF1", and the
 * compounds `stripCountryPrefix` of IPTVnator reads ("4K-DE - ",
 * "AR-SUBS - ") plus those of Hugo's provider ("DE-[4K] - ", "DE-TOP - ").
 */
const CODE_HEAD =
    /^\s*([A-Z0-9+]{2,5}(?:-(?:[A-Z0-9+]{2,6}|\[[^\]]{1,6}\])){0,2})\s*(?:\|\s*|[-:]\s+)/;
const CODE_HEAD_TIGHT = /^\s*([A-Z]{2,4})\s+-(?=[^\s-])/;
/**
 * A code then two spaces or more, without a dash: "FR  Belle (2025)" (10 of
 * Hugo's 153,344 titles, 22 Nov 2026). One space is not read: "FR (2000)
 * Mules (2022)" and 1,398 others are too ambiguous.
 */
const CODE_HEAD_SPACED = /^\s*([A-Z]{2,4})\s{2,}(?=[^\s|:-])/;
/**
 * Spaces and invisible format marks (U+200E, U+202B, U+FEFF…) a provider
 * left before a title's tag (3 of Hugo's titles, 22 Nov 2026).
 */
const LEADING_BLANKS = /^[\s\p{Cf}]+/u;
const PRINTABLE_ASCII = /^[\x20-\x5d\x5f\x61-\x7e]*$/;

/**
 * Upper case without diacritics: "Québec" → "QUEBEC". Printable ASCII (but ^
 * and `) only changes its case.
 */
function foldUpper(value: string): string {
    if (PRINTABLE_ASCII.test(value)) return value.toUpperCase();
    return value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}

/**
 * The parts of the tag at the head of a title, upper case — "DE-[4K] - X" →
 * ["DE", "4K"] —, or [] when it has none. The provider forms: "|FR| TF1",
 * "[FR] TF1", "FR - TF1", "FR|TF1", "IT: X", "ES -X", "4K-DE - X",
 * "DE-[4K] - X", "DE-TOP - X". The code forms only read capitals:
 * "Up - La Haut" has no tag. A head that is a real word ("DUNE - Part Two",
 * "NCIS: LA") is returned too: only `classifyTitleLanguage` knows it is not
 * a language.
 */
export function titleLanguageTags(title: string): string[] {
    return readTitleHead(title)?.tags ?? [];
}

/**
 * The tag at the head of a title: its parts, and how long the head is —
 * the blanks and invisible marks before it included.
 */
function readTitleHead(
    title: string
): { tags: string[]; length: number } | null {
    const first = title.charCodeAt(0);
    // Nearly every title starts with a visible ASCII character: no regular
    // expression for them (D887).
    if (first > 32 && first < 127) return readVisibleHead(title);
    const blanks = LEADING_BLANKS.exec(title)?.[0].length ?? 0;
    const head = readVisibleHead(title.slice(blanks));
    return head && { tags: head.tags, length: head.length + blanks };
}

/** `readTitleHead`, once the blanks and invisible marks are skipped. */
function readVisibleHead(
    title: string
): { tags: string[]; length: number } | null {
    // "EN - Title", the most common form, read without a regular expression
    // (D887).
    let k = 0;
    while (k < 5) {
        const c = title.charCodeAt(k);
        if (c < 65 || c > 90) break;
        k++;
    }
    if (
        k >= 2 &&
        k <= 4 &&
        title.charCodeAt(k) === 32 &&
        title.charCodeAt(k + 1) === 45 &&
        title.charCodeAt(k + 2) === 32
    )
        return { tags: [title.slice(0, k)], length: k + 3 };
    const first = title.replace(/^\s+/, '').charAt(0);
    let match: RegExpExecArray | null = null;
    if (first === '|') match = TAG_BETWEEN_BARS.exec(title);
    else if (first === '[') match = TAG_BETWEEN_BRACKETS.exec(title);
    else if ((first >= 'A' && first <= 'Z') || (first >= '0' && first <= '9'))
        match =
            CODE_HEAD.exec(title) ??
            CODE_HEAD_TIGHT.exec(title) ??
            CODE_HEAD_SPACED.exec(title);
    const tag = match?.[1];
    if (!match || !tag) return null;
    return {
        tags: foldUpper(tag)
            .split(/[\s\-[\]]+/)
            .filter(Boolean),
        length: match[0].length,
    };
}

/** A catalog title as the old Aurora showed it: its name, and its language. */
export interface TitleLanguageLabel {
    /** The title without its language tag; the provider's title otherwise. */
    readonly name: string;
    /** The language tag, in capitals ("FR", "AR"), or null. */
    readonly language: string | null;
}

/**
 * The old Aurora lifted a title's language tag into a label — framed above
 * the showcase's title (`.heroLangue`), on the poster's corner in the rails
 * (`.posterLangue`) — and showed the name without it (notes/ecrans-ancien/
 * accueil.md:180-183, 439-442; Hugo's capture 125142.png). Only a head that
 * names a language, a country or a known bouquet (`bouquetTag`) leaves the
 * name: "DUNE - Part Two" or "4K - X" keep theirs. Display only: the search,
 * the matching and the stored title keep the provider's.
 */
export function titleLanguageLabel(
    title: string | null | undefined
): TitleLanguageLabel {
    const raw = title ?? '';
    const head = readTitleHead(raw);
    const language =
        head?.tags.find((tag) => titleTagVerdict(tag) !== 'none') ??
        bouquetTag(raw, head);
    const name = head && language ? raw.slice(head.length).trim() : '';
    return name ? { name, language } : { name: raw, language: null };
}

type TagVerdict = 'french' | 'foreign' | 'none';
const tagVerdicts = new Map<string, TagVerdict>();

/**
 * French, another language or country, or no language at all ("4K", "VIP",
 * "NF", "DUNE"); kept per tag.
 */
function titleTagVerdict(tag: string): TagVerdict {
    const known = tagVerdicts.get(tag);
    if (known) return known;
    const verdict: TagVerdict = FRENCH_TAGS.has(tag)
        ? 'french'
        : isForeignTag(tag)
          ? 'foreign'
          : 'none';
    if (tagVerdicts.size >= 10_000) tagVerdicts.clear();
    tagVerdicts.set(tag, verdict);
    return verdict;
}

/**
 * The verdict on one title: see the header. A tag only hides a title when it
 * names a language or a country Unicode (or the provider lists) knows — the
 * lesson of IPTVnator's `stripCountryPrefix`: "DUNE - Part Two" is a title,
 * not a section; and "NF - " (Netflix) or "4K - " say no language at all.
 * The old Aurora hid them.
 */
export function classifyTitleLanguage(
    title: string | null | undefined
): TitleLanguage {
    if (!title) return 'untagged';
    let foreign = false;
    for (const tag of titleLanguageTags(title)) {
        const verdict = titleTagVerdict(tag);
        if (verdict === 'french') return 'french-tagged';
        if (verdict === 'foreign') foreign = true;
    }
    if (foreign) return 'foreign';
    return OTHER_SCRIPT.test(title) ? 'foreign' : 'untagged';
}

/** Does "Show French content only" hide this title? */
export function isForeignLanguageTitle(
    title: string | null | undefined
): boolean {
    return classifyTitleLanguage(title) === 'foreign';
}

// withoutForeignLanguageTitles: see content-language-list.util.ts.

/** A name folded to upper case, its words split by one space. */
function nameKey(name: string): string {
    return foldUpper(name)
        .split(/[^A-Z0-9]+/)
        .filter(Boolean)
        .join(' ');
}

/**
 * The ES2020 `Intl` members the rule uses, typed here: the web app compiles
 * with the ES2018 library (`apps/web/tsconfig.json`), while every engine the
 * app runs in (Electron's Chromium, Node) has them.
 */
interface CodeNames {
    of(code: string): string | undefined;
    resolvedOptions(): { locale: string };
}
const intl = Intl as unknown as {
    DisplayNames: new (
        locales: string[],
        options: { type: 'region' | 'language'; fallback: 'none' }
    ) => CodeNames;
    Locale: new (tag: string) => { maximize(): { region?: string } };
    getCanonicalLocales(tag: string): string[];
};

/**
 * The code Unicode uses today for an old one it still names: "DD" → "DE",
 * "UK" → "GB", "MO" → "RO" (the same name under both). A part that is not
 * two letters ("TL" → "fil") keeps the code read.
 */
function currentCode(tag: string, part: 0 | 1, code: string): string {
    try {
        const found = intl.getCanonicalLocales(tag)[0]?.split('-')[part];
        return found?.length === 2 ? found.toUpperCase() : code;
    } catch {
        return code;
    }
}

let foreignNames: Map<string, string> | null = null;

/**
 * Foreign country and language names, in English, in French and in their own
 * language ("Deutsch", "Deutschland"), drawn once from Unicode at the first
 * category judged, each with the code it says ("GERMANY" and "DEUTSCH" →
 * "DE"; a provider's own name, without its spaces: "EX YU" → "EXYU"). Names
 * under four letters stay out ("Ga", "Ewe", "Lao" are also words).
 */
function getForeignNames(): ReadonlyMap<string, string> {
    if (foreignNames) return foreignNames;
    const names = new Map<string, string>(
        EXTRA_FOREIGN_NAMES.map((name) => [name, name.replace(/ /g, '')])
    );
    const add = (name: string | undefined, code: string): void => {
        if (!name) return;
        const key = nameKey(name);
        if (key.replace(/ /g, '').length < 4 || AMBIGUOUS_NAMES.has(key))
            return;
        // The first code a name was met with stays.
        if (!names.has(key)) names.set(key, code);
    };
    const displayNames = (locale: string, type: 'region' | 'language') =>
        new intl.DisplayNames([locale], { type, fallback: 'none' });
    const regions = ['en', 'fr'].map((l) => displayNames(l, 'region'));
    const languages = ['en', 'fr'].map((l) => displayNames(l, 'language'));
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const a of letters) {
        for (const b of letters) {
            const code = a + b;
            const region =
                regions[0].of(code) === undefined
                    ? code
                    : currentCode(`und-${code}`, 1, code);
            if (
                !FRENCH_SPEAKING_CODES.has(region) &&
                !NEUTRAL_CODES.has(code) &&
                !NEUTRAL_CODES.has(region)
            )
                for (const r of regions) add(r.of(code), region);
            const language = code.toLowerCase();
            if (
                FRENCH_REGIONAL_LANGUAGES.has(language) ||
                languages[0].of(language) === undefined
            )
                continue;
            const spoken = currentCode(language, 0, code);
            for (const l of languages) add(l.of(language), spoken);
            try {
                const own = displayNames(language, 'language');
                if (own.resolvedOptions().locale.split('-')[0] !== language)
                    continue;
                add(own.of(language), spoken);
                const country = new intl.Locale(language).maximize().region;
                if (country && !FRENCH_SPEAKING_CODES.has(country))
                    add(displayNames(language, 'region').of(country), country);
            } catch {
                // A language this engine has no data for: its English and
                // French names are enough.
            }
        }
    }
    for (const code of Object.keys(EXTRA_OWN_NAMES))
        for (const name of wordSet(EXTRA_OWN_NAMES[code])) add(name, code);
    foreignNames = names;
    return names;
}

let knownCodes: {
    region: CodeNames;
    language: CodeNames;
} | null = null;

/** Unicode's region and language names, in English, made once. */
function getKnownCodes(): { region: CodeNames; language: CodeNames } {
    knownCodes ??= {
        region: new intl.DisplayNames(['en'], {
            type: 'region',
            fallback: 'none',
        }),
        language: new intl.DisplayNames(['en'], {
            type: 'language',
            fallback: 'none',
        }),
    };
    return knownCodes;
}

/**
 * Is this two-letter code a country Unicode knows — "ES", "US", "FR" — and
 * not one providers use for something else ("TV", "NF", "AD")? Closing a
 * series' name ("Love Island (US)"), it is TheTVDB's country of origin, not
 * a language: the old Aurora read it so on Hugo's catalog (D796, "(US)",
 * "(FR)" and "(GB)" first). Letters only: `of` throws on "4K".
 */
export function isCountryCode(code: string): boolean {
    if (!/^[A-Z]{2}$/.test(code) || NEUTRAL_CODES.has(code)) return false;
    return getKnownCodes().region.of(code) !== undefined;
}

/**
 * Does this tag — a code or a name — say a country or a language other than
 * French? A two-character code is only asked to Unicode when made of
 * letters: `Intl.DisplayNames.prototype.of` throws a RangeError on "12" or
 * "4K" (D1156: the category "24 | News" broke the screen that judged it).
 */
function isForeignTag(tag: string): boolean {
    if (FRENCH_SPEAKING_CODES.has(tag) || NEUTRAL_CODES.has(tag)) return false;
    if (tag.length === 2) {
        if (!/^[A-Z]{2}$/.test(tag)) return false;
        const codes = getKnownCodes();
        return (
            codes.region.of(tag) !== undefined ||
            codes.language.of(tag.toLowerCase()) !== undefined
        );
    }
    if (tag.length === 3) return THREE_LETTER_CODES.has(tag);
    return getForeignNames().has(tag);
}

/**
 * The head tag of a folded upper-case name: the first word followed by a
 * separator or the end, once past up to four filing words.
 * "VOD | AR | ACTION" → "AR"; "VOD | LA CASA DE PAPEL" → none: "LA" starts
 * a sentence there.
 */
function categoryHeadTag(name: string): string | null {
    let rest = name;
    for (let k = 0; k < 4; k++) {
        rest = rest.replace(/^[\s|[\]{}:\-–—_.•]+/, '');
        const word = /^([A-Z0-9]{2,12})(?=\s*[|[\]{}:\-–—•]|\s*$)/.exec(
            rest
        )?.[1];
        if (!word) return null;
        if (!FILING_WORDS.has(word)) return word;
        rest = rest.slice(word.length);
    }
    return null;
}

/**
 * The bracketed tags at the end of a folded upper-case name, last first:
 * "VOD - APPLE TV [DE] [MULTISUB]" → "MULTISUB", "DE" (D1152). Never
 * parentheses: in a title, "(KR)" is the country of origin.
 */
function categoryTrailingTags(name: string): string[] {
    const tags: string[] = [];
    let rest = name.replace(/\s+$/, '');
    for (let k = 0; k < 4 && rest.endsWith(']'); k++) {
        const start = rest.lastIndexOf('[');
        if (start < 0) break;
        const tag = rest.slice(start + 1, -1).trim();
        if (/^[A-Z0-9]{2,12}$/.test(tag) && !FILING_WORDS.has(tag))
            tags.push(tag);
        rest = rest.slice(0, start).replace(/\s+$/, '');
    }
    return tags;
}

const categoryVerdicts = new Map<string, boolean>();

/**
 * Is this category of another language? (D796) In order: a French word keeps
 * it ("EU | FRANCE SPORT", "VOD | VF"), a letter of another script makes it
 * foreign, then the head tag, then the bracketed tags at the end, then a
 * country or language name anywhere ("EU | GERMANY SPORT"). What says no
 * language ("VOD | Action") stays. A category list repeats the same few
 * thousand names on every read: each verdict is kept.
 */
export function isForeignLanguageCategory(
    name: string | null | undefined
): boolean {
    if (!name) return false;
    const known = categoryVerdicts.get(name);
    if (known !== undefined) return known;
    const verdict = judgeCategory(name);
    if (categoryVerdicts.size >= 50_000) categoryVerdicts.clear();
    categoryVerdicts.set(name, verdict);
    return verdict;
}

/**
 * One item of a list the renderer filters itself (M3U channels, Stalker
 * items): of another language when its group or its own name is.
 */
export function isForeignLanguageItem(
    group: string | null | undefined,
    title: string | null | undefined
): boolean {
    return isForeignLanguageCategory(group) || isForeignLanguageTitle(title);
}

/**
 * A category of subtitles only — "SRS - NETFLIX [MULTISUB]", "(MULTI-SUBS)":
 * its titles are heard in their own language (8 measured on Hugo's provider,
 * 7 Dec 2026: none in French, 3 with French subtitles), so it is of another
 * language unless a French word keeps it; the listening brings back each title
 * heard in French (C386 A, Hugo, 16:44: « Le choix A, que les Français »).
 */
const SUBTITLES_ONLY_TAG = /[[(]\s*MULTI[- ]?SUBS?\s*[\])]/;

function judgeCategory(name: string): boolean {
    const words = nameKey(name).split(' ');
    if (words.some((w) => FRENCH_WORDS.has(w))) return false;
    if (OTHER_SCRIPT.test(name)) return true;
    const upper = foldUpper(name);
    if (SUBTITLES_ONLY_TAG.test(upper)) return true;
    const head = categoryHeadTag(upper);
    if (head && isForeignTag(head)) return true;
    if (categoryTrailingTags(upper).some(isForeignTag)) return true;
    return foreignNameCode(words) !== null;
}

/** The code of the first country or language name among these words. */
function foreignNameCode(words: readonly string[]): string | null {
    const names = getForeignNames();
    for (let i = 0; i < words.length; i++) {
        for (let n = 1; n <= 4 && i + n <= words.length; n++) {
            const code = names.get(words.slice(i, i + n).join(' '));
            if (code) return code;
        }
    }
    return null;
}

/**
 * The code a French word says: "QUEBEC" → "QC", "FRANCAIS" → "FR". A version
 * ("VF", "VOSTFR") or a code already ("FR", "BE") is not here: it is shown as
 * written.
 */
const FRENCH_WORD_CODES: ReadonlyMap<string, string> = (() => {
    const codes = new Map<string, string>();
    const words: Record<string, string> = {
        FR: 'FRA FRE FRANCE FRENCH FRANCAIS FRANCAISE FRANCAISES ANTILLES CORSE',
        BE: 'BELGIQUE BELGIUM BELGE',
        CH: 'SUISSE',
        LU: 'LUXEMBOURG',
        MC: 'MONACO',
        QC: 'QUEBEC QUEBECOIS',
        RE: 'REUNION',
        GP: 'GUADELOUPE',
        MQ: 'MARTINIQUE',
        GF: 'GUYANE',
        YT: 'MAYOTTE',
    };
    for (const code of Object.keys(words))
        for (const word of wordSet(words[code])) codes.set(word, code);
    return codes;
})();

/**
 * The code a category tag says — a code, a French word, a country or language
 * name — or null when it says none ("VOD", "4K", "NETFLIX"). A short code is
 * shown as written ("AR", "GER").
 */
function tagCode(tag: string | null): string | null {
    if (!tag) return null;
    if (FRENCH_TAGS.has(tag)) return FRENCH_WORD_CODES.get(tag) ?? tag;
    if (!isForeignTag(tag)) return null;
    return tag.length <= 3
        ? tag
        : (getForeignNames().get(tag) ?? tag.replace(/ /g, ''));
}

const categoryCodes = new Map<string, string | null>();

/**
 * The language a category names, as a code: "VOD | AR | ACTION" → "AR",
 * "VOD - COLLECTION [DE]" → "DE", "EU | FRANCE SPORT" → "FR", "VOD - ENGLISH
 * 4K" → "EN". The old Aurora's D1202 (`langueDeCategorie`), on this file's
 * reading of a category (`isForeignLanguageCategory`): the head tag, then the
 * bracketed tags at the end, then a French word, then a country or language
 * name anywhere. A name in another script it has no name for says which
 * language it cannot tell: null, nothing made up. Kept per name, as the
 * verdicts are.
 */
export function categoryLanguageCode(
    name: string | null | undefined
): string | null {
    if (!name) return null;
    const known = categoryCodes.get(name);
    if (known !== undefined) return known;
    const code = readCategoryCode(name);
    if (categoryCodes.size >= 50_000) categoryCodes.clear();
    categoryCodes.set(name, code);
    return code;
}

function readCategoryCode(name: string): string | null {
    const upper = foldUpper(name);
    const head = tagCode(categoryHeadTag(upper));
    if (head) return head;
    for (const tag of categoryTrailingTags(upper)) {
        const code = tagCode(tag);
        if (code) return code;
    }
    const words = nameKey(name).split(' ');
    const french = words.find((word) => FRENCH_WORDS.has(word));
    if (french) return FRENCH_WORD_CODES.get(french) ?? french;
    if (OTHER_SCRIPT.test(name)) return null;
    return foreignNameCode(words);
}

/**
 * A title's language, as a code: its own tag first ("FR - Dune" → "FR"),
 * otherwise its category's (D1202). The old Aurora's third step, "FR" for a
 * title heard in French (D818), needs the audio probe Aurora does not have
 * here (see the header). Null: nothing tells.
 */
export function titleLanguageOrCategory(
    title: string | null | undefined,
    categoryName: string | null | undefined
): string | null {
    return (
        titleLanguageLabel(title).language ?? categoryLanguageCode(categoryName)
    );
}
