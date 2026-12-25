/**
 * Who reads a title: a sheet goes first, then the cards drawn; « Sagas »,
 * which wants every film of the disk, behind them all.
 */
export type PcLibraryTmdbReader = 'card' | 'saga' | 'sheet';

interface Waiting {
    /** The round it was read in last. */
    round: number;
    /** The round a card read it in last; -1: none did. */
    drawn: number;
    urgent: boolean;
    readonly ask: () => Promise<void>;
}

/**
 * What « Mes fichiers » still has to ask of TMDB. A disk of a thousand films
 * is not a thousand requests: a card wants its title while it is drawn, a few
 * go together, and a title scrolled past before its turn is dropped.
 *
 * Nobody tells the queue that a card left. At each answer the service has
 * whatever is drawn read again ({@link readAgain}), and a drawn card then
 * wants its title again: one not wanted since the answer before is gone. A
 * title dropped too soon loses nothing, that same reading wants it back.
 */
export class PcLibraryTmdbQueue {
    private readonly waiting = new Map<string, Waiting>();
    private readonly going = new Set<string>();
    private round = 0;
    private starting = false;

    /** Four titles asked together: a page of cards fills in a few turns. */
    constructor(private readonly together = 4) {}

    /** `ask` never rejects. */
    want(
        id: string,
        reader: PcLibraryTmdbReader,
        ask: () => Promise<void>
    ): void {
        if (this.going.has(id)) return;
        const { round } = this;
        const urgent = reader === 'sheet';
        const waiting = this.waiting.get(id);
        if (waiting) {
            waiting.round = round;
            if (reader === 'card') waiting.drawn = round;
            waiting.urgent = waiting.urgent || urgent;
            return;
        }
        const drawn = reader === 'card' ? round : -1;
        this.waiting.set(id, { round, drawn, urgent, ask });
        if (this.starting) return;
        this.starting = true;
        // Wanted during a render: asked after it, in the order of the cards.
        queueMicrotask(() => {
            this.starting = false;
            this.start();
        });
    }

    /** Called just before what is drawn reads its titles again. */
    readAgain(): void {
        this.round += 1;
        for (const [id, { round }] of this.waiting) {
            if (round < this.round - 1) this.waiting.delete(id);
        }
    }

    private start(): void {
        while (this.going.size < this.together) {
            const id = this.next();
            const next = id === null ? undefined : this.waiting.get(id);
            if (id === null || !next) return;
            this.waiting.delete(id);
            this.going.add(id);
            void next.ask().finally(() => {
                this.going.delete(id);
                this.start();
            });
        }
    }

    /** A sheet's, then what was drawn last, then the first asked. */
    private next(): string | null {
        let best: { id: string; rank: number } | null = null;
        for (const [id, { drawn, urgent }] of this.waiting) {
            const rank = urgent ? Number.POSITIVE_INFINITY : drawn;
            if (!best || rank > best.rank) best = { id, rank };
        }
        return best?.id ?? null;
    }
}
