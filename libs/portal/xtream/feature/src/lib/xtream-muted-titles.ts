import { Injectable, Injector, computed, inject } from '@angular/core';
import type { PortalCatalogMutedTitles } from '@iptvnator/portal/shared/util';
import {
    HIDE_MUTED_OF,
    MUTED_LIST_OF,
    XtreamApiService,
    XtreamStore,
    type MutedTitleKind,
    type MutedTitleList,
} from '@iptvnator/portal/xtream/data-access';
import {
    LIVE_MUTED_PROBE_WAIT_MS,
    LiveChannelChecker,
    keepMutedVerdict,
    liveCheckCredentials,
    probeMutedTitle,
    readLiveAccount,
    readMutedTitleIds,
    runLiveAsk,
    type MutedTitleProbe,
} from '@iptvnator/portal/xtream/muted-titles';
import { StreamProbeService } from '@iptvnator/services';
import type { StreamProbeHeaders } from '@iptvnator/shared/interfaces';
import { XtreamMutedRecheck } from './xtream-muted-recheck';

// R4: the list, its probe and the 407 live in the data-access library, where
// the home page reads and writes the very same list (their own entry, off
// the web's first load); named here as before.
export {
    MAX_MUTED_TITLES,
    MUTED_TITLES_STORAGE_PREFIX,
    REFUSED_STREAM_HTTP_STATUS,
    mutedVerdict,
} from '@iptvnator/portal/xtream/muted-titles';

/** Each screen's toolbar switch, as the old `xh:hideMuets:<screen>` was. */
export const hideMutedStorageKey = (kind: MutedTitleKind) =>
    `aurora-catalog-hide-muted-${kind}`;
/** Films' switch, the key C72 A wrote. */
export const HIDE_MUTED_STORAGE_KEY = hideMutedStorageKey('vod');
/** A title's verdict stands this long: reopening it asks nothing. */
export const MUTED_VERDICT_KEPT_MS = 10 * 60_000;
const MAX_VERDICTS = 500;
const KINDS = Object.keys(MUTED_LIST_OF) as MutedTitleKind[];

const sameIds = (a: ReadonlySet<number>, b: ReadonlySet<number>) =>
    a.size === b.size && [...a].every((id) => b.has(id));

/** Optional, like a probe that cannot reach the provider. */
export interface MutedProbeOptions {
    /**
     * A playback just failed: ask again even within the kept verdict, as the
     * old player did (D1228) — never trust the page's earlier answer.
     */
    readonly fresh?: boolean;
    /**
     * S2-1 (Hugo, 28 Nov 2026 at 20:30: « pour Ciné Plus classique, ils me
     * disent impossible de charger le flux. Donc là, mettre une petite
     * pastille »): asked when the provider refused the stream with a 407 —
     * `true` when the refusal is the title's own (nobody else holds the
     * account), which keeps it muted; `false` or a failure gives no verdict.
     * Without it a 407 says nothing, as before (Films and Series).
     */
    readonly confirmRefusal?: () => Promise<boolean>;
    /**
     * R4: read once the answer came — `false` drops it (no verdict, asked
     * again next time). The background sweep's: a playback that started
     * while it asked may have cut the stream, so its answer says nothing.
     */
    readonly keepIf?: () => boolean;
    /**
     * 3R-FICHE-SERIE-PREND-LA-PLACE (the 5th window, 5 Dec 2026): a film's or
     * a series' page never takes a place from someone, as the channels' round
     * (`live-account-guards.ts`) — Hugo's provider counts these 4 KB about
     * 5 min (measured on 5 Dec 2026 at 10:42) and keeps the newest
     * connection. 3R-SON-1ER-LANCEMENT-NOIR: nor from this app's player — a
     * « Lire » clicked at once found the one place held by its own page's
     * probe and stayed black at 0:00 for 60 s. So a page asks only when a
     * place stays free for the player besides its own probe
     * (`liveRoomBesidePlayer`: two free places, on a plan that says its size).
     * Read once just before (`player_api.php`, no place taken, 2 s at most);
     * fewer free places, an account that cannot tell, or a read that fails:
     * nothing asked, no verdict — the next opening asks again.
     */
    readonly onlyWithRoom?: Parameters<typeof liveCheckCredentials>[0];
    /**
     * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »): a
     * playback that just failed (C425 B) asks on the phone too, through its
     * PC (`StreamProbeService.probeOnDemand`). Without it, as before: the PC
     * alone — the phone's pages and background checks never ask.
     */
    readonly onDemand?: boolean;
}

/**
 * « Masquer ceux qui ne répondent pas » (C72 A, Hugo, 18 Nov 2026 at 20:05;
 * C103 A, 21 Nov 2026 at 21:21: « pour film serie et direct »): a film or a
 * series page opened, or a channel that failed to play, asks its provider for
 * 4 KB; the titles that answer without a byte, 404 or 410 make the account's
 * list for that screen, which its toolbar offers to hide, and a title that
 * answers again leaves it. The screen shown is the store's content type.
 */
