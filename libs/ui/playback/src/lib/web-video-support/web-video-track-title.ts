/**
 * 3R-NOMS-PISTES-REDITE-F5 (9 Dec 2026): a track's own title, without what
 * its menu line already says and what tells the viewer nothing. Files name
 * their tracks « French - AAC LC 2.0 @ 128 kb/s » or « French SDH - SubRip »;
 * the line read « Français · French SDH - SubRip ». The language's own names
 * and the format leave the title: « Français · SDH », « Anglais ». One rule
 * for every menu — the sound, the film's subtitles, the engines' subtitles —
 * on the PC and on the phone.
 */

/** The parts of a title: « French - AAC », « VFF | 5.1 », « Français · SDH ». */
const SEPARATOR = /(\s+[-–—|/·]\s+)/u;

/**
 * A codec, a subtitle format or the ordinary channel count: never what a
 * track is. Surround (« 5.1 », « 7.1 », « Atmos ») is not one of them — it
 * tells a VF 5.1 from a stereo VF.
 */
const FORMAT =
    /(?<![\p{L}\p{N}])(?:he-?aac(?:\s?v2)?|aac(?:[\s-]lc)?|e-?ac-?3|ac-?3|dd\+|ddp|dd|dolby(?:\s+digital(?:\s+plus)?)?|true\s?hd|dts(?:-hd)?(?:[\s-](?:ma|hra?))?|flac|opus|mp[23]|l?pcm|vorbis|sub\s?rip|srt|ssa|ass|hdmv(?:\s+pgs)?|pgs|vob\s?sub|web\s?vtt|vtt|st[eé]r[eé]o|mono|[12]\.0)(?![\p{L}\p{N}])/giu;

/** A bit rate, a sampling rate, a depth: « @ 128 kb/s », « 48 kHz », « 24-bit ». */
const RATE =
    /(?:@\s*)?(?<![\p{L}\p{N}.,])\d+(?:\s\d{3})*(?:[.,]\d+)?\s*(?:[km]?(?:b\/s|bps|bits?\/s)|k?hz|-?bits?)(?![\p{L}\p{N}])/giu;

/** What a format part may keep: the surround it states. */
const SURROUND = /^(?:[5-7]\.1|atmos)$/iu;

/** Punctuation left at either end once words are gone. */
const EDGE_PUNCTUATION = /^[\s\-–—|/·,;:@+]+|[\s\-–—|/·,;:@+]+$/gu;

/** A whole remainder in brackets: « (forcés) », « [Completos] ». */
const WRAPPED = /^\(([^()]*)\)$|^\[([^[\]]*)\]$/u;

/** One word of a title, its punctuation apart: « (French) ». */
interface TitleWord {
    text: string;
    lead: string;
    trail: string;
    key: string;
}

/** Without accents nor case: « Inglés » is « ingles », « FRANÇAIS » « francais ». */
function fold(text: string): string {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

// A word comes from `split(/\s+/)`: no line break in it, so `.` needs no `s`
// flag — which the libraries' spec checks, compiled for es2016, refuse (TS1501).
function titleWord(text: string): TitleWord {
    const [, lead = '', core = '', trail = ''] =
        /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(text) ?? [];
    return { text, lead, trail, key: fold(core) };
}

/**
 * The words of a part that name the track's language, taken out; the part
 * itself when it holds none.
 */
function withoutNames(text: string, names: readonly string[][]): string {
    const words = text.split(/\s+/).filter(Boolean).map(titleWord);
    const kept: string[] = [];
    let found = false;
    // The words a name of several words already took: one pass, never a
    // loop that a wrong step could keep turning.
    let skip = 0;
    words.forEach((word, index) => {
        if (skip > 0) {
            skip -= 1;
            return;
        }
        const name = names.find((keys) =>
            keys.every((key, offset) => words[index + offset]?.key === key)
        );
        if (name) {
            const last = words[index + name.length - 1] as TitleWord;
            kept.push(word.lead + last.trail);
            skip = name.length - 1;
            found = true;
        } else {
            kept.push(word.text);
        }
    });
    return found ? kept.join(' ') : text;
}

/** A part without stray punctuation, empty brackets or wrapping brackets. */
function tidy(text: string): string {
    const bare = text
        .split(/\s+/)
        .filter((word) => /[\p{L}\p{N}()[\]]/u.test(word))
        .join(' ')
        .replace(/\(\s*\)|\[\s*\]/g, '')
        .replace(/\s+/g, ' ')
        .replace(EDGE_PUNCTUATION, '');
    const wrapped = WRAPPED.exec(bare);
    return wrapped ? (wrapped[1] ?? wrapped[2] ?? '').trim() : bare;
}

/**
 * One part of a title: its format out (a part that held only a format keeps
 * its surround alone: « E-AC3 5.1 » → « 5.1 », « AAC LC 2.0 @ 128 kb/s » →
 * nothing), then the language's names; a part that lost nothing stays as
 * it was.
 */
function cleanPart(part: string, names: readonly string[][]): string {
    const bare = part.replace(RATE, ' ').replace(FORMAT, ' ');
    const words = bare.split(/\s+/).filter(Boolean);
    const onlyFormat =
        bare !== part &&
        !words.some((word) => !SURROUND.test(word) && /\p{L}/u.test(word));
    const left = withoutNames(
        onlyFormat
            ? words.filter((word) => SURROUND.test(word)).join(' ')
            : bare,
        names
    );
    return left === part ? part : tidy(left);
}

/**
 * A track's title without its format nor the names of its language
 * (`languageNames`: its code, its name in any words — the caller knows
 * them): « French SDH - SubRip » → « SDH », « Castellano E-AC3 5.1 » →
 * « Castellano 5.1 », « English - AAC LC 2.0 @ 128 kb/s » → « ». A title
 * with nothing to take out comes back as it was, trimmed; one that lost
 * words starts with a capital (« FRANÇAIS (forcés) » → « Forcés »).
 */
export function cleanTrackTitle(
    title: string,
    languageNames: readonly string[]
): string {
    const original = title.trim();
    const names = languageNames
        .map((name) => fold(name).split(/\s+/).filter(Boolean))
        .filter((keys) => keys.length > 0)
        .sort((a, b) => b.length - a.length);
    const parts = original.split(SEPARATOR);
    let line = '';
    // `split` keeps the separators at the odd places: the parts are the even.
    parts.forEach((text, index) => {
        if (index % 2 === 1) {
            return;
        }
        const part = cleanPart(text, names);
        if (part) {
            line = line ? `${line}${parts[index - 1] ?? ' '}${part}` : part;
        }
    });
    return line === original
        ? original
        : line.charAt(0).toUpperCase() + line.slice(1);
}

/** Placeholders, not names: « Subtitle 3 », « Sous-titres », a handler. */
const GENERIC_SUBTITLE_TITLE =
    /handler?$|^(?:subtitles?|subs?|sous-titres?|captions?|text|texte|track|piste)(?: ?(?:track|piste))? ?\d*$/i;

/**
 * A subtitle track's own title, cleaned (`cleanTrackTitle`); `''` when it
 * is a placeholder or only named its language — the film's tracks and the
 * engines' alike.
 */
export function ownSubtitleTitle(
    title: string,
    languageNames: readonly string[]
): string {
    const own = cleanTrackTitle(title, languageNames);
    return GENERIC_SUBTITLE_TITLE.test(own) ? '' : own;
}
