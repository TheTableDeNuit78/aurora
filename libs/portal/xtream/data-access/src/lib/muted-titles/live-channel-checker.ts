import {
    Injectable,
    Injector,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import { RELEASED_STREAM_GRACE_MS } from '../account-info/account-connections';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { XtreamUrlService } from '../services/xtream-url.service';
import { nothingReadsOnAccount, readLiveAccount } from './live-account-guards';
import { runLiveAsk } from './live-ask-lock';
import {
    LIVE_CHECK_AFTER_PLAYBACK_MS,
    LIVE_CHECK_AFTER_PLAYBACK_RETRY_MS,
    LIVE_CHECK_EVERYWHERE_DELAY_MS,
    LIVE_CHECK_EVERYWHERE_RETRY_MS,
    LIVE_RECHECK_EVERY_MS,
    liveCountryChannels,
    liveRecheckOrder,
} from './live-check-rules';
import {
    LIVE_SWEEP_FRESH_MS,
    LIVE_SWEEP_RETRY_MS,
    LiveMutedSweep,
    type LiveSweepCandidates,
} from './live-muted-sweep';
import {
    ourStreamsOnAccount,
    probeMutedTitle,
    readRefusalVerdict,
} from './muted-probe';
import { keepMutedVerdict, readMutedTitleIds } from './muted-titles-storage';

/** An Xtream account as the checker asks it. */
export interface LiveCheckAccount {
    readonly id: string;
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
    readonly referrer?: string;
    readonly origin?: string;
}

/** The app's players (`PlayingStreamsService`), given by whoever starts it. */
export interface LiveCheckPlayback {
    readonly playingNow: Signal<readonly string[]>;
    playingUrls(): readonly string[];
    stoppedWithin(withinMs: number, nowMs: number): readonly string[];
}

/** What one screen shows of an account (`LiveSweepCandidates`, each optional). */
export type LiveCheckScreen = Partial<LiveSweepCandidates>;

/** A channel's verdict, as the screens hear it. */
export type LiveCheckVerdict = (
    playlistId: string,
    channelId: number,
    muted: boolean
) => void;

interface ShownOn {
    readonly playlistId: string;
    readonly screen: LiveCheckScreen;
}

interface AccountState {
    account: LiveCheckAccount;
    readonly sweep: LiveMutedSweep;
    formats: string[] | undefined;
    everywhere: readonly number[];
    everywhereTimer: ReturnType<typeof setTimeout> | undefined;
    recheckTimer: ReturnType<typeof setTimeout> | undefined;
    recheckRunning: boolean;
    recheckAsk: AbortController | null;
    readonly recheckedAt: Map<number, number>;
    /** Asked without a clear answer (a refusal, a 5xx, nothing in 5 s). */
    readonly unclear: Set<number>;
}

/**
 * 3R-T1 — one checker of the channels for the whole app (C230 a′, C232 a′,
 * C235 a, C229 a; Hugo, 30 Nov 2026 at 18:06: « verifie la chaine essaye
 * d'aller le plus vite possible sans se tromper »). It replaces Direct's and
 * the home page's sweeps and Direct's minute recheck: one sweep per Xtream
 * account, whatever screen is open, while nothing of the app reads on it,
 * the window shows, nothing downloads from it and it has a free place.
 * Each screen tells what it shows (`show`): on screen first, then the 50
 * that follow (« Tout » included), his recent and favourite ones, the rest
 * of the category; then, wherever he is, the account's channels of his
 * country. Its muted channels are asked again every minute, those on a
 * screen first. A playback that starts cuts the ask under way; one that ends
 * lets the asking come back within seconds. One ask at a time per account
 * (`runLiveAsk`), its verdict kept in the list every screen reads
 * (`keepMutedVerdict`), dropped if a playback started meanwhile.
 */
@Injectable({ providedIn: 'root' })
export class LiveChannelChecker {
    private readonly injector = inject(Injector);
    private playback: (() => LiveCheckPlayback) | null = null;
    private readonly states = new Map<string, AccountState>();
    private readonly shown = new Map<string, ShownOn>();
    private readonly listeners = new Set<LiveCheckVerdict>();
    private readonly changes = signal(0);
    private lastStopAt = Number.NEGATIVE_INFINITY;
    private wasPlaying = false;

    /** Bumped after each ask and each verdict: the screens read again. */
    readonly version = this.changes.asReadonly();

    /** The app's players; the first given stays (one per app). */
    usePlayback(playback: () => LiveCheckPlayback): void {
        if (this.playback) return;
        this.playback = playback;
        effect(
            () => {
                const playing = playback().playingNow().length > 0;
                untracked(() => this.playingChanged(playing));
            },
            { injector: this.injector }
        );
    }

    /**
     * The accounts the app knows (the shell's, all of them): their channels of
     * his country are asked wherever he is, once the app has settled. An
     * account gone from the list is asked no more.
     */
    setAccounts(
        accounts: readonly LiveCheckAccount[],
        delayMs = LIVE_CHECK_EVERYWHERE_DELAY_MS
    ): void {
        const kept = new Set(accounts.map((account) => account.id));
        for (const [playlistId, state] of this.states) {
            if (kept.has(playlistId)) continue;
            clearTimeout(state.everywhereTimer);
            state.everywhereTimer = undefined;
            state.everywhere = [];
            if (this.screensOf(playlistId).length > 0) continue;
            clearTimeout(state.recheckTimer);
            state.recheckTimer = undefined;
            state.recheckAsk?.abort();
            state.sweep.dispose();
            this.states.delete(playlistId);
        }
        for (const account of accounts) {
            const state = this.stateOf(account);
            if (state.everywhereTimer === undefined && !state.everywhere.length)
                this.readEverywhere(state, delayMs);
        }
    }

    /** What a screen shows now, for one account (asked first). */
    show(key: string, account: LiveCheckAccount, screen: LiveCheckScreen): void {
        const state = this.stateOf(account);
        this.shown.set(key, { playlistId: account.id, screen });
        state.sweep.poke();
        this.scheduleRecheck(state, LIVE_RECHECK_EVERY_MS);
    }

    /** The screen went. */
    hide(key: string): void {
        this.shown.delete(key);
    }

    /** A channel whose picture came: its answer is fresh, and clear. */
    answered(playlistId: string, channelId: number): void {
        const state = this.states.get(playlistId);
        state?.unclear.delete(channelId);
        state?.sweep.answered(playlistId, channelId);
        this.changes.update((count) => count + 1);
    }

    /** A verdict kept by the checker; returns its removal. */
    onVerdict(listener: LiveCheckVerdict): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** When each of the account's channels was last asked. */
    askedAt(playlistId: string): ReadonlyMap<number, number> {
        const state = this.states.get(playlistId);
        return state ? state.sweep.askedAt(playlistId) : new Map();
    }

    /**
     * Checked: asked with a clear answer less than 30 minutes ago (a channel
     * never asked, or whose last ask said nothing clear, is not).
     */
    checked(playlistId: string, channelId: number, now = Date.now()): boolean {
        const at = this.askedAt(playlistId).get(channelId);
        return (
            at !== undefined &&
            now - at < LIVE_SWEEP_FRESH_MS &&
            !this.states.get(playlistId)?.unclear.has(channelId)
        );
    }

    /** Never asked, or its last ask said nothing clear. */
    unchecked(playlistId: string, channelId: number): boolean {
        return (
            !this.askedAt(playlistId).has(channelId) ||
            !!this.states.get(playlistId)?.unclear.has(channelId)
        );
    }

    private playingChanged(playing: boolean): void {
        if (playing && !this.wasPlaying)
            for (const state of this.states.values()) {
                state.sweep.interrupt();
                state.recheckAsk?.abort();
            }
        if (!playing && this.wasPlaying) {
            this.lastStopAt = Date.now();
            for (const state of this.states.values()) state.sweep.poke();
        }
        this.wasPlaying = playing;
    }

    private retryMs = (): number =>
        Date.now() - this.lastStopAt < LIVE_CHECK_AFTER_PLAYBACK_MS
            ? LIVE_CHECK_AFTER_PLAYBACK_RETRY_MS
            : LIVE_SWEEP_RETRY_MS;

    private stateOf(account: LiveCheckAccount): AccountState {
        const known = this.states.get(account.id);
        if (known) {
            known.account = account;
            return known;
        }
        const playlistId = account.id;
        const state: AccountState = {
            account,
            formats: undefined,
            everywhere: [],
            everywhereTimer: undefined,
            recheckTimer: undefined,
            recheckRunning: false,
            recheckAsk: null,
            recheckedAt: new Map(),
            unclear: new Set(),
            sweep: new LiveMutedSweep(
                {
                    playlistId: () => playlistId,
                    candidates: () => this.candidatesOf(state),
                    muted: () => this.mutedOf(playlistId),
                    idle: () => this.idle(state),
                    hasRoom: () => this.hasRoom(state),
                    probe: (_id, channelId, signal) =>
                        this.ask(state, channelId, signal),
                },
                { retryMs: this.retryMs }
            ),
        };
        this.states.set(playlistId, state);
        return state;
    }

    /** Still one of the app's accounts (not removed since). */
    private known(state: AccountState): boolean {
        return this.states.get(state.account.id) === state;
    }

    private screensOf(playlistId: string): LiveCheckScreen[] {
        const screens: LiveCheckScreen[] = [];
        for (const shown of this.shown.values())
            if (shown.playlistId === playlistId) screens.push(shown.screen);
        return screens;
    }

    private candidatesOf(state: AccountState): LiveSweepCandidates {
        const screens = this.screensOf(state.account.id);
        const all = (
            pick: (screen: LiveCheckScreen) => readonly number[] | undefined
        ): number[] => {
            const ids: number[] = [];
            // One by one: « Tout » can hold tens of thousands (no spread).
            for (const screen of screens)
                for (const id of pick(screen) ?? []) ids.push(id);
            return ids;
        };
        return {
            visible: all((screen) => screen.visible),
            ahead: all((screen) => screen.ahead),
            extras: all((screen) => screen.extras),
            rest: all((screen) => screen.rest),
            everywhere: [
                ...all((screen) => screen.everywhere),
                ...state.everywhere,
            ],
        };
    }

    private mutedOf(playlistId: string): ReadonlySet<number> {
        return readMutedTitleIds(playlistId, 'live');
    }

    private pullingFrom(playlistId: string): number {
        return untracked(this.injector.get(DownloadsService).downloads).filter(
            (item) =>
                item.playlistId === playlistId && item.status === 'downloading'
        ).length;
    }

    private idle(state: AccountState): boolean {
        const playback = this.playback?.();
        return (
            !!playback &&
            this.injector.get(StreamProbeService).isAvailable &&
            (typeof document === 'undefined' ||
                document.visibilityState !== 'hidden') &&
            nothingReadsOnAccount(
                playback.playingUrls(),
                state.account,
                this.mutedOf(state.account.id)
            ) &&
            this.pullingFrom(state.account.id) === 0
        );
    }

    private credentials(account: LiveCheckAccount) {
        return {
            serverUrl: account.serverUrl,
            username: account.username,
            password: account.password,
            userAgent: account.userAgent?.trim() || undefined,
        };
    }

    private async hasRoom(state: AccountState): Promise<boolean> {
        const read = await readLiveAccount(
            this.injector.get(XtreamApiService),
            this.credentials(state.account)
        );
        state.formats = read.allowedOutputFormats;
        return read.room;
    }

    /** One channel, one ask at a time on the account; its verdict kept. */
    private ask(
        state: AccountState,
        channelId: number,
        signal: AbortSignal
    ): Promise<unknown> {
        const playlistId = state.account.id;
        return runLiveAsk(playlistId, async () => {
            if (signal.aborted || !this.idle(state)) return;
            const account = state.account;
            const streamUrl = this.injector
                .get(XtreamUrlService)
                .constructLiveUrl(
                    {
                        ...this.credentials(account),
                        allowedOutputFormats: state.formats,
                    },
                    channelId
                );
            if (!streamUrl) return;
            const playback = this.playback?.();
            const verdict = await probeMutedTitle(
                this.injector.get(StreamProbeService),
                streamUrl,
                {
                    userAgent: account.userAgent,
                    referer: account.referrer,
                    origin: account.origin,
                },
                async () =>
                    (await readRefusalVerdict(
                        this.injector.get(XtreamApiService),
                        this.credentials(account),
                        ourStreamsOnAccount(
                            {
                                playingUrls: playback?.playingUrls() ?? [],
                                stoppedRecently:
                                    playback?.stoppedWithin(
                                        RELEASED_STREAM_GRACE_MS,
                                        Date.now()
                                    ) ?? [],
                                pulling: this.pullingFrom(playlistId),
                            },
                            account,
                            streamUrl
                        )
                    )) === 'channel'
            );
            // A playback that started meanwhile may have cut it: dropped.
            if (signal.aborted || !this.idle(state)) return;
            if (verdict === null) state.unclear.add(channelId);
            else {
                state.unclear.delete(channelId);
                keepMutedVerdict(playlistId, 'live', channelId, verdict);
                for (const listener of this.listeners)
                    listener(playlistId, channelId, verdict);
            }
            this.changes.update((count) => count + 1);
        });
    }

    private readEverywhere(state: AccountState, delayMs: number): void {
        clearTimeout(state.everywhereTimer);
        state.everywhereTimer = setTimeout(() => {
            state.everywhereTimer = undefined;
            const source = this.injector.get(XTREAM_DATA_SOURCE, null);
            if (!source) return;
            source.getCachedContent(state.account.id, 'live').then(
                (rows) => {
                    if (!this.known(state)) return;
                    const ids = liveCountryChannels(rows);
                    if (!ids.length) {
                        this.readEverywhere(state, LIVE_CHECK_EVERYWHERE_RETRY_MS);
                        return;
                    }
                    state.everywhere = ids;
                    state.sweep.poke();
                    this.scheduleRecheck(state, LIVE_RECHECK_EVERY_MS);
                },
                () => this.readEverywhere(state, LIVE_CHECK_EVERYWHERE_RETRY_MS)
            );
        }, delayMs);
    }

    /** The sooner of two rechecks wins. */
    private scheduleRecheck(state: AccountState, delayMs: number): void {
        if (!this.known(state)) return;
        if (state.recheckTimer !== undefined || state.recheckRunning) return;
        state.recheckTimer = setTimeout(() => {
            state.recheckTimer = undefined;
            void this.recheck(state);
        }, delayMs);
    }

    /**
     * S2-2 and C235 a: the account's muted channels asked again, those on a
     * screen first, a few a round, every minute — a channel back has its ⚠
     * gone within a minute, on every screen.
     */
    private async recheck(state: AccountState): Promise<void> {
        const playlistId = state.account.id;
        const muted = this.mutedOf(playlistId);
        // None now: read again in a minute (a click may mark one meanwhile,
        // kept by the screen, not by this checker). Only the list is read.
        if (muted.size === 0) {
            this.scheduleRecheck(state, LIVE_RECHECK_EVERY_MS);
            return;
        }
        state.recheckRunning = true;
        try {
            if (!this.idle(state) || !(await this.hasRoom(state))) return;
            const shown = new Set<number>();
            for (const screen of this.screensOf(playlistId))
                for (const list of [screen.visible, screen.ahead, screen.rest])
                    for (const id of list ?? []) shown.add(id);
            for (const channelId of liveRecheckOrder(
                muted,
                shown,
                state.recheckedAt
            )) {
                if (!this.idle(state)) break;
                // A channel whose picture came meanwhile left the list.
                if (!this.mutedOf(playlistId).has(channelId)) continue;
                state.recheckedAt.set(channelId, Date.now());
                const ask = new AbortController();
                state.recheckAsk = ask;
                await this.ask(state, channelId, ask.signal).catch(
                    () => undefined
                );
                if (ask.signal.aborted) break;
            }
        } finally {
            state.recheckAsk = null;
            state.recheckRunning = false;
            this.scheduleRecheck(state, LIVE_RECHECK_EVERY_MS);
        }
    }
}