@Injectable({ providedIn: 'root' })
export class XtreamMutedTitlesService implements PortalCatalogMutedTitles {
    private readonly store = inject(XtreamStore);
    private readonly probes = inject(StreamProbeService);
    /** C510 B: a failed playback's ask, made on the phone by its PC too. */
    private readonly onDemandProbes: MutedTitleProbe = {
        probe: (url, method, headers, options) =>
            this.probes.probeOnDemand(url, method, headers, options),
    };
    /** Notes our asks on an account; holds them off while a start is checked. */
    private readonly checker = inject(LiveChannelChecker);
    /** The provider's API, read lazily: only a page's ask reads its places. */
    private readonly injector = inject(Injector);
    /** `playlist:kind:title` → when its verdict was asked; oldest first. */
    private readonly verdicts = new Map<string, number>();
    /** C425: Films' and Series' muted titles, asked again every 3 h. */
    private readonly recheck = inject(XtreamMutedRecheck);

    constructor() {
        this.recheck.attach((kind, playlistId, titleId, url, headers, opts) =>
            this.probeTitle(kind, playlistId, titleId, url, headers, opts)
        );
    }

    private readonly kind = computed((): MutedTitleKind =>
        this.store.selectedContentType()
    );
    private readonly shownIds = computed(() => {
        const list = this.listOf(this.kind());
        return list && list.playlistId === this.store.currentPlaylist()?.id
            ? list.ids
            : null;
    });
    /** Films, Series and Direct, each with its own list and switch. */
    readonly supported = computed(() => KINDS.includes(this.kind()));
    readonly count = computed(() => this.shownIds()?.size ?? 0);
    readonly ids = computed<ReadonlySet<string>>(
        () => new Set([...(this.shownIds() ?? [])].map(String))
    );
    readonly enabled = computed(() => this.switchOf(this.kind()));

    /**
     * The screen shown, or the one named: Direct names `live`, whatever the
     * store last listed (C103 A).
     */
    setEnabled(value: boolean, kind: MutedTitleKind = this.kind()): void {
        this.writeSwitch(kind, value);
        try {
            localStorage.setItem(hideMutedStorageKey(kind), value ? '1' : '0');
        } catch {
            // A storage that refuses keeps it for the session only.
        }
    }

    /** Each screen's list and switch for the account, read back into the store. */
    restore(playlistId: string | undefined): void {
        for (const kind of KINDS) {
            let hide = false;
            try {
                hide = localStorage.getItem(hideMutedStorageKey(kind)) === '1';
            } catch {
                // Unreadable storage: the switch stays off.
            }
            this.writeSwitch(kind, hide);
            if (playlistId)
                this.publish(
                    kind,
                    playlistId,
                    readMutedTitleIds(playlistId, kind)
                );
        }
    }

    /** Asks the provider about the film whose page just opened (C72 A). */
    probeOpenedFilm(
        playlistId: string,
        filmId: number,
        streamUrl: string,
        headers: StreamProbeHeaders,
        options: MutedProbeOptions = {}
    ): Promise<boolean | null> {
        return this.probeTitle(
            'vod',
            playlistId,
            filmId,
            streamUrl,
            headers,
            options
        );
    }

    /**
     * Asks the provider about one title — a series by its own id (never an
     * episode's), probed through the stream of one of its episodes — and
     * keeps the verdict in that screen's list. Resolves to the verdict:
     * muted, answering, or null when the provider said nothing usable.
     */
    async probeTitle(
        kind: MutedTitleKind,
        playlistId: string,
        titleId: number,
        streamUrl: string,
        headers: StreamProbeHeaders,
        options: MutedProbeOptions = {}
    ): Promise<boolean | null> {
        if (
            !(options.onDemand
                ? this.probes.onDemandAvailable
                : this.probes.isAvailable) ||
            !streamUrl ||
            !Number.isSafeInteger(titleId) ||
            titleId <= 0
        )
            return null;
        const key = `${playlistId}:${kind}:${titleId}`;
        const askedAt = this.verdicts.get(key);
        if (
            !options.fresh &&
            askedAt !== undefined &&
            Date.now() - askedAt < MUTED_VERDICT_KEPT_MS
        )
            return null;
        this.verdicts.delete(key);
        this.verdicts.set(key, Date.now());
        if (this.verdicts.size > MAX_VERDICTS) {
            this.verdicts.delete(this.verdicts.keys().next().value as string);
        }

        const ask = async (): Promise<boolean | null> => {
            // 3R-FICHE-SERIE-PREND-LA-PLACE: a page asks only when a place
            // stays free for the player besides its own probe
            // (3R-SON-1ER-LANCEMENT-NOIR), before `ownAsk`: nothing is noted.
            if (
                options.onlyWithRoom &&
                !(await this.hasRoomBesidePlayer(options.onlyWithRoom))
            ) {
                this.verdicts.delete(key);
                return null;
            }
            // 3R-SONDE-FILMS-COMPTE-PLEIN (the 5th window, 4 Dec 2026): the
            // provider may count this ask as ours up to 90 s after it ends,
            // like the channels' round's: noted where « Compte plein » reads
            // (`ownHoldUntil`), whatever it answers. None is made while a
            // start is checked on the account — `null`, as a useless answer.
            // 3R-SONDE-CHAINE-RATEE: a playback that just failed (`fresh`)
            // waits for that check to end instead — its ⚠ (C103 A) and the
            // « somebody is on the account » (C179) hang on this answer.
            // C361 a: a channel waits 25 s for its answer; a film's or a
            // series' page keeps 10 s (« Compte plein » would wait it out).
            const probe = () =>
                probeMutedTitle(
                    options.onDemand ? this.onDemandProbes : this.probes,
                    streamUrl,
                    headers,
                    options.confirmRefusal,
                    undefined,
                    kind === 'live' ? LIVE_MUTED_PROBE_WAIT_MS : undefined
                );
            const muted = options.fresh
                ? await this.checker.ownAskAfterHold(playlistId, probe)
                : await this.checker.ownAsk(playlistId, probe);
            if (muted === null || (options.keepIf && !options.keepIf())) {
                // No verdict: the next opening asks again.
                this.verdicts.delete(key);
                return null;
            }
            this.recordVerdict(kind, playlistId, titleId, muted);
            // C425: the address a muted film or series is asked again on.
            if (kind !== 'live')
                this.recheck.note(kind, playlistId, titleId, streamUrl, muted);
            return muted;
        };
        // R4: one ask at a time on an account's channels — the background
        // sweep's, the minute recheck's and a failed playback's (Hugo's
        // provider gives a single place).
        return kind === 'live' ? runLiveAsk(playlistId, ask) : ask();
    }

