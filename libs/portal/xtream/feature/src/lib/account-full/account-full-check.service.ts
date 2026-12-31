import { DOCUMENT } from '@angular/common';
import { inject, Injectable, untracked } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import {
    isXtreamAccountStreamUrl,
    NOTHING_HELD,
    RELEASED_STREAM_GRACE_MS,
    xtreamConnectionState,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import {
    DownloadsJustEndedService,
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import { firstValueFrom } from 'rxjs';
import {
    accountFullSheet,
    type AccountFullSheet,
    downloadsPulling,
} from './account-full';
import {
    accountFullDialogConfig,
    AccountFullSheetComponent,
} from './account-full-sheet.component';
import { AccountOthersService } from './account-others.service';
import { AccountPlaceAhead } from './account-place-ahead';
import { readAccountUserInfo } from './account-user-info';
import { ConnectionAhead } from './connection-ahead';
import { JUST_STOPPED_MS, OthersSeenService } from './others-seen.service';
import { PlaybackDownloadPauseService } from './playback-download-pause.service';

export { ACCOUNT_FULL_CHECK_TIMEOUT_MS } from './account-user-info';

/**
 * 3R-ROND-ATTENTE-MOT-QUITTE (the 5th window, 5 Dec 2026): how the caller of
 * a start says it no longer wants it — he left the page, stopped, clicked
 * elsewhere. Once dropped, nothing opens or pauses: the answer is `false`, as
 * the caller would drop it anyway.
 */
export interface StartWanted {
    /** Read after each answer waited for (the account, Hugo's PC). */
    readonly still: () => boolean;
    /** Aborted when the caller drops the start. */
    readonly dropped?: AbortSignal;
    /**
     * Nobody asked for this start (another copy that follows a failure): it
     * takes a free place, and opens no sheet when there is none.
     */
    readonly unasked?: boolean;
}

/**
 * How long a start on the phone still waits for its PC once the provider has
 * answered ({@link AccountFullCheckService}, `read`). At home the PC answers
 * first; out on 4G it never does, and no start must pay for it.
 */
export const PC_LOSSES_WAIT_MS = 300;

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
 * player, its downloads, the streams it stopped, the downloads that ended or
 * the streams its probes opened a moment ago and the provider still counts —,
 * and opens the sheet when someone else holds a place and the new title would
 * go over the plan.
 */
@Injectable({ providedIn: 'root' })
export class AccountFullCheckService {
    private readonly api = inject(XtreamApiService);
    private readonly downloads = inject(DownloadsService);
    private readonly dialog = inject(MatDialog);
    private readonly streams = inject(PlayingStreamsService);
    private readonly anywhere = inject(PlayingAnywhereService);
    private readonly pauses = inject(PlaybackDownloadPauseService);
    private readonly downloadEnds = inject(DownloadsJustEndedService);
    /** Who else was on the account this evening (C655 = 3). */
    private readonly othersSeen = inject(OthersSeenService);
    private readonly others = inject(AccountOthersService);
    /** The account read before the click (5-LECTEUR-F5). */
    private readonly ahead = new AccountPlaceAhead();
    /** The connection its film starts on, opened then too (idea 172). */
    private readonly connection = new ConnectionAhead(inject(DOCUMENT));

    /**
     * 5-LECTEUR-F5: reads the account of a fiche before its click, so that
     * the start waits for nothing when a place is free. Nothing is asked
     * while a player of this app reads from it: its start asks nothing.
     */
    askAhead(playlist: AccountFullPlaylist | null | undefined): void {
        if (playlist && this.askChannelAhead(playlist)) {
            this.connection.open(playlist.serverUrl);
        }
    }

    /**
     * 5-DIRECT-1RE-CHAINE-PLACE-AVANT-F4: the same before a channel, whose
     * engine opens its own connection ({@link ConnectionAhead}). `false`:
     * its start asks nothing either.
     */
    askChannelAhead(playlist: AccountFullPlaylist | null | undefined): boolean {
        if (!playlist) return false;
        const account = { ...playlist, _id: playlist.id };
        if (this.holds(account)) return false;
        this.ahead.ask(accountKey(account), this.heldKey(account), () =>
            this.read(account)
        );
        return true;
    }

    /**
     * The account's places. When stops count as ours there, its PC is asked
     * too, on the phone, whether it lost a place since
     * (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1, the 4th window, 23 Dec 2026): a
     * film closed on the phone, one opened on the PC and cut by a parent —
     * the phone's next start took the parent for its own film and cut them.
     * Both at once; the PC waited for only when a stop alone would let the
     * start go, {@link PC_LOSSES_WAIT_MS} at most.
     */
    private async read(account: AccountFullTarget) {
        const reading = readAccountUserInfo(this.api, account);
        const pc = this.letGo(account)
            ? this.anywhere.refreshElsewhereStops()
            : null;
        const userInfo = await reading;
        this.others.read(account, userInfo);
        // The PC knows its phone's stops by itself; the phone asks for its
        // PC's once the sheet would show ({@link askPlace}).
        if (window.electron) this.watch(account, userInfo);
        if (pc && untracked(() => this.weigh(account, userInfo, 0).sheet)) {
            const enough = new Promise<void>((resolve) =>
                setTimeout(resolve, PC_LOSSES_WAIT_MS)
            );
            await Promise.race([pc, enough]);
        }
        return userInfo;
    }

    /** Stops the provider may still count are taken for ours there. */
    private letGo(account: AccountFullTarget): boolean {
        return untracked(() => this.held(account).released.length > 0);
    }

    /**
     * `true` to start: a place is free, « Lancer quand même » was chosen, or
     * nothing could be read in time. `false`: Annuler, Escape or a click
     * outside. When a player of this app reads from this account now, the
     * new title takes its place and adds none: nothing is asked.
     * `wanted`: see {@link StartWanted} (none: wanted to the end, as before).
     */
    async confirmStart(
        account: AccountFullTarget,
        wanted?: StartWanted
    ): Promise<boolean> {
        return (
            this.holds(account) ||
            this.startsOnKnown(account) ||
            this.askPlace(account, wanted)
        );
    }

    /**
     * A fiche's start (a film, an episode): `true` at once — nothing awaited,
     * the start as fast as before — when the stream is not on the page's
     * account (another provider's copy), a player of this app reads from
     * that account now, or the account read ahead of the click has a free
     * place ({@link askAhead}); otherwise {@link confirmStart}'s answer.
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
            !isXtreamAccountStreamUrl(streamUrl, account) ||
            this.startsOnKnown(account)
        ) {
            return true;
        }
        return this.confirmStart(account, wanted);
    }

    /**
     * 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: the film of a button
     * going down. `true`: the account read ahead has a free place, taken
     * there and then — that read lets no other start go. It asks and waits
     * for nothing: `false` leaves the click to {@link beforeStart}.
     */
    takesKnownPlace(playlist: AccountFullPlaylist, streamUrl: string): boolean {
        const account = { ...playlist, _id: playlist.id };
        return (
            isXtreamAccountStreamUrl(streamUrl, account) &&
            !this.holds(account) &&
            this.startsOnKnown(account)
        );
    }

    /**
     * A player of this app reads from this account now: a new title takes its
     * place, so a zap never waits for the provider (Direct asks this first,
     * synchronously). Not one whose film the provider cut: its place went to
     * somebody else (3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1), so the next
     * start asks.
     */
    holds(account: AccountFullTarget): boolean {
        const lost = new Set(this.streams.lostUrls());
        return this.streams
            .playingUrls()
            .some(
                (url) =>
                    !lost.has(url) && isXtreamAccountStreamUrl(url, account)
            );
    }

    /**
     * The account read ahead of the click has a free place: the start goes
     * ahead in this same tick. An answer that calls for the sheet is never
     * believed — the place may be free again since —: the click asks anew.
     */
    private startsOnKnown(account: AccountFullTarget): boolean {
        // Untracked: an effect that starts a channel must not run again for
        // a download that moved — the read it waited for never made it so.
        return untracked(() => {
            const userInfo = this.ahead.known(
                accountKey(account),
                this.heldKey(account)
            );
            if (!userInfo) return false;
            const { sheet, others } = this.weigh(account, userInfo);
            return !sheet && this.goes(account, userInfo, others);
        });
    }

    /**
     * C226 b: the start goes ahead — the account's downloads that would go
     * over its plan, beside the places someone else holds, pause while this
     * app's player reads from it. It takes a place, wherever it plays (his TV
     * too): what was read before it lets no other start go.
     */
    private goes(
        account: AccountFullTarget,
        userInfo: Awaited<ReturnType<typeof readAccountUserInfo>>,
        others: number
    ): true {
        this.ahead.forget();
        this.pauses.beforeStart(account, userInfo, others);
        return true;
    }

    /**
     * 4.29: the provider refused a title: what its account says, read once
     * more, which takes no place. `full`: somebody else fills it — what is
     * his taken out, the film that just failed included: its player is still
     * open. Never {@link read}, made for before a start: it would note him as
     * somebody else for the evening. His PC is asked only when it looks full.
     */
    async afterRefusal(playlist: AccountFullPlaylist) {
        const account = { ...playlist, _id: playlist.id };
        const userInfo = await readAccountUserInfo(this.api, account);
        const full = () =>
            xtreamConnectionState(userInfo, {
                ...NOTHING_HELD,
                recentlyReleased: this.others.his(account).length,
            })?.full === true;
        if (full()) await this.anywhere.refreshElsewhereStops();
        return { userInfo, full: full() };
    }

    /**
     * The account read once: the sheet when someone else holds the place, or
     * the start. A read that does not answer starts, as before. A start its
     * caller dropped (`wanted`) ends there: no sheet on the page he went to,
     * no download paused for nothing. A read ahead still on its way was asked
     * 2 s ago at most: its answer is this click's, sheet included.
     */
    private async askPlace(
        account: AccountFullTarget,
        wanted: StartWanted | undefined
    ): Promise<boolean> {
        const stillWanted = () =>
            !wanted || (!wanted.dropped?.aborted && wanted.still());
        const onItsWay = untracked(() =>
            this.ahead.onItsWay(accountKey(account), this.heldKey(account))
        );
        const userInfo = await (onItsWay ?? this.read(account));
        if (!stillWanted()) return false;
        let { sheet, others } = this.weigh(account, userInfo);
        // C407 D, the other way: on the phone, the film Hugo just closed
        // on his PC holds a place of his — asked of the PC's server only
        // now, when the sheet would show; then weighed again.
        if (sheet) {
            await this.anywhere.refreshElsewhereStops();
            if (!stillWanted()) return false;
            this.watch(account, userInfo);
            ({ sheet, others } = this.weigh(account, userInfo));
        }
        if (!sheet) return this.goes(account, userInfo, others);
        if (wanted?.unasked) return false;
        const ref = this.dialog.open(
            AccountFullSheetComponent,
            accountFullDialogConfig(sheet)
        );
        const go = (await firstValueFrom(ref.afterClosed())) === true;
        return go && this.goes(account, userInfo, others);
    }

    /**
     * The sheet the account's read calls for now (`null`: a start), and the
     * places someone else holds there, weighed from the same read — what the
     * downloads' pause leaves them once the start goes ahead.
     *
     * 3R-PAUSE-TELECHARGEMENT-AUTRE-APPAREIL-F1 (the 1st window, 16 Dec 2026,
     * seen by the e2e of « Compte plein »): on two places, one held by another
     * device and one by this app's download, « Lancer quand même » paused
     * nothing — the pause weighed the plan against this app's players alone,
     * so the provider would have counted three streams for two places. The
     * phone's streams on the account stay someone else's for the sheet, as
     * the provider sees them; the pause already counts them among its
     * players, so they are taken out of its `others`.
     *
     * `recentlyReleased`: 0 to weigh as if nothing had just been let go.
     * On an evening somebody else was there, only what stopped seconds ago:
     * the provider never says more than the plan's places, so a parent who
     * came after his film passed for it, and his next start cut them
     * (DEFAUT-PARENT-COUPE-SIX-MINUTES, C655 = 3).
     */
    private weigh(
        account: AccountFullTarget,
        userInfo: Awaited<ReturnType<typeof readAccountUserInfo>>,
        recentlyReleased = this.othersSeen.lately(account)
            ? this.held(account).justStopped.length
            : this.held(account).released.length
    ): { sheet: AccountFullSheet | null; others: number } {
        const { pulling, phone, pc } = this.held(account);
        const sheet = accountFullSheet(userInfo, {
            player: false,
            pulling,
            recentlyReleased,
            phone: phone.length,
            pc: pc.length,
        });
        const others =
            xtreamConnectionState(userInfo, {
                ...NOTHING_HELD,
                downloads: pulling.length,
                recentlyReleased,
            })?.others ?? 0;
        return { sheet, others: Math.max(0, others - phone.length) };
    }

    /**
     * Somebody else has a place there now, whatever of his the provider may
     * still count taken out: kept for the starts of the evening.
     */
    private watch(
        account: AccountFullTarget,
        userInfo: Awaited<ReturnType<typeof readAccountUserInfo>>
    ): void {
        untracked(() => {
            const { released, pc } = this.held(account);
            const { others } = this.weigh(account, userInfo, released.length);
            if (others > pc.length) this.others.note(account);
        });
    }

    /** What this app, Hugo's phone and his PC hold or just left on the account. */
    private held(account: AccountFullTarget) {
        const ours = (url: string) => isXtreamAccountStreamUrl(url, account);
        const nowMs = Date.now();
        // This app's stops, and those Hugo's phone said (C407 D): the
        // provider keeps either's place a while — his, not someone else's.
        // One per stop: the phone's never pass by this app's list.
        const stopped = this.streams
            .stoppedWithin(RELEASED_STREAM_GRACE_MS, nowMs)
            .filter(ours);
        const said = this.anywhere
            .elsewhereStoppedWithin(RELEASED_STREAM_GRACE_MS, nowMs)
            .filter(ours);
        const ended = (withinMs: number) =>
            this.downloadEnds
                .within(withinMs, nowMs)
                .filter((end) => this.streams.losses.mayCount(end))
                .map(({ url }) => url)
                .filter(ours);
        return {
            stopped,
            said,
            released: [...stopped, ...said, ...ended(RELEASED_STREAM_GRACE_MS)],
            justStopped: [
                ...this.streams
                    .stopsWithin(JUST_STOPPED_MS, nowMs)
                    .map(({ url }) => url),
                ...this.anywhere.elsewhereStoppedWithin(JUST_STOPPED_MS, nowMs),
                ...ended(JUST_STOPPED_MS),
            ].filter(ours),
            pulling: downloadsPulling(this.downloads.downloads(), account._id),
            // What Hugo's phone reads on the account now: the sheet names it
            // (4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1). Not a film cut
            // there: whoever cut it holds the place, not his phone
            // (3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1).
            phone: this.anywhere.elsewhereHeldNow().filter(ours),
            // On the phone, what its PC said it reads, in the same read as
            // its stops (2/2: « ton PC »); none on the PC. Left in `others`:
            // the pause never counts the PC's players among its own.
            pc: this.anywhere.pcReadingNow().filter(ours),
        };
    }

    /**
     * The same, to compare: a read ahead counts while it has not changed. On
     * the phone, what its PC says comes with that very read ({@link read}):
     * it never makes it too old, or the click would wait for the provider
     * again. On the PC, its phone's stops come by themselves, after it.
     */
    private heldKey(account: AccountFullTarget): string {
        const { stopped, said, pulling, phone } = this.held(account);
        return JSON.stringify([
            stopped,
            window.electron ? said : [],
            pulling.map(({ id }) => id),
            phone,
        ]);
    }
}

/** One account, as its provider tells them apart. */
function accountKey(account: AccountFullTarget): string {
    return JSON.stringify([
        account._id,
        account.serverUrl,
        account.username,
        account.password,
    ]);
}
