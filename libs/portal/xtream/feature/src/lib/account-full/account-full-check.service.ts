import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import {
    isXtreamAccountStreamUrl,
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import {
    LIVE_SWEEP_OWN_HOLD_MS,
    LIVE_SWEEP_ROOM_RECHECK_MS,
    LiveChannelChecker,
} from '@iptvnator/portal/xtream/muted-titles';
import { DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { firstValueFrom } from 'rxjs';
import { accountFullSheet, downloadsPulling } from './account-full';
import {
    accountFullDialogConfig,
    AccountFullSheetComponent,
} from './account-full-sheet.component';
import { readAccountUserInfo } from './account-user-info';
import { PlaybackDownloadPauseService } from './playback-download-pause.service';

export { ACCOUNT_FULL_CHECK_TIMEOUT_MS } from './account-user-info';

/**
 * 3R-SONDE-COMPTE-PLEIN-FAUX: once a start goes ahead, the channels' probe
 * stays held off on the account this long, so it never takes the place back
 * between the answer and the player. The player notes its stream as soon as
 * its view is built with an address (`notePlayingStream`; MPV or VLC from
 * `launching`) — well under a second, a fiche first closing a running
 * external player (one round trip) — and from then on the probe waits by
 * itself while this app reads on the account. Ten seconds leave that ten
 * times over, and cost nothing once the player is in; a start given up
 * meanwhile only delays the ⚠ checks that much.
 */
export const ACCOUNT_START_HOLD_MS = 10_000;

/**
 * The longest a start waits out our own probe's hold: an ask whose cut got
 * lost on the way, still « under way », never holds a click back for good.
 */
const OWN_HOLD_WAIT_MAX_MS = 2 * LIVE_SWEEP_OWN_HOLD_MS;

/** The Xtream account a title would start on. */
export interface AccountFullTarget {
    readonly _id: string;
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
}

/** The store's playlist (`id`, not `_id`): the account a fiche plays from. */
export type AccountFullPlaylist = Omit<AccountFullTarget, '_id'> & {
    readonly id: string;
};

/**
 * « Compte plein » before a start (the mock-up Hugo validated on 17 Nov 2026
 * at 13:22; the check of `account-connections.ts`, 17 Nov). Asks the provider
 * how many places the account uses, takes out what this app holds — its
 * player, its downloads, the streams it stopped or its probes opened a moment
 * ago and the provider still counts —, and opens the sheet when someone else
 * holds a place and the
 * new title would go over the plan.
 */
@Injectable({ providedIn: 'root' })
export class AccountFullCheckService {
    private readonly api = inject(XtreamApiService);
    private readonly downloads = inject(DownloadsService);
    private readonly dialog = inject(MatDialog);
    private readonly streams = inject(PlayingStreamsService);
    private readonly pauses = inject(PlaybackDownloadPauseService);
    private readonly probe = inject(LiveChannelChecker);
    /** Each account's newest start being checked (`askPlace`). */
    private readonly newest = new Map<string, number>();
    private starts = 0;

    /**
     * `true` to start: a place is free, « Lancer quand même » was chosen, or
     * nothing could be read in time. `false`: Annuler, Escape or a click
     * outside. When a player of this app reads from this account now, the
     * new title takes its place and adds none: nothing is asked.
     *
     * 3R-SONDE-COMPTE-PLEIN-FAUX (the 5th window, 4 Dec 2026): the channels'
     * probe of this app is held off on the account before it is read (no
     * `await` before the read: its time-out starts at once), and let go at
     * once on a refusal, {@link ACCOUNT_START_HOLD_MS} after a start.
     */
    async confirmStart(account: AccountFullTarget): Promise<boolean> {
        if (this.holds(account)) return true;
        const release = this.probe.holdOff(account._id);
        const start = ++this.starts;
        this.newest.set(account._id, start);
        let go = false;
        try {
            go = await this.askPlace(account, start);
        } finally {
            if (this.newest.get(account._id) === start)
                this.newest.delete(account._id);
            if (go) setTimeout(release, ACCOUNT_START_HOLD_MS);
            else release();
        }
        return go;
    }

    /**
     * A fiche's start (a film, an episode): `true` at once — nothing awaited,
     * the start as fast as before — when the stream is not on the page's
     * account (another provider's copy) or a player of this app reads from
     * that account now; otherwise {@link confirmStart}'s answer.
     */
    beforeStart(
        playlist: AccountFullPlaylist | null | undefined,
        streamUrl: string
    ): true | Promise<boolean> {
        if (!playlist) return true;
        const account = { ...playlist, _id: playlist.id };
        if (
            this.holds(account) ||
            !isXtreamAccountStreamUrl(streamUrl, account)
        ) {
            return true;
        }
        return this.confirmStart(account);
    }

    /**
     * A player of this app reads from this account now: a new title takes its
     * place, so a zap never waits for the provider (Direct asks this first,
     * synchronously).
     */
    holds(account: AccountFullTarget): boolean {
        return this.streams
            .playingUrls()
            .some((url) => isXtreamAccountStreamUrl(url, account));
    }

    /**
     * The account read, and read again every 2 s while the sheet would open
     * and a probe of ours may still hold the place (16 s at most after it
     * ended, measured: `LIVE_SWEEP_OWN_HOLD_MS`) — the probe's own rule
     * before a round (`roomFor`). Nothing else is asked meanwhile, so a place
     * someone else holds is never pressed: past that hold, the sheet opens as
     * before. A read that does not answer starts, as before.
     */
    private async askPlace(
        account: AccountFullTarget,
        start: number
    ): Promise<boolean> {
        const giveUpAt = Date.now() + OWN_HOLD_WAIT_MAX_MS;
        let userInfo = await readAccountUserInfo(this.api, account);
        let sheet = this.sheetFor(account, userInfo);
        while (sheet) {
            const until = this.probe.ownHoldUntil(account._id);
            const left = Math.min(until, giveUpAt) - Date.now();
            if (left <= 0) break;
            await new Promise((resolve) =>
                setTimeout(resolve, Math.min(LIVE_SWEEP_ROOM_RECHECK_MS, left))
            );
            // Direct shows the clicked tile starting; he may still click again:
            // the newer start on the account carries on, this one gives up
            // without a sheet — never two sheets stacked (Direct and the
            // episodes drop an older click's answer anyway).
            if (this.newest.get(account._id) !== start) return false;
            // A player of this app took the account meanwhile (another
            // click): the new title takes its place, as at the top.
            if (this.holds(account)) return true;
            userInfo = await readAccountUserInfo(this.api, account);
            sheet = this.sheetFor(account, userInfo);
        }
        // C226 b: the start goes ahead — the account's downloads that would
        // go over its plan pause while this app's player reads from it.
        if (!sheet) {
            this.pauses.beforeStart(account, userInfo);
            return true;
        }
        const ref = this.dialog.open(
            AccountFullSheetComponent,
            accountFullDialogConfig(sheet)
        );
        const go = (await firstValueFrom(ref.afterClosed())) === true;
        if (go) this.pauses.beforeStart(account, userInfo);
        return go;
    }

    /** The sheet the account's read calls for now, or null: a start. */
    private sheetFor(
        account: AccountFullTarget,
        userInfo: Awaited<ReturnType<typeof readAccountUserInfo>>
    ) {
        const ours = (url: string) => isXtreamAccountStreamUrl(url, account);
        return accountFullSheet(userInfo, {
            player: false,
            pulling: downloadsPulling(this.downloads.downloads(), account._id),
            recentlyReleased: this.streams
                .stoppedWithin(RELEASED_STREAM_GRACE_MS, Date.now())
                .filter(ours).length,
        });
    }
}
