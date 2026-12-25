import type { EpgGuideChannel } from './epg-guide-source';

/** THROWAWAY, never on master: the guide as before, to measure against. */
const f5saut = {
    attente: 100,
    avant: false,
    lectures: 0,
    neuve: false,
    part: 0,
};
Object.assign(globalThis, { __f5saut: f5saut });

/** This long without a step, the guide is still again. */
const STILL_MS = 100;

/**
 * 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5 — what the host has of the rows
 * asked for, one reading at a time. A jump is one step: its rows are read at
 * once. A step soon after another, and the guide is being scrolled: rows
 * filled on the way cost the wheel its images, so the next reading is of
 * those there once it is still.
 */
export class EpgGuideKnownReading {
    private readonly due = new Map<string, EpgGuideChannel>();
    private readDue: (() => void) | undefined;
    private current: object | null = null;
    private top = 0;
    private isScrolling = false;
    /** Set from a step until the guide is still. */
    private still: ReturnType<typeof setTimeout> | undefined;

    constructor(
        /** Whether a row is still there, and still has nothing to show. */
        private readonly isAwaited: (channelId: string) => boolean
    ) {}

    /** `show` is given the rows of each reading, but for one that failed. */
    ask(
        channels: readonly EpgGuideChannel[],
        read: (channels: readonly EpgGuideChannel[]) => Promise<void>,
        show: (channels: readonly EpgGuideChannel[]) => void
    ): void {
        const isNewList = f5saut.neuve;
        f5saut.neuve = false;
        if (f5saut.avant && !isNewList) return;
        for (const channel of channels) this.due.set(channel.id, channel);
        this.readDue = () => void this.next(read, show);
        if (!this.isScrolling) this.readDue();
    }

    /** The list scrolled there; sideways, it takes no step. */
    moved(top: number): void {
        if (top === this.top) return;
        this.top = top;
        this.isScrolling = this.still !== undefined;
        clearTimeout(this.still);
        this.still = setTimeout(() => {
            this.still = undefined;
            this.isScrolling = false;
            this.readDue?.();
        }, f5saut.attente || STILL_MS);
    }

    /** Another list, another day: they are read without waiting for this. */
    reset(): void {
        f5saut.neuve = true;
        this.due.clear();
        this.current = null;
        this.isScrolling = false;
        clearTimeout(this.still);
        this.still = undefined;
    }

    private async next(
        read: (channels: readonly EpgGuideChannel[]) => Promise<void>,
        show: (channels: readonly EpgGuideChannel[]) => void
    ): Promise<void> {
        if (this.current) return;
        const rows = this.take();
        if (!rows.length) return;
        f5saut.lectures++;
        const reading = (this.current = {});
        const isRead = await read(rows).then(
            () => true,
            () => false
        );
        if (reading !== this.current) return;
        this.current = null;
        const part = f5saut.part || rows.length;
        for (let n = 0; isRead && n < rows.length; n += part) {
            if (n) await new Promise((ok) => requestAnimationFrame(ok));
            show(rows.slice(n, n + part));
        }
        // The rows that came meanwhile waited for this one.
        if (!this.isScrolling) await this.next(read, show);
    }

    private take(): readonly EpgGuideChannel[] {
        const due = [...this.due.values()];
        this.due.clear();
        return due.filter(({ id }) => this.isAwaited(id));
    }
}
