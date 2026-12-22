import {
    Injectable,
    Injector,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import { XtreamApiService } from '../services/xtream-api.service';
import { XtreamUrlService } from '../services/xtream-url.service';
import { nothingReadsOnAccount, readLiveAccount } from './live-account-guards';
import { runLiveAsk } from './live-ask-lock';
import {
    liveCheckRetryMs,
    liveRecheckEveryMs,
    liveRecheckRound,
} from './live-check-pace';
import {
    liveCheckCredentials,
    liveScreensCandidates,
} from './live-check-rules';
import { liveRefusalIsChannel } from './live-check-refusal';
import { liveShownChannels } from './live-check-shown';
import { LiveLastPlaceRechecks } from './live-last-place';
import { LiveRefusalStreaks } from './live-refusal-streaks';
import {
    LIVE_SWEEP_FRESH_MS,
    LiveMutedSweep,
    type LiveSweepCandidates,
} from './live-muted-sweep';
import { LiveOwnHolds } from './live-own-hold';
import { LIVE_MUTED_PROBE_WAIT_MS, probeMutedTitle } from './muted-probe';
import { keepMutedVerdict, readMutedTitleIds } from './muted-titles-storage';
import type {
    LiveCheckAccount,
    LiveCheckAccountState as AccountState,
    LiveCheckPlayback,
    LiveCheckScreen,
    LiveCheckShownOn as ShownOn,
    LiveCheckVerdict,
} from './live-check-types';

export type {
    LiveCheckAccount,
    LiveCheckPlayback,
    LiveCheckScreen,
    LiveCheckVerdict,
} from './live-check-types';

/**
 * 3R-T1 — one checker of the channels for the whole app (C230 a′, C232 a′,
 * C235 a, C229 a; Hugo, 30 Nov 2026 at 18:06: « verifie la chaine essaye
 * d'aller le plus vite possible sans se tromper »). It replaces Direct's and
 * the home page's sweeps and Direct's minute recheck: one sweep per Xtream
 * account, whatever screen is open, while nothing of the app reads on it,
 * nothing downloads from it and it has a free place — Aurora in front or
 * not, behind another window or minimised (C370 D; Hugo, 5 Dec 2026 at
 * 20:10: « fait D quand meme »; C362 c had asked only in front).
 * Each screen tells what it shows (`show`): on screen first, then one
 * screen of those that follow (« Tout » included), his recent and favourite
 * ones — and, since C239 b (Hugo, 19:32 and 19:43), nothing a screen does not
 * show. Its muted channels on a screen are asked again every minute. A new
 * search cuts the ask under way (`searched`, C239 r), and so does a screen
 * that goes unless another one shows its channel (`hide`). A playback that
 * starts cuts the ask under way; one that ends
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
    private readonly own = new LiveOwnHolds();
    /** C484 C: the ⚠ rechecks on the last free place, Aurora hidden only. */
    private readonly lastPlace = new LiveLastPlaceRechecks();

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
     * The accounts the app knows (the shell's, all of them), for the screens
     * that know one by its id alone (`showById`). An account gone from the
     * list is asked no more once no screen shows it.
     */
    setAccounts(accounts: readonly LiveCheckAccount[]): void {
        const kept = new Set(accounts.map((account) => account.id));
        for (const [playlistId, state] of this.states) {
            if (kept.has(playlistId)) continue;
            if (this.screensOf(playlistId).length > 0) continue;
            clearTimeout(state.recheckTimer);
            state.recheckTimer = undefined;
            state.recheckAsk?.abort();
            state.sweep.dispose();
            this.states.delete(playlistId);
        }
        for (const account of accounts) {
            const fresh = !this.states.has(account.id);
            const state = this.stateOf(account);
            // A screen that showed it by its id alone (`showById`) waited.
            if (fresh && this.screensOf(account.id).length > 0)
                this.wake(state);
        }
    }

    /** What a screen shows now, for one account (asked first). */
    show(
        key: string,
        account: LiveCheckAccount,
        screen: LiveCheckScreen
    ): void {
        this.stateOf(account);
        this.showById(key, account.id, screen);
    }

    /**
     * The same, for an account known by its id alone (C229 a, the Favoris
     * page): asked once the shell has given it (`setAccounts`), at once if
     * it has. 3R-SONDE-CHANGE-COMPTE: a screen that showed another account
     * leaves it first, as {@link hide} does — the ask under way there is cut
     * (`hide` of a screen never shown does nothing).
     */
    showById(key: string, playlistId: string, screen: LiveCheckScreen): void {
        if (this.shown.get(key)?.playlistId !== playlistId) this.hide(key);
        this.shown.set(key, { playlistId, screen });
        const state = this.states.get(playlistId);
        if (state) this.wake(state);
    }

    /**
     * C239 r (Hugo, 30 Nov 2026 at 19:32: « si on fait direct une autre
     * recherche il arrête et fait la nouvelle »): the screen shows a new
     * search's results (`onScreen`, the first tiles it draws). They are its
     * screen at once; the channel being asked, by a round or the minute
     * recheck, is cut unless it is among them — it stays due —, and they are
     * asked at once.
     */
    searched(key: string, onScreen: readonly number[]): void {
        const shown = this.shown.get(key);
        const state = shown && this.states.get(shown.playlistId);
        if (!shown || !state) return;
        this.shown.set(key, {
            playlistId: shown.playlistId,
            screen: { ...shown.screen, visible: onScreen, ahead: [] },
        });
        const wanted = new Set(onScreen);
        const keep = (channelId: number) => wanted.has(channelId);
        if (state.recheckAsking !== null && !keep(state.recheckAsking))
            state.recheckAsk?.abort();
        state.sweep.restart(keep);
    }

    /**
     * The screen went. 3R-SONDE-SURVIT-DIRECT (C239 b): the ask under way, a
     * round's or the minute recheck's, is cut unless another screen of the
     * account still shows its channel — it stays due —, so the provider
     * stops counting it within its minute.
     */
    hide(key: string): void {
        const gone = this.shown.get(key);
        this.shown.delete(key);
        const state = gone && this.states.get(gone.playlistId);
        if (!state) return;
        const shown = liveShownChannels(this.screensOf(state.account.id));
        if (state.recheckAsking !== null && !shown.has(state.recheckAsking))
            state.recheckAsk?.abort();
        state.sweep.restart((channelId) => shown.has(channelId));
    }

    /** A channel whose picture came: its answer is fresh, and clear. */
    answered(playlistId: string, channelId: number): void {
        const state = this.states.get(playlistId);
        state?.unclear.delete(channelId);
        this.injector.get(LiveRefusalStreaks).clear(playlistId, channelId);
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

    /**
     * 3R-SONDE-COMPTE-PLEIN-FAUX (the 5th window, 4 Dec 2026): a start is
     * checked on the account (« Compte plein »). The ask under way on it — a
     * round's or the minute recheck's — is cut at once, and nothing more is
     * asked on it until the function returned is called (a 2nd call does
     * nothing); with several holds, until the last one goes. Then the round
     * comes back, as after a playback. An account the checker does not know
     * yet is held all the same, should it learn it meanwhile.
     */
    holdOff(playlistId: string): () => void {
        const release = this.own.hold(playlistId, () =>
            this.states.get(playlistId)?.sweep.poke()
        );
        const state = this.states.get(playlistId);
        state?.sweep.interrupt();
        state?.recheckAsk?.abort();
        return release;
    }

    /**
     * Until when the provider may still count an ask of ours on the account
     * (`LIVE_SWEEP_OWN_HOLD_MS` after it ends; from now while one runs);
     * minus infinity when none was ever made.
     */
    ownHoldUntil(playlistId: string): number {
        return this.own.until(playlistId);
    }

    /**
     * 3R-SONDE-FILMS-COMPTE-PLEIN (the 5th window, 4 Dec 2026): an ask of
     * this app to the provider outside the round — a film's or a series'
     * page, a channel that failed to play. While a start is checked on the
     * account (`holdOff`) it is not made: `null` at once, `ask` never called.
     * Otherwise its start and end are noted like the round's, whatever it
     * answers, and if it rejects (passed on): « Compte plein » waits it out
     * (`ownHoldUntil`). A later `holdOff` does not cut it.
     */
    ownAsk<T>(playlistId: string, ask: () => Promise<T>): Promise<T | null> {
        return this.own.unlessHeld(playlistId, ask);
    }

    /**
     * 3R-SONDE-CHAINE-RATEE: as {@link ownAsk}, for an ask that must be made
     * (a channel that just failed to play): while a start is checked on the
     * account it waits for the check to end instead of being dropped.
     */
    ownAskAfterHold<T>(playlistId: string, ask: () => Promise<T>): Promise<T> {
        return this.own.afterHolds(playlistId, ask);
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

    private retryMs = (): number => liveCheckRetryMs(this.lastStopAt);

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
            recheckTimer: undefined,
            recheckRunning: false,
            recheckAsk: null,
            recheckAsking: null,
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
        return liveScreensCandidates(this.screensOf(state.account.id));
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
            !this.own.held(state.account.id) &&
            this.injector.get(StreamProbeService).isAvailable &&
            nothingReadsOnAccount(
                playback.playingUrls(),
                state.account,
                this.mutedOf(state.account.id)
            ) &&
            this.pullingFrom(state.account.id) === 0
        );
    }

    /**
     * 3R-DIRECT-SANS-ATTENTE-PLACE-F4 (C483 B, Hugo, 10 Dec 2026 at 14:58:
     * « 483B. Faut le faire dès que vous pouvez. »; #670 at 14:37: « Moi, je
     * veux pas attendre. Moi, je le veux direct. »): a probe of the round or
     * of the minute recheck never takes the account's last free place — one
     * stays for his click (`roomBesidePlayer`). The provider still counts a
     * probe 45 to 72 s after it closed (3R-ROND-CONNEXION-OUVERTE, measured
     * on his one-place account), so a click right after one waited for it
     * (« Ta place se libère… », `AccountFullCheckService.askPlace`), and
     * starting anyway was refused (407). On a one-place plan, no probe in
     * the background while Aurora is in front: his click starts at once.
     * Its ⚠ are asked again behind (`recheck`, C484 C).
     */
    private async hasRoom(state: AccountState): Promise<boolean> {
        return (await this.readAccount(state)).roomBesidePlayer;
    }

    /** One read of the account: its places, its formats, its plan. */
    private async readAccount(state: AccountState) {
        const read = await readLiveAccount(
            this.injector.get(XtreamApiService),
            liveCheckCredentials(state.account)
        );
        state.formats = read.allowedOutputFormats;
        state.oneSeat = read.oneSeat;
        return read;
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
                        ...liveCheckCredentials(account),
                        allowedOutputFormats: state.formats,
                    },
                    channelId
                );
            if (!streamUrl) return;
            const playback = this.playback?.();
            // 3R-SONDE-COMPTE-PLEIN-FAUX: its start and end noted, cut or
            // not, whatever it answers (`ownHoldUntil`).
            const verdict = await this.own.during(playlistId, () =>
                probeMutedTitle(
                    this.injector.get(StreamProbeService),
                    streamUrl,
                    {
                        userAgent: account.userAgent,
                        referer: account.referrer,
                        origin: account.origin,
                    },
                    // C255 b: the channel's own refusal makes ⚠ the 2nd time
                    // in a row only (the minute recheck asks it again
                    // meanwhile).
                    () =>
                        this.injector
                            .get(LiveRefusalStreaks)
                            .confirm(
                                playlistId,
                                channelId,
                                this.mutedOf(playlistId).has(channelId),
                                () =>
                                    liveRefusalIsChannel(
                                        this.injector.get(XtreamApiService),
                                        account,
                                        playback,
                                        this.pullingFrom(playlistId),
                                        streamUrl
                                    )
                            ),
                    // A playback that starts cuts it in the main process too.
                    signal,
                    // C361 a: a dead channel may answer only after 20.5 s.
                    LIVE_MUTED_PROBE_WAIT_MS
                )
            );
            // A playback that started meanwhile may have cut it: dropped.
            if (signal.aborted || !this.idle(state)) return;
            if (verdict === null) {
                state.unclear.add(channelId);
                // A 1st refusal: its 2nd ask within the minute (C362 c).
                this.scheduleRecheck(state);
            } else {
                state.unclear.delete(channelId);
                // A clear answer: a refusal before it counts no more.
                this.injector
                    .get(LiveRefusalStreaks)
                    .clear(playlistId, channelId);
                keepMutedVerdict(playlistId, 'live', channelId, verdict);
                for (const listener of this.listeners)
                    listener(playlistId, channelId, verdict);
            }
            this.changes.update((count) => count + 1);
        });
    }

    /** Something new to ask on the account: its sweep, and its minute recheck. */
    private wake(state: AccountState): void {
        state.sweep.poke();
        this.scheduleRecheck(state);
    }

    /**
     * The sooner of two rechecks wins; 5 min apart on one place, a minute
     * while a refusal waits for its 2nd ask (C362 c, C255 b).
     */
    private scheduleRecheck(state: AccountState): void {
        if (!this.known(state) || state.recheckRunning) return;
        const waiting = this.injector
            .get(LiveRefusalStreaks)
            .due(state.account.id, { minGapMs: 0 });
        const dueAt = Date.now() + liveRecheckEveryMs(state.oneSeat, waiting);
        if (state.recheckTimer !== undefined) {
            if ((state.recheckDueAt ?? 0) <= dueAt) return;
            clearTimeout(state.recheckTimer);
        }
        state.recheckDueAt = dueAt;
        state.recheckTimer = setTimeout(() => {
            state.recheckTimer = undefined;
            void this.recheck(state);
        }, dueAt - Date.now());
    }

    /**
     * S2-2: the account's muted channels on a screen asked again, a few a
     * round, every minute — a channel back has its ⚠ gone within a minute,
     * on every screen; one no screen shows is not asked (C239 b). On an
     * account of one place, every 5 minutes (C362 c).
     *
     * C484 C (Hugo, 10 Dec 2026 at 15:12, after C483 B: « La vérification se
     * fait même en arrière-plan, tout comme au premier plan. Mais lorsque je
     * clique sur un film, sur une chaîne ou quoi, il arrête. », then, the
     * wait it would bring back in front read: « Ah, donc, même si devant moi,
     * l'attente reviendrait. Bah, alors, il vérifie qu'on est à replan
     * alors. » — « qu'en arrière-plan »): without a place beside the
     * player's — one place, or one
     * free — the recheck takes the last free place only while Aurora is
     * hidden, so a ⚠ still goes once its channel is back. Aurora back in
     * front cuts it at once (the channel keeps its place in the line), and
     * so does a click on a channel or a film (`holdOff`); nothing more is
     * asked until she is hidden again.
     */
    private async recheck(state: AccountState): Promise<void> {
        const playlistId = state.account.id;
        const shownNow = () => liveShownChannels(this.screensOf(playlistId));
        // C255 b: with the muted ones, those refused once (their 2nd ask).
        const toAsk = () =>
            new Set([
                ...this.mutedOf(playlistId),
                ...this.injector.get(LiveRefusalStreaks).due(playlistId),
            ]);
        // C363 b: one channel a round on an account of one place.
        const order = liveRecheckRound(state, toAsk(), shownNow());
        // None on a screen now: read again in a minute (a click may mark one
        // meanwhile, a screen may show one). Only the lists are read.
        if (order.length === 0) {
            this.scheduleRecheck(state);
            return;
        }
        state.recheckRunning = true;
        try {
            if (!this.idle(state)) return;
            if (!this.lastPlace.enter(state, await this.readAccount(state)))
                return;
            for (const channelId of order) {
                if (!this.idle(state)) break;
                // A channel whose picture came meanwhile left the list.
                if (!toAsk().has(channelId)) continue;
                // 3R-SONDE-SURVIT-DIRECT: one no screen shows since the round
                // began (its screen went) is left, keeping its place.
                if (!shownNow().has(channelId)) continue;
                const before = state.recheckedAt.get(channelId);
                state.recheckedAt.set(channelId, Date.now());
                const ask = new AbortController();
                state.recheckAsk = ask;
                state.recheckAsking = channelId;
                await this.ask(state, channelId, ask.signal).catch(
                    () => undefined
                );
                state.recheckAsking = null;
                if (ask.signal.aborted) {
                    // Cut (a playback, a new search: C239 r), it was not
                    // asked: it keeps its place in the line.
                    if (before === undefined)
                        state.recheckedAt.delete(channelId);
                    else state.recheckedAt.set(channelId, before);
                    break;
                }
            }
        } finally {
            this.lastPlace.leave(state);
            state.recheckAsk = null;
            state.recheckAsking = null;
            state.recheckRunning = false;
            this.scheduleRecheck(state);
        }
    }
}
