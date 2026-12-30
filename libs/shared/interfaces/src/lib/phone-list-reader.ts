/** The account refused, an error page: not a list, so what was kept stays. */
export class NotAListError extends Error {
    override readonly name = 'NotAListError';
}

/** The answer stopped midway: titles that did not come are not titles gone. */
export class ListCutError extends Error {
    override readonly name = 'ListCutError';
}

/** What is asked of a `Response.body`. */
export interface ListBody {
    getReader(): {
        read(): Promise<{ done: boolean; value?: Uint8Array }>;
        cancel(): Promise<void>;
    };
}

/** The app's server says what was asked, then hands the provider's own words. */
const BEFORE_THE_LIST =
    /^\s*\{\s*"action"\s*:\s*(?:null|"(?:[^"\\]|\\.)*")\s*,\s*"payload"\s*:\s*(?=\S)/;
/** Longer than any action: what has not opened a list by then is not one. */
const BEFORE_THE_LIST_MOST = 1024;

const QUOTE = 0x22;
const COMMA = 0x2c;
const BACKSLASH = 0x5c;
const OPEN_LIST = 0x5b;
const CLOSE_LIST = 0x5d;
const OPEN_ROW = 0x7b;
const CLOSE_ROW = 0x7d;

/** Cuts the text into whole rows; holds only the one still coming. */
class RowCutter {
    opened = false;
    ended = false;
    /** From the first character of the row still coming. */
    private text = '';
    private readUpTo = 0;
    private depth = 0;
    private inString = false;

    take(more: string): unknown[] {
        if (this.ended) return [];
        this.text += more;
        if (!this.opened && !this.open()) return [];
        const end = this.endOfTheWholeRows();
        if (end < 0) return [];
        const rows = JSON.parse(`[${this.text.slice(0, end)}]`) as unknown[];
        this.text = this.text.slice(end + 1);
        this.readUpTo -= end + 1;
        return rows;
    }

    private open(): boolean {
        const before = BEFORE_THE_LIST.exec(this.text)?.[0].length;
        if (before === undefined) {
            if (this.text.length > BEFORE_THE_LIST_MOST)
                throw new NotAListError('No list in the answer');
            return false;
        }
        if (this.text.charCodeAt(before) !== OPEN_LIST)
            throw new NotAListError('The answer is not a list');
        this.text = this.text.slice(before + 1);
        return (this.opened = true);
    }

    /** The comma, or the end of the list, after the last whole row; or -1. */
    private endOfTheWholeRows(): number {
        const { text } = this;
        let end = -1;
        let at = this.readUpTo;
        for (; at < text.length && !this.ended; at++) {
            if (this.inString) {
                at = text.indexOf('"', at);
                if (at < 0) break;
                this.inString = isEscaped(text, at);
                continue;
            }
            switch (text.charCodeAt(at)) {
                case QUOTE:
                    this.inString = true;
                    break;
                case OPEN_LIST:
                case OPEN_ROW:
                    this.depth++;
                    break;
                case CLOSE_ROW:
                    this.depth--;
                    break;
                case CLOSE_LIST:
                    if (this.depth > 0) this.depth--;
                    else {
                        this.ended = true;
                        end = at;
                    }
                    break;
                case COMMA:
                    if (this.depth === 0) end = at;
                    break;
            }
        }
        this.readUpTo = at < 0 ? text.length : at;
        return end;
    }
}

/** An odd run of backslashes before it: the quote belongs to the title. */
function isEscaped(text: string, quote: number): boolean {
    let first = quote;
    while (text.charCodeAt(first - 1) === BACKSLASH) first--;
    return (quote - first) % 2 === 1;
}

/**
 * One of the provider's lists, its rows as they come (4.13). Parsed in one
 * go, his films alone took 104 MB of the page's memory. The next piece is
 * asked once the rows of the last one are taken: whoever writes them sets the
 * pace. Throws when it is not a list, or not all of it: the rows given before
 * then are to be dropped.
 */
export async function* readListRows(
    body: ListBody
): AsyncGenerator<unknown[], void> {
    const reader = body.getReader();
    // Keeps the half of an « é » that came for the next piece.
    const decoder = new TextDecoder();
    const cutter = new RowCutter();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            const rows = cutter.take(decoder.decode(value, { stream: !done }));
            if (rows.length > 0) yield rows;
            if (done) break;
        }
        if (!cutter.opened) throw new NotAListError('No list in the answer');
        if (!cutter.ended) throw new ListCutError('The list stopped midway');
    } finally {
        // Left midway, by a failure or by « stop »: nothing more is sent.
        await reader.cancel();
    }
}
