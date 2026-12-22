import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import {
    isXtreamAccountStreamUrl,
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { firstValueFrom } from 'rxjs';
import { accountFullSheet, downloadsPulling } from './account-full';
import {
    accountFullDialogConfig,
    AccountFullSheetComponent,
} from './account-full-sheet.component';
import { PlaybackDownloadPauseService } from './playback-download-pause.service';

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
 * How long the provider may take to say how many places are taken before the
 * title starts anyway: a slow panel never holds a start back longer.
 */
export const ACCOUNT_FULL_CHECK_TIMEOUT_MS = 2000;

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

    /**
     * `true` to start: a place is free, « Lancer quand même » was chosen, or
     * nothing could be read in time. `false`: Annuler, Escape or a click
     * outside. When a player of this app reads from this account now, the
     * new title takes its place and adds none: nothing is asked.
     */
    async confirmStart(account: AccountFullTarget): Promise<boolean> {
        const ours = (url: string) => isXtreamAccountStreamUrl(url, account);
        if (this.holds(account)) return true;
        const userInfo = await this.readUserInfo(account);
        const sheet = accountFullSheet(userInfo, {
            player: false,
            pulling: downloadsPulling(this.downloads.downloads(), account._id),
            recentlyReleased: this.streams
                .stoppedWithin(RELEASED_STREAM_GRACE_MS, Date.now())
                .filter(ours).length,
        });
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

    private async readUserInfo(account: AccountFullTarget) {
        const abort = new AbortController();
        const timer = setTimeout(
            () => abort.abort(),
            ACCOUNT_FULL_CHECK_TIMEOUT_MS
        );
        try {
            const info = await this.api.getAccountInfo(
                {
                    serverUrl: account.serverUrl,
                    username: account.username,
                    password: account.password,
                    userAgent: account.userAgent?.trim() || undefined,
                },
                { signal: abort.signal, suppressErrorLog: true }
            );
            return info?.user_info ?? null;
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }
}