    /**
     * A place stays free on the account for the player besides a page's
     * probe (`liveRoomBesidePlayer`), by the round's own read
     * (`readLiveAccount`).
     */
    private async hasRoomBesidePlayer(
        account: NonNullable<MutedProbeOptions['onlyWithRoom']>
    ): Promise<boolean> {
        const read = await readLiveAccount(
            this.injector.get(XtreamApiService),
            liveCheckCredentials(account)
        );
        return read.roomBesidePlayer;
    }

    /**
     * Keeps a verdict learnt without a probe — a channel whose picture came
     * leaves Direct's list at once (C103 A: « une chaîne qui remarche en
     * sort »).
     */
    recordVerdict(
        kind: MutedTitleKind,
        playlistId: string,
        titleId: number,
        muted: boolean
    ): void {
        if (!Number.isSafeInteger(titleId) || titleId <= 0) return;
        // The list as kept (written only when it changed), into the store.
        this.publish(
            kind,
            playlistId,
            keepMutedVerdict(playlistId, kind, titleId, muted)
        );
    }

    /** Whether a title is in the list of the account shown. */
    isMuted(kind: MutedTitleKind, titleId: number): boolean {
        const list = this.listOf(kind);
        return (
            !!list &&
            list.playlistId === this.store.currentPlaylist()?.id &&
            list.ids.has(titleId)
        );
    }

    /** A screen's own switch, whatever the store shows (Direct reads its own). */
    hiddenOn(kind: MutedTitleKind): boolean {
        return this.switchOf(kind);
    }

    /** The muted ids of a screen for the account shown (Direct reads its own). */
    idsOf(kind: MutedTitleKind): ReadonlySet<number> {
        const list = this.listOf(kind);
        return list && list.playlistId === this.store.currentPlaylist()?.id
            ? list.ids
            : new Set();
    }

    /** A store without a screen's list (an older one) holds none. */
    private listOf(kind: MutedTitleKind): MutedTitleList | null {
        return this.store[MUTED_LIST_OF[kind]]?.() ?? null;
    }

    private switchOf(kind: MutedTitleKind): boolean {
        return this.store[HIDE_MUTED_OF[kind]]?.() ?? false;
    }

    /** Films go through `setHideMutedVod`, the setter C72 A's callers know. */
    private writeSwitch(kind: MutedTitleKind, value: boolean): void {
        if (this.switchOf(kind) === value) return;
        if (kind === 'vod') this.store.setHideMutedVod(value);
        else this.store.setHideMutedTitles(kind, value);
    }

    /**
     * Into the store, for the account shown only (a probe can settle after
     * a switch), unless it already holds this very list — or holds nothing
     * of this account and there is nothing to hold.
     */
    private publish(
        kind: MutedTitleKind,
        playlistId: string,
        ids: ReadonlySet<number>
    ): void {
        if (this.store.currentPlaylist()?.id !== playlistId) return;
        const held = this.listOf(kind);
        if (held?.playlistId === playlistId && sameIds(held.ids, ids)) return;
        if (ids.size === 0 && held?.playlistId !== playlistId) return;
        if (kind === 'vod') this.store.setMutedVod(playlistId, ids);
        else this.store.setMutedTitles(kind, playlistId, ids);
    }
}
