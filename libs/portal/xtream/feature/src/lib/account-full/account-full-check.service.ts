import { inject, Injectable, Injector } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import {
    MatSnackBar,
    MatSnackBarRef,
    TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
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
import {
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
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
 * meanwhile only delays the ⚠ checks that much. A start whose player fails
 * before its first picture lets it go then (`startFailed`).
 */
export const ACCOUNT_START_HOLD_MS = 10_000;

/**
 * 3R-DELAI-INJOIGNABLE-11S-F4: a start that went ahead, holding the
 * channels' probe off for {@link ACCOUNT_START_HOLD_MS} — its account, the
 * key its caller named it by (a fiche: the stream's address; Direct: the
 * channel, its address not known yet — 3R-DELAI-CHAINE-RATEE-10S-F4), the
 * end of the hold.
 */
interface StartHold {
    readonly accountId: string;
    readonly startKey: string | undefined;
    readonly release: () => void;
    readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The longest a start waits out our own probe's hold: an ask whose cut got
 * lost on the way, still « under way », never holds a click back for good.
 * 3R-ROND-CONNEXION-OUVERTE (the 5th window, 5 Dec 2026): the longest ask of
 * ours a click does not cut runs 30 s (a channel's 25 s wait, then 5 s for
 * its first byte), and the provider counts it the hold after it ends — past
 * that, it is somebody else. (Twice the hold, as before, made 150 s once the
 * hold went to 90 s.)
 */
export const OWN_HOLD_WAIT_MAX_MS = LIVE_SWEEP_OWN_HOLD_MS + 30_000;

/**
 * 3R-ROND-ATTENTE-MOT (the 5th window, 5 Dec 2026): how long an account waits
 * out our own probe's place before a word at the bottom of the screen says
 * so — only the tile's spinner showed, he took it for nothing happening and
 * clicked again. A shorter wait shows nothing.
 */
export const OWN_HOLD_NOTICE_AFTER_MS = 3_000;

/**
 * An account's wait for our own probe's place (`askPlace`): the timer of its
 * word, then the word. It is the account's, not a click's: a newer click on
 * the account carries it on as it is, so the word comes 3 s after the wait
 * began however often he clicks, and stays put — never closed to come back.
 */
interface OwnHoldWait {
    readonly timer: ReturnType<typeof setTimeout>;
    notice?: MatSnackBarRef<TextOnlySnackBar>;
}

/** `ms` of a wait, cut short as soon as `dropped` is aborted. */
function pause(ms: number, dropped: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve) => {
        const end = () => {
            clearTimeout(timer);
            dropped?.removeEventListener('abort', end);
            resolve();
        };
        const timer = setTimeout(end, ms);
        dropped?.addEventListener('abort', end, { once: true });
    });
}

/**
 * 3R-ROND-ATTENTE-MOT-QUITTE (the 5th window, 5 Dec 2026): how the caller of
 * a start says it no longer wants it — he left the page, stopped, clicked
 * elsewhere. Once dropped, the wait ends there, its word with it, and nothing
 * opens or pauses: the answer is `false`, as the caller would drop it anyway.
 */
export interface StartWanted {
    /** Read after each read of the account and each pause of the wait. */
    readonly still: () => boolean;
    /** Aborted when the caller drops the start: a pause under way ends now. */
    readonly dropped?: AbortSignal;
}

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
    private readonly anywhere = inject(PlayingAnywhereService);
    private readonly pauses = inject(PlaybackDownloadPauseService);
    private readonly probe = inject(LiveChannelChecker);
    /** The word's bar and texts, taken only when a wait shows it. */
    private readonly injector = inject(Injector);
    /** Each account's newest start being checked (`askPlace`). */
    private readonly newest = new Map<string, number>();
    /** Each account's wait for our own probe's place (`askPlace`). */
    private readonly waits = new Map<string, OwnHoldWait>();
    /** The holds kept after a start went ahead, until they end. */
    private readonly afterStart = new Set<StartHold>();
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
     * `wanted`: see {@link StartWanted} (none: wanted to the end, as before).
     * `startKey`: what the start plays — a fiche's stream address, Direct's
     * channel — so its player's failure lets the hold go at once
     * ({@link startFailed}).
     */
    async confirmStart(
        account: AccountFullTarget,
        wanted?: StartWanted,
        startKey?: string
    ): Promise<boolean> {
        if (this.holds(account)) return true;
        const release = this.probe.holdOff(account._id);
        const start = ++this.starts;
        this.newest.set(account._id, start);
        let go = false;
        try {
            go = await this.askPlace(account, start, wanted);
        } finally {
            if (this.newest.get(account._id) === start)
                this.newest.delete(account._id);
            if (go) this.holdAfterStart(account._id, startKey, release);
            else release();
        }
        return go;
    }

    /**
     * 3R-DELAI-INJOIGNABLE-11S-F4 (the 4th window, 10 Dec 2026): the player
     * of a start on this stream failed before its first picture. The hold
     * kept after that start protects no place any more, and the failed
     * title's ask waits for it (`ownAskAfterHold`): « Ton fournisseur ne
     * répond pas » came 10.06 s after ▶ (measured in the exe, 3 runs), the
     * player's failure after 0.2 s. Let go now — only that key's holds on
     * that account: a newer start's, or one the caller named nothing for,
     * keeps its 10 s. A start still reading the account (before its answer)
     * is not kept here yet: its hold stays until it ends.
     *
     * 3R-DELAI-CHAINE-RATEE-10S-F4: Direct names its start by the channel
     * (its address comes after the answer) and calls this once nothing takes
     * over — no other address, no twin: « Somebody is already on this
     * account » (C179) and the ⚠ of a 407 came 10.07 to 10.29 s after the
     * click (the e2e timed, 2 runs each).
     */
    startFailed(accountId: string, startKey: string): void {
        for (const hold of [...this.afterStart])
            if (hold.accountId === accountId && hold.startKey === startKey)
                this.endHold(hold);
    }

    /**
     * A fiche's start (a film, an episode): `true` at once — nothing awaited,
     * the start as fast as before — when the stream is not on the page's
     * account (another provider's copy) or a player of this app reads from
     * that account now; otherwise {@link confirmStart}'s answer.
     */
    beforeStart(
        playlist: AccountFullPlaylist | null | undefined,
        streamUrl: string,
        wanted?: StartWanted
    ): true | Promise<boolean> {
        if (!playlist) return true;
        const account = { ...playlist, _id: playlist.id };
        if (
            this.holds(account) ||
            !isXtreamAccountStreamUrl(streamUrl, account)
        ) {
            return true;
        }
        return this.confirmStart(account, wanted, streamUrl);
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
     * and a probe of ours may still hold the place (90 s at most after it
     * ended, measured: `LIVE_SWEEP_OWN_HOLD_MS`) — the probe's own rule
     * before a round (`roomFor`). Nothing else is asked meanwhile, so a place
     * someone else holds is never pressed: past that hold, the sheet opens as
     * before. A read that does not answer starts, as before.
     *
     * 3R-ROND-ATTENTE-MOT: past {@link OWN_HOLD_NOTICE_AFTER_MS} of that wait,
     * a word says his place is being freed; it goes as the wait ends — the
     * start, the sheet (closed before it opens), a player of ours on the
     * account, or a failure. Only the newest start on the account begins or
     * ends it: an older one that gives up leaves it to the newer, which always
     * ends here (`newest` is set right before, and this `try` holds from the
     * first read).
     *
     * 3R-ROND-ATTENTE-MOT-QUITTE: a start its caller dropped (`wanted`) ends
     * at once — no word left up, no sheet on the page he went to, no download
     * paused for nothing.
     */
    private async askPlace(
        account: AccountFullTarget,
        start: number,
        wanted: StartWanted | undefined
    ): Promise<boolean> {
        const giveUpAt = Date.now() + OWN_HOLD_WAIT_MAX_MS;
        const stillWanted = () =>
            !wanted || (!wanted.dropped?.aborted && wanted.still());
        let userInfo: Awaited<ReturnType<typeof readAccountUserInfo>> = null;
        let sheet: ReturnType<typeof accountFullSheet> = null;
        try {
            userInfo = await readAccountUserInfo(this.api, account);
            if (!stillWanted()) return false;
            sheet = this.sheetFor(account, userInfo);
            // C407 D, the other way: on the phone, the film Hugo just closed
            // on his PC holds a place of his — asked of the PC's server only
            // now, when the sheet would show; then weighed again.
            if (sheet) {
                await this.anywhere.refreshElsewhereStops();
                if (!stillWanted()) return false;
                sheet = this.sheetFor(account, userInfo);
            }
            while (sheet) {
                const until = this.probe.ownHoldUntil(account._id);
                const left = Math.min(until, giveUpAt) - Date.now();
                if (left <= 0) break;
                this.waitingFor(account._id, start);
                await pause(
                    Math.min(LIVE_SWEEP_ROOM_RECHECK_MS, left),
                    wanted?.dropped
                );
                if (!stillWanted()) return false;
                // Direct shows the clicked tile starting; he may still click
                // again: the newer start on the account carries on, this one
                // gives up without a sheet — never two sheets stacked (Direct
                // and the episodes drop an older click's answer anyway).
                if (this.newest.get(account._id) !== start) return false;
                // A player of this app took the account meanwhile (another
                // click): the new title takes its place, as at the top.
                if (this.holds(account)) return true;
                userInfo = await readAccountUserInfo(this.api, account);
                if (!stillWanted()) return false;
                sheet = this.sheetFor(account, userInfo);
            }
        } finally {
            if (this.newest.get(account._id) === start)
                this.waitOver(account._id);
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

    /**
     * The account waits for our own probe's place: its word in
     * {@link OWN_HOLD_NOTICE_AFTER_MS}, unless that wait is already under way
     * (an older click's, carried on as it is). Only the newest start on the
     * account begins one: an older start whose read came back late, once a
     * newer one has already ended, would leave its word up for good.
     */
    private waitingFor(accountId: string, start: number): void {
        if (this.newest.get(accountId) !== start) return;
        if (this.waits.has(accountId)) return;
        const wait: OwnHoldWait = {
            timer: setTimeout(() => {
                // No `duration`: it stays until the wait ends (`waitOver`).
                wait.notice = this.injector
                    .get(MatSnackBar)
                    .open(
                        this.injector
                            .get(TranslateService)
                            .instant('XTREAM.ACCOUNT_FULL.FREEING_YOUR_PLACE')
                    );
            }, OWN_HOLD_NOTICE_AFTER_MS),
        };
        this.waits.set(accountId, wait);
    }

    /** A start went ahead: the probe stays held off a moment (`startFailed`). */
    private holdAfterStart(
        accountId: string,
        startKey: string | undefined,
        release: () => void
    ): void {
        const hold: StartHold = {
            accountId,
            startKey,
            release,
            timer: setTimeout(() => this.endHold(hold), ACCOUNT_START_HOLD_MS),
        };
        this.afterStart.add(hold);
    }

    /** A hold kept after a start ends, once: by its timer or a failure. */
    private endHold(hold: StartHold): void {
        if (!this.afterStart.delete(hold)) return;
        clearTimeout(hold.timer);
        hold.release();
    }

    /** The account's wait is over: no word to come, the one shown goes. */
    private waitOver(accountId: string): void {
        const wait = this.waits.get(accountId);
        if (!wait) return;
        this.waits.delete(accountId);
        clearTimeout(wait.timer);
        wait.notice?.dismiss();
    }

    /** The sheet the account's read calls for now, or null: a start. */
    private sheetFor(
        account: AccountFullTarget,
        userInfo: Awaited<ReturnType<typeof readAccountUserInfo>>
    ) {
        const ours = (url: string) => isXtreamAccountStreamUrl(url, account);
        const nowMs = Date.now();
        // This app's stops, and those Hugo's phone said (C407 D): the
        // provider keeps either's place a while — his, not someone else's.
        // One per stop: the phone's never pass by this app's list.
        const released = [
            ...this.streams.stoppedWithin(RELEASED_STREAM_GRACE_MS, nowMs),
            ...this.anywhere.elsewhereStoppedWithin(
                RELEASED_STREAM_GRACE_MS,
                nowMs
            ),
        ];
        return accountFullSheet(userInfo, {
            player: false,
            pulling: downloadsPulling(this.downloads.downloads(), account._id),
            recentlyReleased: released.filter(ours).length,
        });
    }
}
