import type { EpgGuideChannel } from './epg-guide-source';

/** This long without a step, the guide is still again: longer than between two
 * notches of a slow wheel. */
const STILL_MS = 200;

type EpgGuideList = Pick<HTMLElement, 'clientHeight' | 'scrollTop'>;

/** What the viewport asks for the rows drawn, and says of its list. */
export interface EpgGuideRowPrograms {
    ensureLoaded(channels: readonly EpgGuideChannel[]): void;
    readonly knownReading: Pick<EpgGuideKnownReading, 'moved' | 'placed'>;
}

/**
 * 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5 — what the host has of the rows
 * asked for, one reading at a time. A jump is one step of half a screen or
 * more, from a still list (a click in the scrollbar turns a page): its rows
 * are read at once. Any other step, and the guide is being scrolled: rows
 * filled on the way cost the wheel its images, so nothing is read or shown
 * until it is still.
 */
export class EpgGuideKnownReading {
    private readonly due = new Map<string, EpgGuideChannel>();
    private readDue: (() => void) | undefined;
    /** Read before the guide was scrolled, shown once it is still. */
    private showHeld: (() => void) | undefined;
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
        for (const channel of channels) this.due.set(channel.id, channel);
        this.readDue = () => void this.next(read, show);
        if (!this.isScrolling) this.readDue();
    }

    /** The guide put the list there itself: no step. */
    placed({ scrollTop }: EpgGuideList): void {
        this.top = scrollTop;
    }

    /** The list scrolled there; sideways, or rounded by the screen, no step. */
    moved({ clientHeight, scrollTop }: EpgGuideList): void {
        const step = Math.abs(scrollTop - this.top);
        if (step < 1) return;
        this.top = scrollTop;
        this.isScrolling = this.still !== undefined || step < clientHeight / 2;
        clearTimeout(this.still);
        this.still = setTimeout(() => {
            this.still = undefined;
            this.isScrolling = false;
            this.showHeld?.();
            this.showHeld = undefined;
            this.readDue?.();
        }, STILL_MS);
    }

    /** Another list, another day: they are read without waiting for this. */
    reset(): void {
        this.due.clear();
        this.current = null;
        this.showHeld = undefined;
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
        const reading = (this.current = {});
        const isRead = await read(rows).then(
            () => true,
            () => false
        );
        if (reading !== this.current) return;
        this.current = null;
        if (this.isScrolling) {
            if (isRead) this.showHeld = () => show(rows);
            return;
        }
        if (isRead) show(rows);
        // The rows that came meanwhile waited for this one.
        await this.next(read, show);
    }

    private take(): readonly EpgGuideChannel[] {
        const due = [...this.due.values()];
        this.due.clear();
        return due.filter(({ id }) => this.isAwaited(id));
    }
}
