import type { XtreamContentItem } from '../../data-sources/xtream-data-source.interface';

/**
 * How long an answer asked ahead stands: from the typing's pause to Enter.
 * Older, the question is asked again, as the lists may have changed.
 */
export const SEARCH_AHEAD_KEPT_MS = 2_000;

/** What decides the rows of a search. */
export interface SearchQuestion {
    readonly playlistId: string;
    readonly term: string;
    readonly types: readonly string[];
    readonly excludeHidden: boolean;
}

interface AskedAhead {
    readonly question: string;
    readonly askedAt: number;
    /** Null: it failed, and is to be asked again. */
    readonly answer: Promise<XtreamContentItem[] | null>;
    /** The answer, once there. */
    rows: XtreamContentItem[] | null;
}

/**
 * 5-RECHERCHE-PREMIERE-FOIS-LENTE-F3: the search page asked the database once
 * built, 29 to 44 ms after Enter, and its first result waited for the answer
 * (88 to 93 ms, 28 Dec 2026). The bar asks ahead instead, and the page takes
 * that answer for the very same question, once.
 */
export class SearchAhead {
    private asked: AskedAhead | null = null;

    ask(
        question: SearchQuestion,
        read: () => Promise<XtreamContentItem[]>
    ): void {
        if (this.holds(question)) return;
        const asked: AskedAhead = {
            question: keyOf(question),
            askedAt: Date.now(),
            answer: read().then(
                (rows) => (asked.rows = rows),
                () => null
            ),
            rows: null,
        };
        this.asked = asked;
    }

    /** Null: this question was not asked ahead, or too long ago. */
    take(question: SearchQuestion): AskedAhead | null {
        const asked = this.holds(question) ? this.asked : null;
        this.asked = null;
        return asked;
    }

    forget(): void {
        this.asked = null;
    }

    private holds(question: SearchQuestion): boolean {
        const { asked } = this;
        return (
            asked !== null &&
            asked.question === keyOf(question) &&
            Date.now() - asked.askedAt < SEARCH_AHEAD_KEPT_MS
        );
    }
}

function keyOf(question: SearchQuestion): string {
    const { playlistId, term, types, excludeHidden } = question;
    return JSON.stringify([playlistId, term, types, excludeHidden]);
}
