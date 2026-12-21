import { inject, Injectable } from '@angular/core';
import {
    createLogger,
    PORTAL_EXTERNAL_PLAYBACK,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { castQueueItem, TvCastService } from '@iptvnator/services';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import {
    closeRunningExternalSession,
    runningExternalSession,
} from './vod-details-external-session';
import { VodDetailsPlaybackService } from './vod-details-playback.service';

/**
 * « Sur la télé » on the film's page (C228 d; Hugo, 30 Nov 2026 at 17:13:
 * « on ouvre le film pour le mettre direct sur la télé »; 18:28: « n'envoie
 * pas auto des trucs a la tele » — only his click sends). Provided by the
 * page beside its {@link VodDetailsPlaybackService}, whose film, player and
 * positions it reads.
 */
@Injectable()
export class VodDetailsTvCastService {
    readonly tvCast = inject(TvCastService);
    private readonly playback = inject(VodDetailsPlaybackService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly accountFull = inject(AccountFullCheckService);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly logger = createLogger('VodDetailsTvCast');

    /**
     * The route's film, from where it was left — the PC's own player read to
     * the second first —, sent to the TV. As for « Lire »: « Compte plein »
     * asks before anything closes; once a TV is found, what plays the film on
     * this PC stops (the account's place goes to the TV) and the film enters
     * the history. True once the TV took it.
     */
    async sendToTv(vodItem: XtreamVodDetails | null): Promise<boolean> {
        const page = this.playback;
        if (!this.tvCast.available || page.startBlocked()) return false;
        if (page.inlinePlayback()) page.flushInlinePosition();
        const playback = page.buildVodPlayback(
            vodItem,
            page.hasPlaybackPosition()
        );
        if (!playback) return false;
        const place = this.accountFull.beforeStart(
            this.xtreamStore.currentPlaylist(),
            playback.streamUrl
        );
        if (place !== true && !(await place)) return false;
        return this.tvCast.sendToTv([castQueueItem(playback)], {
            beforeStart: async () => {
                if (page.inlinePlayback()) page.closeInlinePlayer();
                const running = runningExternalSession(
                    this.externalPlayback.activeSession(),
                    page.externalLaunchOwner.retained(),
                    page.matchedExternalPlayback()
                );
                if (running?.canClose) {
                    await closeRunningExternalSession(
                        running,
                        (session) =>
                            this.externalPlayback.closeSession(session),
                        (message, error) => this.logger.warn(message, error)
                    );
                }
                page.recordView(playback);
            },
        });
    }
}
