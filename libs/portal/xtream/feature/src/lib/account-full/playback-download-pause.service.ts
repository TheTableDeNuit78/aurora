import { effect, inject, Injectable, Injector, untracked } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    isXtreamAccountStreamUrl,
    XtreamApiService,
    type XtreamAccountInfo,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadItem,
    DownloadPlaceService,
    DownloadsService,
} from '@iptvnator/services';
import { phoneApp, type PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import {
    type AccountPlanTarget,
    readAccountUserInfo,
} from './account-user-info';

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
    /** The plan's places. */
    readonly places: number;
    /**
     * The places someone else held at the newest start's read (another
     * device; never this app's player, downloads or phone): left to them.
     */
    others: number;
    /** What this hold paused, in order; never paused twice. */
    paused: number[];
    seen: boolean;
    /** Its film is asleep: the downloads run meanwhile (IDEE-160). */
    lent: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    /** No place is left for a download. */
    full: boolean;
    told: boolean;
}

type PhoneAccount = PlaybackPauseAccount & AccountPlanTarget;

/**
 * C226 b (Hugo, 30 Nov 2026 at 15:24: « Sinon B »): the provider keeps the
 * most recent connection, so on a plan with no room for a player beside this
 * app's downloads (one place on Hugo's), a channel cut the download, and the
 * download's reconnect, 1 s later, cut the channel — the image froze ~38 s in
 * (measured in the exe on 30 Nov at 11:55). Now a start on such an account
 * pauses the account's downloads that would go over the plan, says so in a
 * small word, and resumes them by themselves once no player reads from that
 * account. The old Aurora had no such pause, only its button.
 *
 * 3R-T3-tel-pendant-telechargement: Hugo's phone, served by this PC (T3), is
 * a player of the account too — its stream would fight this PC's download the
 * same way. Once the PC's server says the phone reads ({@link followElsewhere},
 * started by the app), a phone stream on an account this PC downloads from
 * reads the plan and holds the downloads like a start here; every player,
 * here or on the phone, keeps the hold, and its room is the plan's places
 * less the players reading from the account and the places someone else
 * holds there (3R-PAUSE-TELECHARGEMENT-AUTRE-APPAREIL-F1: « Lancer quand
 * même » on a full account paused nothing).
 *
 * A download the user resumes or cancels during the playback is left as the
 * user left it: one playback never pauses it twice, nor resumes it.
 *
 * IDEE-160 (« Une longue pause rend ta place », his choice of 22 Dec 2026):
 * a film asleep in a long pause has closed its connection. What this service
 * paused for it goes on; it pauses again once he plays the film. The same
 * for a film handed to VLC on his PC (DEFAUT-PC-VLC-PERD-LA-PLACE-F5).
 */
@Injectable({ providedIn: 'root' })
export class PlaybackDownloadPauseService {
    private readonly downloads = inject(DownloadsService);
    private readonly anywhere = inject(PlayingAnywhereService);
    private readonly place = inject(DownloadPlaceService);
    private readonly streams = inject(PlayingStreamsService);
    // Read when needed, never before: the check that builds this service
    // starts nothing else.
    private readonly injector = inject(Injector);
    private readonly holds = new Map<string, Hold>();
    /** The phone's streams whose plan was asked: `account\nurl`. */
    private readonly asked = new Set<string>();
    private followingElsewhere = false;

    constructor() {
        effect(() => {
            this.anywhere.openNow();
            this.anywhere.connectedNow();
            this.downloads.downloads();
            untracked(() => this.follow());
        });
    }

