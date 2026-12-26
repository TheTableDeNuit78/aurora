import { computed, inject, Injectable } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import type { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import type { XtreamReplayAhead } from './xtream-live-archive-actions';
import {
    sameXtreamChannelCopy,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';
import {
    captureXtreamLiveOwner,
    sameXtreamLiveOwner,
    type XtreamLiveOwner,
} from './xtream-live-owner';

type TuneRequest = { generation: number; owner?: XtreamLiveOwner };

interface GuideTuneView {
    playingLiveChannel(): XtreamLiveChannelItem | null;
    selectInlineCopy(item: XtreamLiveChannelItem): void;
    confirmInline(onConfirmed?: () => void): void;
    tune(
        item: XtreamLiveChannelItem,
        channels: readonly XtreamLiveChannelItem[],
        onConfirmed?: () => void
    ): void;
    playArchive(
        program: EpgProgram,
        item: XtreamLiveChannelItem,
        channels: readonly XtreamLiveChannelItem[]
    ): void;
    readonly replayAhead: XtreamReplayAhead;
}

/** Retires work when another tune, Stop or a playlist change supersedes it. */
@Injectable()
export class XtreamTuneRequests {
    private readonly store = inject(XtreamStore);
    /** The account Direct plays from: a request made for another is stale. */
    readonly owner = computed(() =>
        captureXtreamLiveOwner(this.store.currentPlaylist())
    );
    private generation = 0;
    private inlineConfirmation?: () => void;

    bindGuide(source: XtreamEpgGuideSourceService, view: GuideTuneView): void {
        source.bind(
            (item, channels, onConfirmed) => {
                const playing = view.playingLiveChannel();
                if (playing?.xtream_id !== item.xtream_id)
                    return view.tune(item, channels, onConfirmed);
                // The channel already plays in Direct's player: its other
                // copy (another group, another guide id) only takes the panel.
                this.invalidate();
                if (!sameXtreamChannelCopy(playing, item))
                    view.selectInlineCopy(item);
                view.confirmInline(onConfirmed);
            },
            (watchLive) => watchLive === true,
            view.playArchive,
            view.replayAhead
        );
    }

    begin(): TuneRequest {
        this.invalidate();
        return this.current();
    }

    invalidate(): void {
        this.generation++;
        this.inlineConfirmation = undefined;
    }

    isCurrent(request: TuneRequest): boolean {
        return (
            request.generation === this.generation &&
            sameXtreamLiveOwner(request.owner, this.owner())
        );
    }

    confirmInlineWhenReady(
        callback: (() => void) | undefined,
        playing: boolean
    ): void {
        this.inlineConfirmation = playing ? undefined : callback;
        if (playing) callback?.();
    }

    confirmInline(): void {
        const callback = this.inlineConfirmation;
        this.inlineConfirmation = undefined;
        callback?.();
    }

    /** The last one made: `isCurrent` until another, Stop or the playlist. */
    current(): TuneRequest {
        return { generation: this.generation, owner: this.owner() };
    }
}
