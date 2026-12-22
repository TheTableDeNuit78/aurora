/** Short display names for the countries providers spell out in full. */
const SHORT_BY_CODE: Record<string, string> = {
    US: 'USA',
    GB: 'UK',
    AE: 'UAE',
    RU: 'Russia',
    KR: 'South Korea',
    KP: 'North Korea',
    CZ: 'Czechia',
    DE: 'Germany',
    FR: 'France',
    IR: 'Iran',
    SY: 'Syria',
    VN: 'Vietnam',
    TW: 'Taiwan',
    BO: 'Bolivia',
    VE: 'Venezuela',
    TZ: 'Tanzania',
    LA: 'Laos',
    MD: 'Moldova',
    MK: 'North Macedonia',
    CD: 'DR Congo',
    CG: 'Congo',
    FM: 'Micronesia',
    BN: 'Brunei',
    VA: 'Vatican',
};

const SHORT_BY_NAME: Record<string, string> = {
    'united states of america': 'USA',
    'united states': 'USA',
    usa: 'USA',
    'united kingdom': 'UK',
    'great britain': 'UK',
    'united arab emirates': 'UAE',
    'russian federation': 'Russia',
    россия: 'Россия',
    сша: 'США',
    'republic of korea': 'South Korea',
    'korea, republic of': 'South Korea',
    "korea, democratic people's republic of": 'North Korea',
    'korea, democratic people’s republic of': 'North Korea',
    'iran, islamic republic of': 'Iran',
    'bolivia, plurinational state of': 'Bolivia',
    'venezuela, bolivarian republic of': 'Venezuela',
    'tanzania, united republic of': 'Tanzania',
    'moldova, republic of': 'Moldova',
    'micronesia, federated states of': 'Micronesia',
    'congo, democratic republic of the': 'DR Congo',
    'congo, the democratic republic of the': 'DR Congo',
    'macedonia, the former yugoslav republic of': 'North Macedonia',
    'palestine, state of': 'Palestine',
    'virgin islands, british': 'British Virgin Islands',
    'virgin islands, u.s.': 'US Virgin Islands',
    'bonaire, sint eustatius and saba': 'Bonaire',
    'saint helena, ascension and tristan da cunha': 'Saint Helena',
    'gambia, the': 'Gambia',
    'bahamas, the': 'Bahamas',
    'czech republic': 'Czechia',
    'islamic republic of iran': 'Iran',
    'syrian arab republic': 'Syria',
    'viet nam': 'Vietnam',
    'taiwan, province of china': 'Taiwan',
    'lao people’s democratic republic': 'Laos',
    "lao people's democratic republic": 'Laos',
    'republic of moldova': 'Moldova',
    'the netherlands': 'Netherlands',
    'federal republic of germany': 'Germany',
};

/**
 * The ISO and TMDB spellings Unicode's English names do not have, with their
 * code — so a provider's « United States of America » is named in the app's
 * language too. Unicode's own English names (« Italy », « South Korea »)
 * need no entry.
 */
const CODE_BY_ENGLISH_NAME: Record<string, string> = {
    'united states of america': 'US',
    usa: 'US',
    uk: 'GB',
    'great britain': 'GB',
    uae: 'AE',
    'russian federation': 'RU',
    'republic of korea': 'KR',
    'korea, republic of': 'KR',
    "korea, democratic people's republic of": 'KP',
    'iran, islamic republic of': 'IR',
    'islamic republic of iran': 'IR',
    'bolivia, plurinational state of': 'BO',
    'venezuela, bolivarian republic of': 'VE',
    'tanzania, united republic of': 'TZ',
    'moldova, republic of': 'MD',
    'republic of moldova': 'MD',
    'micronesia, federated states of': 'FM',
    'congo, democratic republic of the': 'CD',
    'congo, the democratic republic of the': 'CD',
    'dr congo': 'CD',
    congo: 'CG',
    'macedonia, the former yugoslav republic of': 'MK',
    macedonia: 'MK',
    'palestine, state of': 'PS',
    'virgin islands, british': 'VG',
    'virgin islands, u.s.': 'VI',
    'bonaire, sint eustatius and saba': 'BQ',
    'saint helena, ascension and tristan da cunha': 'SH',
    'gambia, the': 'GM',
    'bahamas, the': 'BS',
    'czech republic': 'CZ',
    'syrian arab republic': 'SY',
    'viet nam': 'VN',
    'taiwan, province of china': 'TW',
    "lao people's democratic republic": 'LA',
    'the netherlands': 'NL',
    'federal republic of germany': 'DE',
    'libyan arab jamahiriya': 'LY',
    'holy see': 'VA',
    vatican: 'VA',
    "cote d'ivoire": 'CI',
    'brunei darussalam': 'BN',
    myanmar: 'MM',
    swaziland: 'SZ',
    turkey: 'TR',
    'kyrgyz republic': 'KG',
    'slovak republic': 'SK',
};

