import {
    computed,
    effect,
    type ElementRef,
    inject,
    type Signal,
    signal,
    untracked,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { qualityFromDimensions } from '@iptvnator/portal/shared/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { injectTranslationTick } from '@iptvnator/services';
import { observeSeenPicture } from '@iptvnator/ui/playback';
import { XtreamSeenQualityService } from './xtream-seen-quality.service';

/**
 * « 1080p », « 4K » for a picture `width` × `height`. A film's rule reads the
 * width first; a channel in 4:3, or squeezed, is told by its lines.
 */
export function seenQualityName(width: number, height: number): string {
    const quality =
        qualityFromDimensions(width, height) ??
        qualityFromDimensions(null, height) ??
        `${height}p`;
    return quality === '2160p' ? '4K' : quality;
}

/**
 * Idea 50: « 1080p · 50 i/s », what a channel of the account shown really
 * sent when it was watched here; null for one never watched. Read by Direct's
 * tiles and by the list on the left, in the app's language.
 */
export function injectSeenQualityText(): (
    channelId: number | string | null | undefined
) => string | null {
    const seen = inject(XtreamSeenQualityService);
    const store = inject(XtreamStore);
    const translate = inject(TranslateService);
    const tick = injectTranslationTick();
    const accountId = computed(() => store.currentPlaylist()?.id);
    return (channelId) => {
        const account = accountId();
        const was = account ? seen.of(account, Number(channelId)) : null;
        if (!was) return null;
        if (was.frameRate === null) return was.quality;
        tick();
        const rate: string = translate.instant(
            'PORTALS.DETAIL.FRAME_RATE_CHIP',
            { value: was.frameRate }
        );
        return `${was.quality} · ${rate}`;
    };
}

/** The channel whose picture came, and the playback it came in. */
interface PlayingChannel {
    readonly accountId: string;
    readonly channelId: number;
    readonly playback: object;
}

/**
 * Notes what the channel playing in Direct's player shows, while `playback`
 * is still the one it started: the picture of the next channel is never
 * written on the last one. `started` is called at its first picture.
 */
export function injectSeenQualityWatch(
    player: Signal<ElementRef<HTMLElement> | undefined>,
    playback: Signal<object | null>
): { started(channel: PlayingChannel): void } {
    const seen = inject(XtreamSeenQualityService);
    const channel = signal<PlayingChannel | null>(null);
    effect((onCleanup) => {
        const playing = channel();
        const host = player()?.nativeElement;
        if (!playing || !host || playback() !== playing.playback) return;
        // Untracked: a picture already there is noted at once, and what is
        // noted would start this effect again, without end.
        const stop = untracked(() =>
            observeSeenPicture(host, ({ width, height, frameRate }) =>
                seen.note(playing.accountId, playing.channelId, {
                    quality: seenQualityName(width, height),
                    frameRate,
                })
            )
        );
        onCleanup(stop);
    });
    return { started: (playing) => channel.set(playing) };
}
