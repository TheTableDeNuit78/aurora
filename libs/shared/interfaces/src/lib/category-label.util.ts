/**
 * The label a provider writes on a category's name — « FR - Action »,
 * « |EU| DAZN », « VOD - ACTION [FR] » — read ONE way for the whole app
 * (C310, taken by the 1 on the night of 3 Dec 2026): the categories column
 * groups by it (C69 A) and the « Categories to show » dialog lists by it
 * (C112). Before, each read its own: the column only the start of the name,
 * the dialog first the end between brackets — on Hugo's 604 categories they
 * read 165 Films and Series names apart (« VOD - ACTION [FR] »: VOD in the
 * column, FR in the dialog), and his Films column stayed flat. The old
 * Aurora had the same two readings (`CatalogBrowser.tsx:62-69`, `:1022-1052`).
 *
 * The order: a label between bars first, then one between brackets at the
 * end, then the start of the name. A dash parts a label from the name only
 * when a space touches it (« FR - Action », « AR- Films », « FR -Action »),
 * or after a code of two capitals (« FR-Action »): « Sci-Fi » and « Hip-Hop »
 * are one word.
 */

/** « |EU| DAZN » — a label between bars, spaces allowed inside. */
const BARRED = /^\s*\|\s*([\p{L}\p{N} ]{1,14}?)\s*\|\s*/u;
/** « Action [FR] », « VOD - ACTION [FR] ». */
const BRACKETED_END = /\s*\[([A-Za-zÀ-ÿ .]{2,12})\]\s*$/;
/** The start of the name, the widest reading first. */
const LEADING = [
    // « FR - Action », « EN | Drama », « UK: News », « 4K • Nature »,
    // « NETFLIX - Films »: a separator, then a space.
    /^\s*([\p{L}\p{N}&+]{1,14}?)\s*[-–—|:•·/]\s+/u,
    // « [DE] - Krimi », « FR -Action », « EN|Drama »: a short code.
    /^\s*\[?(\p{L}{2,4})\]?(?:\s*[|:]|\s+[-–—]|[-–—]\s)\s*/u,
    // « FR-Action »: two capitals glued to a dash.
    /^\s*\[?([A-Z]{2})\]?[-–—]\s*/,
];

interface ReadLabel {
    /** Upper-cased. */
    readonly label: string;
    /** The name without it, trimmed; empty when nothing else is left. */
    readonly rest: string;
}

function readLabel(name: string): ReadLabel | null {
    const barred = BARRED.exec(name);
    if (barred?.[1].trim()) {
        return {
            label: barred[1].trim().toUpperCase(),
            rest: name.slice(barred[0].length).trim(),
        };
    }
    const end = BRACKETED_END.exec(name);
    if (end?.[1].trim()) {
        return {
            label: end[1].trim().toUpperCase(),
            rest: name.slice(0, end.index).trim(),
        };
    }
    for (const rule of LEADING) {
        const start = rule.exec(name);
        if (start?.[1].trim()) {
            return {
                label: start[1].trim().toUpperCase(),
                rest: name.slice(start[0].length).trim(),
            };
        }
    }
    return null;
}

/** The provider's label of a category name, upper-cased, or `null`. */
export function categoryLabel(name: string): string | null {
    return readLabel(name)?.label ?? null;
}

/**
 * The name shown under its label's header: without that label — only that
 * one (« |FR| VOD - Kids » reads « VOD - Kids »), and never empty.
 */
export function stripCategoryLabel(name: string): string {
    return readLabel(name)?.rest || name;
}
