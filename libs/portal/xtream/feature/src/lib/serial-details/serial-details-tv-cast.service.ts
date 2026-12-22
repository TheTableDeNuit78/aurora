import { inject, Injectable } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { TvCastService } from '@iptvnator/services';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { SerialDetailsPlaybackService } from './serial-details-playback.service';
import { buildSerialTvQueue } from './serial-episode-tv-queue';

/**
 * « Sur la télé » on an episode (C228 d; Hugo, 30 Nov 2026 at 18:24:
 * « jenvoie un episode et ca enchaine »; 18:28: « n'envoie pas auto des
 * trucs a la tele » — only his click sends). Provided by the page beside its
 * {@link SerialDetailsPlaybackService}, whose series, player, positions and
 * « Compte plein » it reads.
 */
@Injectable()
export class SerialDetailsTvCastService {
    readonly tvCast = inject(TvCastService);
    private readonly playback = inject(SerialDetailsPlaybackService);
    private readonly xtreamStore = inject(XtreamStore);

    /**
     * The episode and the series' next ones (`buildSerialTvQueue`), the PC's
     * own player read to the second first. « Compte plein » asks first, as
     * for « Lire »; once a TV is found, the PC's player gives the account's
     * place to it and the series enters the history. True once the TV took
     * the run.
     */
    async castEpisode(episode: XtreamSerieEpisode): Promise<boolean> {
        const page = this.playback;
        if (!this.tvCast.available) return false;
        const playlist = this.xtreamStore.currentPlaylist();
        const selectedItem = page.selectedItem();
        if (!playlist || !selectedItem) return false;
        if (page.inlinePlayback()) page.flushInlinePosition();
        const queue = buildSerialTvQueue({
            playlist,
            selectedItem,
            episode,
            positions: page.episodePlaybackPositions(),
            streamUrlOf: (item) =>
                this.xtreamStore.constructEpisodeStreamUrl(item),
        });
        if (queue.length === 0) return false;
        // Same gate as `playEpisode`: « Lancer quand même » runs this again.
        const asking = page.place.ask(playlist, queue[0].url, () =>
            this.castEpisode(episode)
        );
        if (asking) return (await asking) === true;
        return this.tvCast.sendToTv(queue, {
            beforeStart: async () => {
                if (page.inlinePlayback()) page.closeInlinePlayer();
                const session = page.externalPlayback.activeSession();
                if (
                    session &&
                    session.status !== 'closed' &&
                    session.status !== 'error' &&
                    session.contentInfo?.playlistId === playlist.id &&
                    Number(session.contentInfo?.seriesXtreamId) ===
                        Number(selectedItem.series_id)
                ) {
                    await page.externalPlayback
                        .closeSession(session)
                        .catch(() => undefined);
                }
                page.recordView(queue[0].url, selectedItem);
            },
        });
    }
}
