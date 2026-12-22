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
/** The interface speaks French or English; the names are asked in French. */
export const CARD_TITLE_LANGUAGE = 'fr-FR';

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

/** TMDB's name for `providerTitle` in the app's language, or null. */
export function cardTitleTranslation(
    providerTitle: string | null | undefined
): string | null {
    if (!translator || !providerTitle) return null;
    return translator(providerTitle)?.trim() || null;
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