    /**
     * A start goes ahead on `account` (« Compte plein » said yes): when the
     * plan is known, its downloads that would go over it pause at once, until
     * no player reads from the account. No plan read: nothing changes — a
     * doubt never pauses anything.
     *
     * `others`: the places someone else holds on the account, read with the
     * plan (3R-PAUSE-TELECHARGEMENT-AUTRE-APPAREIL-F1) — on two places, one
     * held by another device, the player's start leaves no room for a
     * download. Kept until the hold ends: a device that lets go meanwhile
     * gives back nothing paused (as before, nothing resumes while a player
     * of the account reads); a newer start's read replaces it.
     */
    beforeStart(
        account: PlaybackPauseAccount,
        userInfo:
            | Pick<XtreamAccountInfo['user_info'], 'max_connections'>
            | null
            | undefined,
        others = 0
    ): void {
        const places = Number(userInfo?.max_connections);
        if (!Number.isInteger(places) || places < 1) return;
        const elsewhere =
            Number.isFinite(others) && others > 0 ? Math.floor(others) : 0;
        let hold = this.holds.get(account._id);
        if (!hold) {
            hold = {
                account,
                places,
                others: elsewhere,
                paused: [],
                seen: false,
                lent: false,
                timer: null,
                full: false,
                told: false,
            };
            this.holds.set(account._id, hold);
        }
        hold.others = elsewhere;
        this.stopTimer(hold);
        hold.seen = false;
        hold.lent = false;
        this.armTimer(hold);
        this.pauseOverPlan(
            hold,
            this.downloads.downloads(),
            untracked(this.anywhere.connectedNow)
        );
        this.place.taken.set(true);
        this.tellPhone();
    }

    /**
     * The phone reads (the PC's server said so): from now on, a phone stream
     * on an account this PC downloads from holds its downloads like a start
     * here. Called once; again, it does nothing.
     */
    followElsewhere(): void {
        if (this.followingElsewhere) return;
        this.followingElsewhere = true;
        const accounts = this.injector
            .get(Store)
            .selectSignal(selectAllPlaylistsMeta);
        effect(
            () => {
                const there = this.anywhere.elsewhereNow();
                const list = this.downloads.downloads();
                const all = accounts();
                untracked(() => this.askForPhone(there, list, all));
            },
            { injector: this.injector }
        );
    }

    /** Paused for a player, never by hand: it goes on once it stops. */
    pausedForPlayback(id: number): boolean {
        return [...this.holds.values()].some(({ paused }) =>
            paused.includes(id)
        );
    }

    private askForPhone(
        there: readonly string[],
        list: readonly DownloadItem[],
        accounts: readonly PlaylistMeta[]
    ): void {
        for (const key of this.asked) {
            if (!there.includes(key.slice(key.indexOf('\n') + 1))) {
                this.asked.delete(key);
            }
        }
        for (const url of there) {
            const account = phoneAccount(url, list, accounts);
            if (!account || this.holds.has(account._id)) continue;
            const key = `${account._id}\n${url}`;
            if (this.asked.has(key)) continue;
            this.asked.add(key);
            const api = this.injector.get(XtreamApiService);
            void readAccountUserInfo(api, account).then((userInfo) => {
                // The phone let it go meanwhile: nothing to hold.
                if (!untracked(this.anywhere.elsewhereNow).includes(url)) {
                    return;
                }
                this.beforeStart(account, userInfo);
                untracked(() => this.follow());
            });
        }
    }

    private follow(): void {
        const reading = this.anywhere.openNow();
        const connected = this.anywhere.connectedNow();
        const list = this.downloads.downloads();
        for (const hold of this.holds.values()) {
            if (reads(connected, hold)) {
                hold.seen = true;
                hold.lent = false;
                this.stopTimer(hold);
            } else if (
                hold.seen &&
                !hold.timer &&
                !(hold.lent && reads(reading, hold))
            ) {
                hold.timer = setTimeout(
                    () => this.release(hold),
                    PLAYBACK_PAUSE_RELEASE_DELAY_MS
                );
            }
            if (!hold.lent) this.pauseOverPlan(hold, list, connected);
        }
        this.tellPlace(connected);
        this.sayAwaited(reading, list);
        this.tellPhone();
    }

    /**
     * Ideas 132 and 136: what a download starting again on its own waits
     * for; never for a film asleep, which gave its place back.
     */
    private tellPlace(connected: readonly string[]): void {
        const held = [...this.holds.values()].some(({ lent }) => !lent);
        this.place.taken.set(connected.length > 0 || held);
    }

