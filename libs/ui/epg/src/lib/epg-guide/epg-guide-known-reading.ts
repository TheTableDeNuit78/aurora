import type { EpgGuideChannel } from './epg-guide-source';

/** THROWAWAY, never on master: the guide as before, to measure against. */
const f5saut = { avant: false, neuve: false };
Object.assign(globalThis, { __f5saut: f5saut });

/**
 * 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5 — what the host has of the rows
 * asked for, one reading at a time: scrolled fast, the guide asks at every
 * step, and the next reading is of the rows that came meanwhile.
 */
export class EpgGuideKnownReading {
    private readonly due = new Map<string, EpgGuideChannel>();
    private current: object | null = null;

    constructor(
        /** Whether a row is still there, and still has nothing to show. */
        private readonly isAwaited: (channelId: string) => boolean
    ) {}

    /** `show` is given the rows of each reading, but for one that failed. */
    async ask(
        channels: readonly EpgGuideChannel[],
        read: (channels: readonly EpgGuideChannel[]) => Promise<void>,
        show: (channels: readonly EpgGuideChannel[]) => void
    ): Promise<void> {
        const isNewList = f5saut.neuve;
        f5saut.neuve = false;
        if (f5saut.avant && !isNewList) return;
        for (const channel of channels) this.due.set(channel.id, channel);
        if (this.current) return;
        const reading = (this.current = {});
        for (let rows = this.take(); rows.length; rows = this.take()) {
            const isRead = await read(rows).then(
                () => true,
                () => false
            );
            if (reading !== this.current) return;
            if (isRead) show(rows);
        }
        this.current = null;
    }

    /** Another list, another day: they are read without waiting for this. */
    reset(): void {
        f5saut.neuve = true;
        this.due.clear();
        this.current = null;
    }

    private take(): readonly EpgGuideChannel[] {
        const due = [...this.due.values()];
        this.due.clear();
        return due.filter(({ id }) => this.isAwaited(id));
    }
}
