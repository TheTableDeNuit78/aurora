import { effect, inject, Injectable, Injector, untracked } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    isXtreamAccountStreamUrl,
    type XtreamAccountInfo,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadItem, DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';

/** The account a start reads from (the « Compte plein » check's target). */
export interface PlaybackPauseAccount {
    readonly _id: string;
    readonly username: string;
    readonly password: string;
}

/** No player of the account came after the start: its downloads go on. */
export const PLAYBACK_PAUSE_ARM_TIMEOUT_MS = 20_000;
/**
 * The player gone this long, the downloads resume: a zap, or a fiche that
 * hands its film to the player, gives the place back for a moment only.
 */
export const PLAYBACK_PAUSE_RELEASE_DELAY_MS = 3_000;
/** How long the small word stays on the screen. */
const NOTICE_MS = 4_000;

interface Hold {
    readonly account: PlaybackPauseAccount;
    /** The downloads that fit beside one player on the plan. */
    readonly room: number;
    /** What this hold paused, in order; never paused twice. */
    readonly paused: number[];
    seen: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    told: boolean;
}

/**
 * C226 b (Hugo, 30 Nov 2026 at 15:24: « Sinon B »): the provider keeps the
 * most recent connection, so on a plan with no room for a player beside this
 * app's downloads (one place on Hugo's), a channel cut the download, and the
 * download's reconnect, 1 s later, cut the channel — the image froze ~38 s in
 * (measured in the exe on 30 Nov at 11:55). Now a start on such an account
 * pauses the account's downloads that would go over the plan, says so in a
 * small word, and resumes them by themselves once no player of this app reads
 * from that account. The old Aurora had no such pause, only its button.
 *
 * A download the user resumes or cancels during the playback is left as the
 * user left it: one playback never pauses it twice, nor resumes it.
 */
@Injectable({ providedIn: 'root' })
export class PlaybackDownloadPauseService {
    private readonly downloads = inject(DownloadsService);
    private readonly streams = inject(PlayingStreamsService);
    // Read when the small word shows, never before: the check that builds
    // this service starts nothing else.
    private readonly injector = inject(Injector);
    private readonly holds = new Map<string, Hold>();

    constructor() {
        effect(() => {
            const reading = this.streams.playingNow();
            const list = this.downloads.downloads();
            untracked(() => this.follow(reading, list));
        });
    }

    /**
     * A start goes ahead on `account` (« Compte plein » said yes): when the
     * plan is known, its downloads that would go over it pause at once, until
     * no player of this app reads from the account. No plan read: nothing
     * changes — a doubt never pauses anything.
     */
    beforeStart(
        account: PlaybackPauseAccount,
        userInfo:
            | Pick<XtreamAccountInfo['user_info'], 'max_connections'>
            | null
            | undefined
    ): void {
        const places = Number(userInfo?.max_connections);
        if (!Number.isInteger(places) || places < 1) return;
        let hold = this.holds.get(account._id);
        if (!hold) {
            hold = {
                account,
                room: places - 1,
                paused: [],
                seen: false,
                timer: null,
                told: false,
            };
            this.holds.set(account._id, hold);
        }
        this.stopTimer(hold);
        hold.seen = false;
        this.armTimer(hold);
        this.pauseOverPlan(hold, this.downloads.downloads());
    }

    private follow(
        reading: readonly string[],
        list: readonly DownloadItem[]
    ): void {
        for (const hold of this.holds.values()) {
            const plays = reading.some((url) =>
                isXtreamAccountStreamUrl(url, hold.account)
            );
            if (plays) {
                hold.seen = true;
                this.stopTimer(hold);
            } else if (hold.seen && !hold.timer) {
                hold.timer = setTimeout(
                    () => this.release(hold),
                    PLAYBACK_PAUSE_RELEASE_DELAY_MS
                );
            }
            this.pauseOverPlan(hold, list);
        }
    }

    private pauseOverPlan(hold: Hold, list: readonly DownloadItem[]): void {
        const mine = list.filter(
            (item) => item.playlistId === hold.account._id
        );
        const fresh = (status: DownloadItem['status']) =>
            mine.filter(
                (item) =>
                    item.status === status && !hold.paused.includes(item.id)
            );
        const over =
            mine.filter((item) => item.status === 'downloading').length -
            hold.room;
        const toPause = over > 0 ? fresh('downloading').slice(-over) : [];
        // With no room at all, a queued one would take the place next.
        if (hold.room === 0) toPause.push(...fresh('queued'));
        for (const item of toPause) {
            hold.paused.push(item.id);
            void this.downloads.pauseDownload(item.id);
        }
        if (toPause.length > 0 && !hold.told) {
            hold.told = true;
            this.injector
                .get(MatSnackBar)
                .open(
                    this.injector
                        .get(TranslateService)
                        .instant(
                            'XTREAM.ACCOUNT_FULL.DOWNLOAD_PAUSED_FOR_PLAYBACK'
                        ),
                    undefined,
                    { duration: NOTICE_MS }
                );
        }
    }

    private release(hold: Hold): void {
        hold.timer = null;
        const plays = this.streams
            .playingUrls()
            .some((url) => isXtreamAccountStreamUrl(url, hold.account));
        if (plays) return;
        this.holds.delete(hold.account._id);
        const byId = new Map(
            this.downloads.downloads().map((item) => [item.id, item])
        );
        for (const id of hold.paused) {
            // Only what is still paused: a download cancelled or resumed by
            // hand meanwhile stays as the user left it.
            if (byId.get(id)?.status === 'paused') {
                void this.downloads.resumeDownload(id);
            }
        }
    }

    private armTimer(hold: Hold): void {
        hold.timer = setTimeout(() => {
            hold.timer = null;
            if (!hold.seen) this.release(hold);
        }, PLAYBACK_PAUSE_ARM_TIMEOUT_MS);
    }

    private stopTimer(hold: Hold): void {
        if (hold.timer) clearTimeout(hold.timer);
        hold.timer = null;
    }
}
