import { extractSeasonFromTitle } from './season-marker.util';
import {
    LANGUAGE_PREFIX,
    normalizeTitleKeysWithCopyMark,
    WRAPPED_TAG_PREFIX,
} from './title-normalization.util';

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
 *   `normalizeTitle` strips it;
 * - « HQ » after the year stays: the marked copy keeps its own line.
 */
export function duplicateTitleKey(raw: string | null | undefined): string {
    if (!raw) {
        return '';
    }
    const head =
        raw.match(WRAPPED_TAG_PREFIX)?.[0] ??
        raw.match(LANGUAGE_PREFIX)?.[0] ??
        '';
    const keys = normalizeTitleKeysWithCopyMark(raw);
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