    /** Which streams on screen keep a download waiting for their place. */
    private sayAwaited(
        reading: readonly string[],
        list: readonly DownloadItem[]
    ): void {
        const onPhone = !!phoneApp()?.downloads;
        const waiting = [...this.holds.values()].filter((hold) =>
            list.some(({ id, status, playlistId }) =>
                onPhone
                    ? hold.full &&
                      !hold.lent &&
                      status === 'queued' &&
                      playlistId === hold.account._id
                    : status === 'paused' && hold.paused.includes(id)
            )
        );
        this.streams.awaited.set(
            reading.filter((url) =>
                waiting.some(({ account }) =>
                    isXtreamAccountStreamUrl(url, account)
                )
            )
        );
    }

    private pauseOverPlan(
        hold: Hold,
        list: readonly DownloadItem[],
        reading: readonly string[]
    ): void {
        // The players reading from the account, here and on the phone; one
        // at least: a start's player is on its way. Someone else's places
        // stay theirs.
        const players = reading.filter((url) =>
            isXtreamAccountStreamUrl(url, hold.account)
        ).length;
        const room = Math.max(
            0,
            hold.places - hold.others - Math.max(1, players)
        );
        const mine = list.filter(
            (item) => item.playlistId === hold.account._id
        );
        const fresh = (status: DownloadItem['status']) =>
            mine.filter(
                (item) =>
                    item.status === status && !hold.paused.includes(item.id)
            );
        const over =
            mine.filter((item) => item.status === 'downloading').length - room;
        const toPause = over > 0 ? fresh('downloading').slice(-over) : [];
        // With no room at all, a queued one would take the place next.
        if (room === 0) toPause.push(...fresh('queued'));
        hold.full = room === 0;
        // On the phone they wait by themselves (`tellPhone`).
        for (const item of phoneApp()?.downloads ? [] : toPause) {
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

    /**
     * The phone's queue (`FilmDownloads.java`) gives the place and takes it
     * back itself, with the page asleep too: it is told the accounts that
     * have none left. A pause made from here would outlive a page closed.
     */
    private tellPhone(): void {
        const full = [...this.holds.values()].filter(
            (hold) => hold.full && !hold.lent
        );
        phoneApp()
            ?.downloads?.downloadsWatches?.(
                full.map(({ account }) => account._id)
            )
            .catch((error) =>
                console.error('[Downloads] The phone was not told:', error)
            );
    }

    private release(hold: Hold): void {
        hold.timer = null;
        const connected = untracked(this.anywhere.connectedNow);
        if (reads(connected, hold)) return;
        // Asleep, still on screen: the hold stays, for his « Lecture ».
        hold.lent = reads(untracked(this.anywhere.openNow), hold);
        if (!hold.lent) this.holds.delete(hold.account._id);
        this.tellPhone();
        this.tellPlace(connected);
        const byId = new Map(
            this.downloads.downloads().map((item) => [item.id, item])
        );
        // Only what is still paused: a download cancelled or resumed by
        // hand meanwhile stays as the user left it.
        const back = hold.paused.filter(
            (id) => byId.get(id)?.status === 'paused'
        );
        hold.paused = hold.paused.filter((id) => !back.includes(id));
        for (const id of back) void this.downloads.resumeDownload(id);
        // On the phone nothing else moves then: its queue was only told.
        this.sayAwaited(this.anywhere.playingNow(), this.downloads.downloads());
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

function reads(urls: readonly string[], { account }: Hold): boolean {
    return urls.some((url) => isXtreamAccountStreamUrl(url, account));
}

/**
 * The Xtream account a phone stream reads from, when this PC downloads from
 * it (a download running or waiting its turn); otherwise `null`.
 */
function phoneAccount(
    url: string,
    list: readonly DownloadItem[],
    accounts: readonly PlaylistMeta[]
): PhoneAccount | null {
    for (const meta of accounts) {
        const { _id, serverUrl, username, password, userAgent } = meta;
        if (!serverUrl || !username || !password) continue;
        const account = { _id, serverUrl, username, password, userAgent };
        if (!isXtreamAccountStreamUrl(url, account)) continue;
        const pulls = list.some(
            (item) =>
                item.playlistId === _id &&
                (item.status === 'downloading' || item.status === 'queued')
        );
        if (pulls) return account;
    }
    return null;
}
