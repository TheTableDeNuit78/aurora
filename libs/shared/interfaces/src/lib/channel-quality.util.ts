/**
 * What a channel's name says of its picture, and not of the channel: « TF1
 * FHD », « |4K| TF1 », « TF1 HDR/UHD/4K ». « +1 » (another hour) is a channel of
 * its own and is no quality. Direct's versions (C235 b, idea 44) are read with
 * these, and the tile that shows « FHD » in its button writes the name without.
 */
const MARKS: ReadonlySet<string> = new Set([
    'hd',
    'fhd',
    'uhd',
    'sd',
    '4k',
    '8k',
    'hevc',
    'h265',
    'h.265',
    'hdr',
    'raw',
    'lq',
    'hq',
    '50fps',
    '60fps',
]);
/** « ᴴᴰ », « ⁴ᴷ »: 451 of Hugo's channels say it in raised letters. */
const RAISED = /[\u1d2c-\u1dbf\u2070-\u209f]/u;

/**
 * The mark a name ends with, folded, and where the name stops before it; null
 * for none. Its last word looked up in a list: an expression tried at each
 * space cost « Tout » 90 ms on 21 855 channels. `text`: no space at its end.
 */
export function channelQualityAtEnd(
    text: string
): { readonly mark: string; readonly end: number } | null {
    let end = Math.max(text.lastIndexOf(' '), text.lastIndexOf('/'));
    if (end < 0) return null;
    let word = text.slice(end + 1);
    if (word.length < 2 || word.length > 6) return null;
    if (RAISED.test(word)) word = word.normalize('NFKC');
    if (word.endsWith('+')) word = word.slice(0, -1);
    const mark = word.toLowerCase();
    if (!MARKS.has(mark)) return null;
    while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '/')) end--;
    return { mark, end };
}
/** A mark written before the name, in bars. */
export const CHANNEL_QUALITY_AT_START =
    /^\|\s*(4k|8k|uhd|fhd|hd|sd|hdr|hevc)\s*\|\s*/iu;

/** « TF1 FHD HEVC » → « TF1 »; a name that is only a quality stays whole. */
export function channelNameWithoutQuality(name: string): string {
    let shown = name
        .replace(/\s+/gu, ' ')
        .trim()
        .replace(CHANNEL_QUALITY_AT_START, '');
    let quality: ReturnType<typeof channelQualityAtEnd>;
    while ((quality = channelQualityAtEnd(shown))) {
        shown = shown.slice(0, quality.end);
    }
    return shown || name;
}