/**
 * Codes TMDB still gives to countries that are gone — « SU » the Soviet
 * Union, « YU » Yugoslavia, « XC » Czechoslovakia. Unicode answers them with
 * today's country (« SU » → « Russie », « YU » → « Serbie », measured under
 * ICU 78 on 21 Nov 2026), which is not where the film was made: their
 * TMDB name stays.
 */
const FORMER_COUNTRY_CODES: ReadonlySet<string> = new Set([
    'AN',
    'BU',
    'CS',
    'DD',
    'FX',
    'NT',
    'SU',
    'TP',
    'XC',
    'XG',
    'YD',
    'YU',
    'ZR',
]);

/**
 * The ES2020 `Intl.DisplayNames`, typed here: the web app compiles with the
 * ES2018 library, while every engine the app runs in has it (as
 * `age-rating-presentation.service.ts` does for the age chip's country).
 */
interface RegionNames {
    of(code: string): string | undefined;
}
const DisplayNamesCtor = (
    Intl as unknown as {
        DisplayNames?: new (
            locales: string[],
            options: {
                type: 'region';
                style?: 'long' | 'short';
                fallback: 'none';
            }
        ) => RegionNames;
    }
).DisplayNames;

const regionNamesByLanguage = new Map<
    string,
    { long: RegionNames; short: RegionNames } | null
>();

function regionNamesIn(
    language: string
): { long: RegionNames; short: RegionNames } | null {
    if (!regionNamesByLanguage.has(language)) {
        let names: { long: RegionNames; short: RegionNames } | null = null;
        try {
            names = DisplayNamesCtor
                ? {
                      long: new DisplayNamesCtor([language], {
                          type: 'region',
                          fallback: 'none',
                      }),
                      short: new DisplayNamesCtor([language], {
                          type: 'region',
                          style: 'short',
                          fallback: 'none',
                      }),
                  }
                : null;
        } catch {
            // A language tag this engine refuses: the names stay as given.
            names = null;
        }
        regionNamesByLanguage.set(language, names);
    }
    return regionNamesByLanguage.get(language) ?? null;
}

/**
 * « IT » in the app's language: « Italie ». Unicode's short form when it is a
 * word (« Hong Kong », « Palestine », « USA » in German), never an
 * abbreviation (« É.-U. » in French).
 */
function countryNameIn(code: string, language: string): string | null {
    if (!/^[A-Z]{2}$/.test(code) || FORMER_COUNTRY_CODES.has(code)) {
        return null;
    }
    const names = regionNamesIn(language);
    if (!names) {
        return null;
    }
    try {
        const short = names.short.of(code);
        if (short && !short.includes('.')) {
            return short;
        }
        return names.long.of(code) ?? null;
    } catch {
        return null;
    }
}

