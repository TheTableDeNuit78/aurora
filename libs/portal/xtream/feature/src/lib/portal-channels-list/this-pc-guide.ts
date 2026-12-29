import type { EpgQueueService } from '@iptvnator/portal/xtream/data-access';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import type { epgQueueEntryFor } from './epg-refresh-coordinator.service';

interface OnScreenChannel {
    readonly xtream_id: number;
}

/** The rows or the tiles that show what {@link ThisPcGuide} finds. */
export interface ThisPcGuideView<T extends OnScreenChannel> {
    readonly queue: Pick<
        EpgQueueService,
        'enterAccount' | 'getCached' | 'recall' | 'showFromThisPc'
    >;
    /** The account on screen; null while no programme may be shown. */
    playlistId(): string | null;
    /** The channels on screen now, a scroll still under way or not. */
    onScreen(): readonly T[];
    /** What the queue is asked for it: its own guide, or its sister's. */
    entryOf(
        channel: T,
        playlistId: string
    ): ReturnType<typeof epgQueueEntryFor>;
    /** Nothing under it yet, or a programme that is over. */
    lacks(streamId: number): boolean;
    /** Shows them in one render; false when none was worth one. */
    show(programs: ReadonlyMap<number, EpgItem[]>): boolean;
    failed(error: unknown): void;
    /** The least time between two renders, where each one is dear. */
    readonly gapMs?: number;
}

/**
 * What this PC knows of Direct's channels as they come on screen, the
 * provider never asked (5-DIRECT-LIGNES-PROGRAMME-300-MS-F6 for the rows,
 * 5-DIRECT-TUILES-PROGRAMME-300-MS-F6 for the tiles): an answer still in
 * memory shows at once, a too old one too while its programme is on
 * (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4). The others share one read
 * of the guide, one read at a time: the channels that only went past while it
 * ran are never asked for.
 */
export class ThisPcGuide<T extends OnScreenChannel> {
    /** Asked for since the view last stood still. */
    private readonly asked = new Set<number>();
    private reading = false;
    private stopped = false;
    private shownAt = Number.NEGATIVE_INFINITY;
    /** Set while the next turn waits for the gap to pass. */
    private turn: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly view: ThisPcGuideView<T>) {}

    /** The channels on screen have changed. */
    follow(): void {
        if (this.stopped || this.turn !== undefined) return;
        const wait = this.shownAt + (this.view.gapMs ?? 0) - performance.now();
        if (wait > 0) {
            this.turn = setTimeout(() => {
                this.turn = undefined;
                this.follow();
            }, wait);
            return;
        }
        const playlistId = this.view.playlistId();
        if (playlistId === null) return;

        const { queue } = this.view;
        queue.enterAccount(playlistId);
        const known = new Map<number, EpgItem[]>();
        const unread: T[] = [];
        for (const channel of this.view.onScreen()) {
            const streamId = channel.xtream_id;
            if (!this.view.lacks(streamId)) continue;
            const cached = queue.getCached(streamId);
            const items = cached ?? queue.recall(streamId);
            if (items) known.set(streamId, items);
            // Behind an old answer, this PC's guide is read all the same: it
            // stands in when the provider has nothing to say any more.
            if (cached === null && !this.asked.has(streamId)) {
                unread.push(channel);
            }
        }
        this.show(known);
        if (unread.length > 0 && !this.reading) {
            void this.read(unread, playlistId);
        }
    }

    /** The view stands still: a channel read in vain may be read again. */
    rested(): void {
        this.asked.clear();
    }

    /** The view is gone. */
    stop(): void {
        this.stopped = true;
        clearTimeout(this.turn);
    }

    private async read(
        channels: readonly T[],
        playlistId: string
    ): Promise<void> {
        this.reading = true;
        for (const { xtream_id } of channels) this.asked.add(xtream_id);
        try {
            const programs = await this.view.queue.showFromThisPc(
                channels.map((channel) =>
                    this.view.entryOf(channel, playlistId)
                )
            );
            // Another account's channels bear the same numbers.
            if (!this.stopped && this.view.playlistId() === playlistId) {
                this.show(programs);
            }
        } catch (error) {
            this.view.failed(error);
        }
        this.reading = false;
        // The channels that came on screen meanwhile.
        this.follow();
    }

    private show(programs: ReadonlyMap<number, EpgItem[]>): void {
        if (programs.size > 0 && this.view.show(programs)) {
            this.shownAt = performance.now();
        }
    }
}
