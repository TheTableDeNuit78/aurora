import type { TitleDisplay } from './content-title-display.util';

/**
 * C144 a (Hugo, 25 Nov 2026 at 16:01: « tout les trucs dans RÉCEMMENT AJOUTER
 * [FR] vont avec les titres francais peut importe si c'est vrai » ; 16:22:
 * « C144A »): a film's or series' name in the app's language, from TMDB, on
 * every card — « L'Odyssée » for the provider's « FR - The Odyssey (2026) ».
 *
 * The renderer installs the lookup (its background pass); the database worker
 * never does, so its search, matching and stored titles keep the provider's
 * name. The lookup may read an Angular signal: every `computed` that calls
 * `titleDisplay` then follows it, and a card renames itself when its title
 * arrives, without a card of its own changing.
 */
/** `tmdb_metadata.lookup_key` of a card's name: « cardTitle:<provider's name> ». */
export const CARD_TITLE_LOOKUP_PREFIX = 'cardTitle:';
/** C161 c: a confident match's poster, « cardPoster:<provider's name> ». */
export const CARD_POSTER_LOOKUP_PREFIX = 'cardPoster:';
/**
 * C320 b: a found card's TMDB original title (`original_title` of a film,
 * `original_name` of a series), kept beside its name: searched by, never worn.
 */
export const CARD_ORIGINAL_LOOKUP_PREFIX = 'cardOriginal:';
/** The interface speaks French or English; the names are asked in French. */
export const CARD_TITLE_LANGUAGE = 'fr-FR';

/**
 * 3B-TITRES-TMDB-INVISIBLE (Hugo, 3 Dec 2026 at 13:57: « Je te donne mon go
 * pour coder ta question 5 »): some of TMDB's French names begin with an
 * invisible direction mark — « ‹LRM›La Bataille d’Oslo », « ‹LRM›Les
 * Justiciers de l'Ombre », 2 of the 3 193 names of the real catalogue. A
 * card's name wears none: the zero-width space, the left-to-right and
 * right-to-left marks, the embeddings, overrides and isolates, the byte order
 * mark. The joiners U+200C and U+200D stay, words need them.
 */
const DIRECTION_MARKS = /[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/**
 * The name without its invisible direction marks, wherever they are, trimmed;
 * '' when it was made only of them. Written and read names go through it
 * (`setTmdbCardTitles`, `getTmdbCardTitles`, the searches' names), so the
 * names already in the base are cleaned on reading, without a migration.
 */
export function withoutDirectionMarks(name: string): string {
    return name.replace(DIRECTION_MARKS, '').trim();
}

/** A shown film or series TMDB has no fresh verdict on. */
export interface TmdbCardTitleCandidate {
    /** The provider's name, as the cards are given it. */
    readonly title: string;
    readonly type: 'movie' | 'series';
    /**
     * S2-17: the provider's poster address, when one of its rows has TMDB's own
     * (`https://image.tmdb.org/t/p/…`) — it parts same-titled, same-year
     * namesakes; null or absent otherwise.
     */
    readonly providerPoster?: string | null;
    /**
     * C320 b: a match already found (its TMDB number) that has no original
     * title kept yet — asked once by its number, never searched again; absent
     * or null otherwise.
     */
    readonly tmdbId?: number | null;
}

/** What the background pass learnt of one, written by batch. */
export interface TmdbCardTitleVerdict extends TmdbCardTitleCandidate {
    readonly tmdbId: number | null;
    /** TMDB's name to wear, or null (no match, or nothing new to say). */
    readonly name: string | null;
    /**
     * C161 c: the match's poster file (« /abc.jpg »), null: TMDB has none;
     * absent: not asked (the last one kept stays).
     */
    readonly poster?: string | null;
    /**
     * C320 b: the match's original title (`original_title` of a film,
     * `original_name` of a series), only searched by, never worn; null: none
     * (no match, or the provider's own data chosen); absent: not asked (the
     * last one kept stays).
     */
    readonly original?: string | null;
}

/** C161 c: what the database knows of a card's TMDB poster. */
export interface TmdbCardPosterAnswer {
    /** TMDB's file, or null: none, or no confident match. */
    readonly path: string | null;
    /** The match whose poster was never kept: asked once by its number. */
    readonly askId: number | null;
    /** False while the pass has not judged the name yet. */
    readonly judged: boolean;
}

export type CardTitleTranslator = (
    providerTitle: string
) => string | null | undefined;

let translator: CardTitleTranslator | null = null;

export function setCardTitleTranslator(next: CardTitleTranslator | null): void {
    translator = next;
}

/**
 * TMDB's name for `providerTitle` in the app's language, or null. Without its
 * direction marks: the background pass keeps the names it has just written as
 * TMDB gave them until it reads the base again.
 */
export function cardTitleTranslation(
    providerTitle: string | null | undefined
): string | null {
    if (!translator || !providerTitle) return null;
    const name = translator(providerTitle);
    return name ? withoutDirectionMarks(name) || null : null;
}

/** Between two names searched as one text: no typed term spans them. */
const NAMES_APART = '\u0001';

/**
 * 3R-LISTE-CHERCHE-TITRE-MONTRE-F1: what a film or a series is searched by in
 * the app's own lists — the provider's title and, when TMDB named its card,
 * that name too: « Le Masque » finds « FR - The Masked Scammer (2022) », whose
 * card reads « Le Masque (2022) ». Never for a channel, which may share a
 * film's name. Reads the translator's signal, as `cardTitleTranslation`.
 */
export function searchedTitleText(providerTitle: string): string {
    const shown = cardTitleTranslation(providerTitle);
    return shown ? providerTitle + NAMES_APART + shown : providerTitle;
}

/**
 * Scripts a title is written in, one group each; Chinese and Japanese share
 * their characters. A letter of none of them is no Latin letter either.
 */
const SCRIPTS: readonly RegExp[] = [
    /\p{Script=Latin}/u,
    /\p{Script=Cyrillic}/u,
    /\p{Script=Greek}/u,
    /\p{Script=Arabic}/u,
    /\p{Script=Hebrew}/u,
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]/u,
    /\p{Script=Hangul}/u,
    /\p{Script=Thai}/u,
    /\p{Script=Devanagari}/u,
    /\p{Script=Armenian}/u,
    /\p{Script=Georgian}/u,
];
const LATIN = SCRIPTS[0];
const LETTER = /\p{L}/gu;