/** « St. Kitts & Nevis » and « Saint Kitts and Nevis » meet on one key. */
function englishNameKey(name: string): string {
    return name
        .trim()
        .toLowerCase()
        .replace(/[’`]/g, "'")
        .replace(/\s*&\s*/g, ' and ')
        .replace(/^st\.?\s+/, 'saint ')
        .replace(/\s+/g, ' ');
}

let codeByUnicodeEnglishName: Map<string, string> | null = null;

/** The code of a country a provider names in English, else undefined. */
function codeOfEnglishName(name: string): string | undefined {
    const key = englishNameKey(name);
    if (!key) {
        return undefined;
    }
    const known = CODE_BY_ENGLISH_NAME[key];
    if (known) {
        return known;
    }
    if (!codeByUnicodeEnglishName) {
        const names = new Map<string, string>();
        const english = regionNamesIn('en');
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        for (const first of letters) {
            for (const second of letters) {
                const code = first + second;
                if (!english || FORMER_COUNTRY_CODES.has(code)) {
                    continue;
                }
                for (const found of [
                    english.long.of(code),
                    english.short.of(code),
                ]) {
                    const foundKey = found ? englishNameKey(found) : '';
                    if (foundKey && !names.has(foundKey)) {
                        names.set(foundKey, code);
                    }
                }
            }
        }
        codeByUnicodeEnglishName = names;
    }
    return codeByUnicodeEnglishName.get(key);
}

/** English, or no language said: the short English names above. */
function isEnglish(language: string | null | undefined): boolean {
    return !language?.trim() || /^en(?:$|[-_])/i.test(language.trim());
}

/**
 * The country in a language other than English, by its code, else by the
 * code its English name gives; null when English, or unknown to Unicode.
 */
function localCountryName(
    name: string,
    code: string | null | undefined,
    language: string | null | undefined
): string | null {
    if (isEnglish(language)) {
        return null;
    }
    const knownCode =
        (code ?? '').trim().toUpperCase() || codeOfEnglishName(name);
    return knownCode ? countryNameIn(knownCode, (language ?? '').trim()) : null;
}

/**
 * Last parts of a place that name a country only when alone: « Atlanta,
 * Georgia » is a US state, « Georgia » a country — TMDB writes « Atlanta,
 * Georgia, USA » most of the time, and the state is never renamed.
 */
const STATE_OR_COUNTRY = new Set(['georgia']);

/**
 * A TMDB place (« Sydney, New South Wales, Australia ») with its country —
 * its last part, or its last two (« Seoul, Korea, Republic of ») — named in
 * `language` (« …, Australie »): TMDB writes places in English whatever the
 * language asked (#28 of window 5, 21 Nov 2026). The town and the region stay
 * as TMDB wrote them, Unicode names countries only; a country it does not
 * know (« USSR ») leaves the place whole.
 */
export function placeInLanguage(
    place: string | null | undefined,
    language?: string | null
): string {
    const trimmed = (place ?? '').trim();
    const parts = trimmed.split(',').map((part) => part.trim());
    for (const tail of [2, 1]) {
        if (parts.length < tail) {
            continue;
        }
        const country = parts.slice(-tail).join(', ');
        if (
            parts.length > tail &&
            STATE_OR_COUNTRY.has(englishNameKey(country))
        ) {
            continue;
        }
        const named = localCountryName(country, undefined, language);
        if (named) {
            return [...parts.slice(0, -tail), named].join(', ');
        }
    }
    return trimmed;
}

/**
 * "United States of America" → "USA", "GB" → "UK". Unknown names come back
 * trimmed, so the chip never loses a country it cannot shorten.
 *
 * In another language than English, the country is named in it — TMDB's
 * names are English whatever the language asked (« Italy » in a French
 * app, #16, 21 Nov 2026): by its code, else by the code its English name
 * gives; a name Unicode does not know stays as the provider wrote it.
 */
export function shortCountryName(
    name: string | null | undefined,
    code?: string | null,
    language?: string | null
): string {
    const trimmed = (name ?? '').trim();
    const local = localCountryName(trimmed, code, language);
    if (local) {
        return local;
    }
    const byCode = code ? SHORT_BY_CODE[code.trim().toUpperCase()] : undefined;
    if (byCode) {
        return byCode;
    }
    const byName = SHORT_BY_NAME[trimmed.toLowerCase()];
    if (byName) {
        return byName;
    }
    return trimmed || (code ?? '').trim().toUpperCase();
}

/** Canonical names that carry a comma themselves ("Korea, Republic of"). */
const COMMA_NAMES = new Set(
    Object.keys(SHORT_BY_NAME).filter((name) => name.includes(','))
);

/** Every country of a provider list, shortened (and named in `language`). */
export function shortCountryList(
    value: string | null | undefined,
    language?: string | null
): string[] {
    const parts: string[] = [];
    for (const group of (value ?? '').split(/[;/]/)) {
        parts.push(...splitCommaList(group));
    }
    return parts
        .map((part) => shortCountryName(part, undefined, language))
        .filter((part) => part.length > 0);
}

/** Splits on commas but keeps a known comma-bearing country name whole. */
function splitCommaList(value: string): string[] {
    const segments = value
        .split(',')
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0);
    const parts: string[] = [];
    for (let index = 0; index < segments.length; index++) {
        const joined = `${segments[index]}, ${segments[index + 1] ?? ''}`;
        if (COMMA_NAMES.has(joined.toLowerCase())) {
            parts.push(joined);
            index++;
        } else {
            parts.push(segments[index]);
        }
    }
    return parts;
}
