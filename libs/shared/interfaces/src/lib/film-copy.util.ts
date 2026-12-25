import { duplicateTitleKey } from './duplicate-title-key.util';
import {
    titleLanguagePrefix,
    unambiguousCategoryLanguage,
} from './vod-source-language.util';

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
const NON_PRINTABLE_ASCII = /[^ -~]/;

/** Folded as `normalizeTitleKeys` does, its words not cut yet. */
function foldTitleLetters(title: string): string {
    return title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/ς/g, 'σ');
}

/**
 * The words of a title's normalized `name` that the title index can be asked
 * for: those that stand whole in the title. `normalizeTitleKeys` cuts a word
 * at each mark that is not a Latin, Greek or Cyrillic accent (« العائلة » →
 * "العاي لة", « ガンダム » → "カ ンタ ム") and takes the Korean syllables to
 * pieces; the index holds the title uncut, so such a piece finds nothing, not
 * even its own title.
 */
export function titleIndexWords(name: string, title: string): string {
    if (!NON_PRINTABLE_ASCII.test(title)) {
        return name;
    }
    const whole = new Set(
        foldTitleLetters(title)
            .normalize('NFC')
            .split(/[^\p{L}\p{N}\p{M}]+/u)
    );
    return name
        .normalize('NFC')
        .split(' ')
        .filter((word) => whole.has(word))
        .join(' ');
}

/** A film as its copies share it. */
export interface FilmCopy {
    readonly key: string;
    /** The words of its name the title index finds (`titleIndexWords`). */
    readonly words: string;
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
 * whole word of three letters has none: the title index could not find its
 * copies.
 *
 * Apart from `duplicateTitleKey`, which the page loads at startup: only the
 * PC's database asks for this one and the languages it reads.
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
    const words = titleIndexWords(name, title);
    if (
        words.split(' ').every((word) => word.length < MIN_INDEXED_WORD_LENGTH)
    ) {
        return null;
    }
    // Cut as `normalizeTitleKeys` does, for the name's words to leave.
    const others = foldTitleLetters(title)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== '' && !PICTURE_WORDS.has(word));
    for (const word of [...name.split(' '), year]) {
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
        words,
        year,
    };
}
