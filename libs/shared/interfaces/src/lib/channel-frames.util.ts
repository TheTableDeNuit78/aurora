/**
 * Idea 7, C104 A + B (Hugo, 22 Nov 2026 at 14:56: « tout les faux titres ,
 * cadres sup »; `CHOISIES.md:31-34`). Providers frame channel names:
 * « ##### SPORT ##### » is no channel but a section title filed among them,
 * « FR - TF1 FHD ◉ », « FR| DISNEY+ 5 - » or « - NO EVENT STREAMING - | … »
 * carry a frame at one end. The old Aurora took the frames off every name at
 * import (`src/main/xtream/mappers.ts:59-74`, `cleanLabel`). Adapted to
 * IPTVnator: only the words on screen change — the stored title, the search,
 * the guide matching and the history keep the provider's name —, read here
 * without a regular expression, as one pass over each end.
 *
 * A frame is a run, at the head or the end of the name, of the old rule's
 * characters: the ASCII symbols `| * = ~ # < > _ . -`, spaces, `· • « »`, the
 * dashes, and the drawing glyphs (arrows, shapes, boxes: U+2190-2BFF; general
 * punctuation and its invisible marks: U+2000-206F; private glyphs:
 * U+E000-F8FF). As in the old rule, a run counts when it holds a glyph or two
 * characters: « ◉ », « - » after a space, « ##### »; a lone « - » or « . »
 * glued to the name is no frame (« M6. » stays).
 */

/** One of the old rule's frame characters. */
function isFrameCode(code: number): boolean {
    if (code < 0x80) {
        return (
            code === 0x20 || // space
            (code >= 0x09 && code <= 0x0d) || // tab, line breaks
            code === 0x7c || // |
            code === 0x2a || // *
            code === 0x3d || // =
            code === 0x7e || // ~
            code === 0x23 || // #
            code === 0x3c || // <
            code === 0x3e || // >
            code === 0x5f || // _
            code === 0x2e || // .
            code === 0x2d // -
        );
    }
    return (
        code === 0xa0 || // no-break space
        code === 0xb7 || // ·
        code === 0xab || // «
        code === 0xbb || // »
        code === 0x3000 || // ideographic space
        code === 0xfeff || // byte order mark
        isGlyphCode(code)
    );
}

/** A drawing glyph or a general punctuation mark: a frame on its own. */
function isGlyphCode(code: number): boolean {
    return (
        (code >= 0x2000 && code <= 0x206f) ||
        (code >= 0x2190 && code <= 0x2bff) ||
        (code >= 0xe000 && code <= 0xf8ff)
    );
}

/** Spaces and invisible marks: part of a frame, never its visible sign. */
function isBlankCode(code: number): boolean {
    return (
        code === 0x20 ||
        (code >= 0x09 && code <= 0x0d) ||
        code === 0xa0 ||
        code === 0x3000 ||
        code === 0xfeff ||
        (code >= 0x2000 && code <= 0x200f) ||
        (code >= 0x2028 && code <= 0x202f) ||
        (code >= 0x205f && code <= 0x206f)
    );
}

/** A frame run, `[from, to)`, and how many visible signs it holds. */
interface FrameRun {
    readonly length: number;
    readonly visible: number;
}

/**
 * The frame run at one end (`step` 1: the head, -1: the end), if it counts:
 * a glyph, or two characters at least. Surrogate halves (emoji, flags) are
 * never frame characters: a flag stays.
 */
function frameRun(name: string, step: 1 | -1): FrameRun | null {
    let index = step === 1 ? 0 : name.length - 1;
    let length = 0;
    let visible = 0;
    let glyph = false;
    while (index >= 0 && index < name.length) {
        const code = name.charCodeAt(index);
        if (!isFrameCode(code)) break;
        if (isGlyphCode(code)) glyph = true;
        if (!isBlankCode(code)) visible++;
        length++;
        index += step;
    }
    return length >= 2 || glyph ? { length, visible } : null;
}

/**
 * The name without its frames: « ##### SPORT ##### » → « SPORT »,
 * « FR - TF1 FHD ◉ » → « FR - TF1 FHD », « ##### |CA| CANADA ##### » →
 * « CA| CANADA » (its tag then read as usual). Spaces left at the cut close
 * up. A name with no frame comes back as it is; one made of frames only, as
 * it is too: the cleaning never empties a name.
 */
export function channelNameWithoutFrames(name: string): string {
    const head = frameRun(name, 1);
    if (head && head.length === name.length) return name;
    const tail = frameRun(name, -1);
    if (!head && !tail) return name;
    const kept = name
        .slice(head?.length ?? 0, name.length - (tail?.length ?? 0))
        .replace(/\s+/gu, ' ')
        .trim();
    return kept || name;
}

/**
 * A section title's name (C104 B): a word between two frames of two visible
 * signs at least — « ##### SPORT ##### », « ---------- Τοπικά ---------- »,
 * « ##تفسير القرآن## » —, or frames only (« ########## »). One sign at an end
 * is a mark on a channel, not a frame around a title: « - NO EVENT - »,
 * « ★ SPORT ★ » and « FR - TF1 ◉ » stay channels. Whether the row plays
 * anything is for its caller (no guide, no archive).
 */
export function isFramedSectionName(name: string | null | undefined): boolean {
    const text = String(name ?? '');
    const head = frameRun(text, 1);
    if (!head || head.visible < 2) return false;
    if (head.length === text.length) return true;
    const tail = frameRun(text, -1);
    return (
        !!tail &&
        tail.visible >= 2 &&
        text.slice(head.length, text.length - tail.length).trim() !== ''
    );
}