/**
 * TMDB answers with the original title when it has no French one (« 오징어
 * 게임 » for « Squid Game »): a title the user may not read. Taken only when
 * each of its letters is Latin, or of a script the provider's name already
 * uses; a letter of a script left unnamed above never passes. The sheet's rule
 * since 21 Nov 2026, shared with the cards.
 */
export function titleReadableBeside(
    tmdbTitle: string,
    providerName: string
): boolean {
    for (const letter of tmdbTitle.match(LETTER) ?? []) {
        if (LATIN.test(letter)) continue;
        const script = SCRIPTS.find((group) => group.test(letter));
        if (!script || !script.test(providerName)) return false;
    }
    return true;
}

/** Case and accents aside: « Amélie » and « AMELIE » say the same thing. */
export function sameTitleWords(a: string, b: string): boolean {
    const fold = (text: string) =>
        text
            .normalize('NFD')
            .replace(/\p{M}/gu, '')
            .toLocaleLowerCase()
            .replace(/\s+/g, ' ')
            .trim();
    return fold(a) === fold(b);
}

/** A platform's tag the display keeps at the head (« A+ - », « D+ - »). */
const LEADING_TAG = /^\s*[\p{Lu}\p{N}]{1,3}\+?\s*[-–|]\s+/u;

/**
 * The cards' rule (C144 a): the same letters and digits, punctuation, spaces,
 * case and accents aside, the provider's leading tag set apart. « Star Trek :
 * Section 31 » for « Star Trek: Section 31 », « Moulin Rouge ! », a curly
 * apostrophe, « Watch the Sound… » for « A+ - Watch the Sound… »: no French
 * name, the card keeps the provider's (the trial on 200 titles, 25 Nov 2026 at
 * 19:13: 6 of the 22 names were only these). The sheet keeps `sameTitleWords`.
 */
export function sameTitleLetters(
    tmdbTitle: string,
    providerName: string
): boolean {
    const letters = (text: string) =>
        text
            .normalize('NFD')
            .replace(/\p{M}/gu, '')
            .toLocaleLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, '');
    const tmdb = letters(tmdbTitle);
    if (tmdb === letters(providerName)) return true;
    const untagged = providerName.replace(LEADING_TAG, '');
    return untagged !== providerName && tmdb === letters(untagged);
}

const translatedOf = new WeakMap<TitleDisplay, TitleDisplay>();

/**
 * The provider's display with TMDB's name in place of its own: the showcase's
 * big title is the translation; under the poster it takes the name's place and
 * keeps what the card kept around it — the closing year, the account's
 * country, a provider's tag (« The Odyssey (2026) » → « L'Odyssée (2026) »).
 * The language label and the year stay the provider's. Kept per display, so a
 * card asking again gets the same object.
 */
export function translatedTitleDisplay(
    display: TitleDisplay,
    translated: string
): TitleDisplay {
    const known = translatedOf.get(display);
    if (known?.name === translated) return known;
    const at = display.cardName.indexOf(display.name);
    const cardName =
        at >= 0
            ? `${display.cardName.slice(0, at)}${translated}${display.cardName.slice(at + display.name.length)}`
            : display.year !== null
              ? `${translated} (${display.year})`
              : translated;
    const result: TitleDisplay = { ...display, name: translated, cardName };
    translatedOf.set(display, result);
    return result;
}
