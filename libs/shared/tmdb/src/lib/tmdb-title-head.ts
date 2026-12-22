import {
    LANGUAGE_PREFIX,
    normalizeTitle,
    withoutDirectionMarks,
} from '@iptvnator/shared/interfaces';

/**
 * 3B-TITRES-TMDB-SOUS-TITRE (7 Dec 2026; S2-17 (b), measured by the 5th window
 * on 29 Nov 2026: 33 cards whose name with its subtitle TMDB does not know,
 * none found): « NF - Tiger King: Murder, Mayhem and Madness » is
 * « Tiger King » at TMDB. The head is the name before its first separator —
 * « : » followed by a space, spaces before it allowed (« Tarzan 2 :
 * L'Enfance », « Power Rangers: Cosmic Fury »), or a dash between two spaces
 * (« Vaka - Les Éveillés ») —, never « Re:Zero » nor « Spider-Man ». The
 * language prefix goes first, or the dash of « FR - » would be the separator;
 * the colons are gone once the name is cleaned for the search, so the cut is
 * made on the provider's name.
 */
const HEAD_SEPARATOR = /\s*:\s+|\s+[-–—]\s+/;
const LETTER = /\p{L}/u;

/**
 * The head of a subtitled provider name, without its direction marks and
 * one language prefix, trimmed; null when the name has no separator, when
 * the head or what follows it has no letter (« 24 : Live Another Day »), or
 * when the head reads as the whole name once cleaned (« Tiger King -
 * Saison 2 »: the whole name was already searched). A tag of two or three
 * capitals or digits, with a capital (« FBI: Most Wanted », « 4K: … »),
 * before « : » is read as a language prefix, as `normalizeTitle` reads it: at
 * worst one more search, refused by the poster.
 */
export function providerTitleHead(providerTitle: string): string | null {
    const name = withoutDirectionMarks(providerTitle);
    const untagged = name.replace(LANGUAGE_PREFIX, '');
    const separator = HEAD_SEPARATOR.exec(untagged);
    if (!separator) return null;
    const head = untagged.slice(0, separator.index).trim();
    const rest = untagged.slice(separator.index + separator[0].length);
    if (!LETTER.test(head) || !LETTER.test(rest)) return null;
    return normalizeTitle(head) === normalizeTitle(name) ? null : head;
}
