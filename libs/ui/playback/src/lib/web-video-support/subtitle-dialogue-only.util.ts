/**
 * Idea 18, « Dialogue only »: what subtitles for the deaf add to the words —
 * the sounds, the music, who speaks — taken off, as mpv's `sub-filter-sdh`
 * does, set for French subtitles. A real sentence is never cut: in doubt, a
 * note stays.
 */

/** `<i>`, `<v Jean>`, `{\an8}`: drawn as nothing, so never a word. */
const TAGS = /<[^>]*>|\{\\[^}]*\}/g;

/** What may come before the first word of a line. */
const LINE_START = '(?:<[^>]*>|\\{\\\\[^}]*\\}|[\\s\\u2013\\u2014-])*';

/** `[porte qui claque]`, even over two lines, with the spaces around it. */
const BRACKETS = /[ \u00a0]*\[[^[\]]*\][ \u00a0]*/g;

/** `(RIRES)`: parentheses without one small letter. */
const CAPITAL_PARENTHESES = /[ \u00a0]*\([^()\p{Ll}]*\)[ \u00a0]*/gu;

/** Up to a point where a sentence may start: « le train (SNCF) » is not one. */
const SENTENCE_START = new RegExp(`(?:^|[\\n.!?\u2026:»"”])${LINE_START}$`);

/** `JEAN : `, `- HOMME 1 : `, `JEAN (OFF) : `; never `10:30` nor `HTTP://`. */
const SPEAKER = new RegExp(
    `^(${LINE_START})([\\p{Lu}\\d][^\\p{Ll}:!?\u2026<>{}]*?)[ \\u00a0\\u202f]*:(?![\\d/])\\s*(.*)$`,
    'u'
);

/** The colon a name in brackets leaves: `[JEAN] : Bonjour`. */
const LONE_COLON = new RegExp(`^(${LINE_START}):\\s+`);

/** Nothing said: spaces, dashes, notes of music. */
const NO_WORD = /^[\s\u2013\u2014\u2669-\u266c-]*$/;

/**
 * The words of a subtitle; '' when it only described sounds, and must not be
 * drawn at all. Without anything to take off, the very same text.
 */
export function dialogueOnly(text: string): string {
    const lines = withoutNotes(text).split('\n');
    const kept: string[] = [];
    // The tags of a line taken off: an <i> opened there still counts.
    let tags = '';
    lines.forEach((line, index) => {
        const words = withoutSpeaker(line, lines.slice(index + 1).join('\n'));
        if (NO_WORD.test(words.replace(TAGS, ''))) {
            tags += (words.match(TAGS) ?? []).join('');
            return;
        }
        kept.push(tags + words);
        tags = '';
    });
    return kept.length > 0 ? kept.join('\n') + tags : '';
}

function withoutNotes(text: string): string {
    return text
        .replace(BRACKETS, spaceLeft)
        .replace(
            CAPITAL_PARENTHESES,
            (note: string, offset: number, whole: string) =>
                countCapitals(note) > 1 &&
                SENTENCE_START.test(whole.slice(0, offset))
                    ? spaceLeft(note, offset, whole)
                    : note
        );
}

/** One space where a note stood between two words of a line, else none. */
function spaceLeft(note: string, offset: number, whole: string): string {
    const before = whole.charAt(offset - 1);
    const after = whole.charAt(offset + note.length);
    return /[^\n>]/.test(before) && /[^\n.,]/.test(after) ? ' ' : '';
}

function withoutSpeaker(line: string, nextLines: string): string {
    const plain = line.replace(LONE_COLON, '$1');
    const found = SPEAKER.exec(plain);
    if (!found) {
        return plain;
    }
    const [, start, name, words] = found;
    // Three capitals: « PS : », « TV : » are words. And small letters after:
    // « ATTENTION : DANGER » is a sign, not somebody who speaks.
    return countCapitals(name) > 2 && /\p{Ll}/u.test(words || nextLines)
        ? start + words
        : plain;
}

function countCapitals(text: string): number {
    return (text.match(/\p{Lu}/gu) ?? []).length;
}
