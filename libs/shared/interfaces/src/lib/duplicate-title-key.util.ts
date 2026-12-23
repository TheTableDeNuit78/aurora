import { extractSeasonFromTitle } from './season-marker.util';
import {
    LANGUAGE_PREFIX,
    normalizeTitleKeys,
    WRAPPED_TAG_PREFIX,
} from './title-normalization.util';
import {
    titleLanguagePrefix,
    unambiguousCategoryLanguage,
} from './vod-source-language.util';

/** Shorter names are too bare to call two rows one title (the old Aurora's rule). */
const MIN_DUPLICATE_NAME_LENGTH = 3;

/** "Dune (2021)", "Dune [2021]": the release tag, read before brackets go. */
const BRACKETED_YEAR = /[([{]\s*(19\d{2}|20\d{2})\s*[)\]}]/;

/**
 * The key under which two catalog rows are one title listed twice — "Dune
 * (2021) 4K" and "Dune (2021) FHD VOSTFR" — for the old toolbar's « Sans
 * doublons » (C61 2 B, Hugo, 18 Nov 2026 at 12:55; `films.md` § 2.2 point 9).
 * Empty when the row must never merge.
 *
 * Built on `normalizeTitleKeys` (quality, language and bracket tags gone),
 * and stricter than the old key on purpose — a hidden copy cannot be found
 * again, a duplicate left in view costs nothing, so a miss beats a wrong
 * merge:
 * - the provider's leading prefix stays ("FR - Dune" and "PL - Dune" are two
 *   dubs), as the old key kept it;
 * - the release year stays: the old key dropped it and merged "Dune (1984)"
 *   with "Dune (2021)". A row without a year never joins one with a year;
 * - the season stays ("The Boys s04" and "s05" list other episodes), where
 *   `normalizeTitle` strips it.
 */
export function duplicateTitleKey(raw: string | null | undefined): string {
    if (!raw) {
        return '';
    }
    const head =
        raw.match(WRAPPED_TAG_PREFIX)?.[0] ??
        raw.match(LANGUAGE_PREFIX)?.[0] ??
        '';
    const keys = normalizeTitleKeys(raw);
    const bracketed = raw.match(BRACKETED_YEAR);
    // With a bracketed tag, a trailing number belongs to the name
    // ("Blade Runner 2049 (2017)"); without one, it is the release tag.
    const name = bracketed ? keys.exact : keys.base;
    if (name.replace(/\s/g, '').length < MIN_DUPLICATE_NAME_LENGTH) {
        return '';
    }
    const year = bracketed ? Number(bracketed[1]) : keys.trailingYear;
    return [
        head.replace(/[^A-Z0-9+]/g, ''),
        name,
        year ?? '',
        extractSeasonFromTitle(raw) ?? '',
    ].join('|');
}

/** The picture's quality: all that may tell two copies of one film apart. */
const PICTURE_WORDS: ReadonlySet<string> = new Set([
    '4k',
    'uhd',
    'fhd',
    'hd',
    'sd',
    'hdr',
    'hdr10',
    'hevc',
    'h264',
    'h265',
    'x264',
    'x265',
    '480p',
    '720p',
    '1080p',
    '2160p',
]);
/** The title index reads three letters at a time. */
const MIN_INDEXED_WORD_LENGTH = 3;

/** A film as its copies share it. */
export interface FilmCopy {
    readonly key: string;
    /** Its name, folded as `normalizeTitleKeys` folds it. */
    readonly name: string;
    /** The year its title says, or ''. */
    readonly year: string;
}

/**
 * The film two catalog rows are copies of (idea 118, Hugo, 23 Dec 2026): the
 * search shows one, « Sources » on its sheet offers the others. Null when the
 * row must never merge.
 *
 * Nobody asked for it, unlike « Sans doublons »: stricter than
 * `duplicateTitleKey`, which it is built on. Only the picture's quality may
 * differ. The language is the title's own, else its category's: an English
 * copy never stands for the French one. Any other word stays in the key —
 * « VOSTFR » beside « VF », « (ES) », « Director's Cut ». A name without a
 * word of three letters has none: the title index could not find its copies.
 */
export function filmCopyOf(
    title: string | null | undefined,
    categoryName: string | null | undefined
): FilmCopy | null {
    const duplicateKey = duplicateTitleKey(title);
    if (!title || !duplicateKey) {
        return null;
    }
    const [, name, year] = duplicateKey.split('|');
    const nameWords = name.split(' ');
    if (nameWords.every((word) => word.length < MIN_INDEXED_WORD_LENGTH)) {
        return null;
    }
    // Folded as `normalizeTitleKeys` does, for the name's words to leave.
    const others = title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/ς/g, 'σ')
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== '' && !PICTURE_WORDS.has(word));
    for (const word of [...nameWords, year]) {
        const at = others.indexOf(word);
        if (at >= 0) {
            others.splice(at, 1);
        }
    }
    const language =
        titleLanguagePrefix(title) ??
        unambiguousCategoryLanguage([categoryName]) ??
        '';
    return {
        key: [duplicateKey, language, others.sort().join(' ')].join('|'),
        name,
        year,
    };
}

/**
 * The rows left once each duplicate title keeps its first copy, in the
 * list's own order; rows without a key all stay. `keyOf` gives a row's
 * `duplicateTitleKey`, and may cache it per row.
 */
export function mergeDuplicateTitles<T>(
    items: readonly T[],
    keyOf: (item: T) => string
): readonly T[] {
    const seen = new Set<string>();
    const kept = items.filter((item) => {
        const key = keyOf(item);
        if (!key) {
            return true;
        }
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
    return kept.length === items.length ? items : kept;
}
