import type { EpgGuideChannel } from './epg-guide-source';

/** THROWAWAY, never on master: the guide as before, to measure against. */
const f5saut = { attente: 100, avant: false, lectures: 0, neuve: false };
Object.assign(globalThis, { __f5saut: f5saut });

/** Asked again this soon, the guide is being scrolled. */
const SCROLLING_MS = 100;

/**
 * 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5 — what the host has of the rows
 * asked for, one reading at a time. The first ones are read at once. Scrolled
 * on, the guide asks at every step, and a reading at each cost the wheel its
 * images: the next one is of the rows still there once it stops.
 */
export class EpgGuideKnownReading {
    private readonly due = new Map<string, EpgGuideChannel>();
    private current: object | null = null;
    /** Set while the guide is being scrolled. */
    private scrolling: ReturnType<typeof setTimeout> | undefined;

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
        const isScrolling = this.scrolling !== undefined;
        clearTimeout(this.scrolling);
        this.scrolling = setTimeout(() => {
            this.scrolling = undefined;
            void this.next(read, show);
        }, f5saut.attente || SCROLLING_MS);
        if (!isScrolling) void this.next(read, show);
    }

    /** Another list, another day: they are read without waiting for this. */
    reset(): void {
        f5saut.neuve = true;
        this.due.clear();
        this.current = null;
        clearTimeout(this.scrolling);
        this.scrolling = undefined;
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
        if (isRead) show(rows);
        // Stopped meanwhile: the rows it stopped on waited for this one.
        if (this.scrolling === undefined) await this.next(read, show);
    }

    private take(): readonly EpgGuideChannel[] {
        const due = [...this.due.values()];
        this.due.clear();
        return due.filter(({ id }) => this.isAwaited(id));
    }
}
