import { signal } from '@angular/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type {
    AskPlaceAfterCut,
    CutStream,
    PlaceAfterCut,
} from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import { readsOverNetwork } from '../playback-diagnostic-panel/playback-offline.util';
import type { PlayingStreamsService } from './playing-streams.service';

/** How often a channel still down is asked for, once its engine gave up. */
export const LIVE_RETURN_EVERY_MS = 30_000;

/** The channel opened again may stay this long without a picture. */
export const LIVE_RETURN_OPENING_MS = 20_000;

/**
 * « Compte plein » is on screen: the place is asked again this many times, six
 * minutes in all. The provider counts a stream that stopped 305 to 307 s more
 * (`RELEASED_STREAM_GRACE_MS`): after its own failure, the place it counts may
 * be the channel's own.
 */
export const LIVE_RETURN_FULL_TIMES = 12;

/** The engine still tries: the screen says so once the picture is gone. */
export const LIVE_RETURN_NOTICE_MS = 5_000;

/**
 * The provider still counts the place of a channel it cut (measured on 23 Dec
 * 2026): asked at the first cut, « Compte plein » would speak of ourselves.
 * Somebody who takes the place cuts the channel again 7 to 8 s after it came
 * back (measured on 22 Dec 2026 at 21:52): cut again this soon, it asks.
 */
export const LIVE_CUT_AGAIN_MS = 15_000;

/**
 * Cut again, and the phone's network found gone this soon after: the network
 * cut it — a tunnel, in and out —, nobody took its place.
 */
export const LIVE_CUT_BY_NETWORK_MS = 5_000;

/** Chromium does not always say « online »: the phone's network read again. */
export const LIVE_NETWORK_LOOK_MS = 2_000;

/** `waiting`: before a try; `starting`: the channel opens, no picture yet. */
export type LiveReturnPhase = 'waiting' | 'starting';

export interface WebPlayerLiveReturnDeps {
    readonly isLive: () => boolean;
    readonly offline: () => boolean;
    readonly stream: () => CutStream;
    /** The address this view noted in `PlayingStreamsService`. */
    readonly notedUrl: () => string;
    readonly ask: AskPlaceAfterCut;
    readonly places: Pick<
        PlayingStreamsService,
        'letGo' | 'placeLost' | 'placeBack'
    >;
    /** Starts the channel again; false when it could not. */
    readonly restart: () => boolean;
    /** Shows the failure, as if it had just come. */
    readonly giveUp: (issue: PlaybackDiagnostic) => void;
}

/**
 * IDEE-46 (Hugo, 22 Dec 2026 at 17:40): a channel cut for longer than its
 * engine tries (thirty times, about 3 min 20) comes back by itself, however
 * long the provider stays down, until he says stop.
 *
 * One try every thirty seconds: one every eight, for ever, would tire the
 * provider and could block his account. The account is asked before each one,
 * never the channel: a second stream cuts the first (measured on 22 Dec 2026
 * at 21:52), so a place somebody holds starts nothing.
 *
 * Never after a refusal (4xx), a decode failure, a channel that never showed a
 * picture, or one he had paused.
 */
export class WebPlayerLiveReturn {
    private readonly phaseState = signal<LiveReturnPhase | null>(null);
    private readonly fullState = signal(false);
    private readonly noticeState = signal(false);
    private readonly offlineState = signal(false);
    readonly phase = this.phaseState.asReadonly();
    /** The place is somebody else's: the panel says « Compte plein ». */
    readonly accountFull = this.fullState.asReadonly();
    /** No picture while its engine tries: « La chaîne est coupée… ». */
    readonly noticed = this.noticeState.asReadonly();
    /** Its engine waits for the phone's network: no try goes meanwhile. */
    readonly awaitsNetwork = this.offlineState.asReadonly();

    /** This channel showed pictures, before or after a restart. */
    private played = false;
    private lost = false;
    private lostAt = 0;
    /** Lost by our own stop ({@link letGo}): the account still counts it. */
    private ownStop: 'asked' | 'silent' | null = null;
    /** The engine asked, and somebody holds the place: its failure follows. */
    private engineFull = false;
    /** The first picture since the engine opened it again; null before it. */
    private backAt: number | null | undefined;
    private issue: PlaybackDiagnostic | null = null;
    /** One per wait: an answer that comes after it was dropped does nothing. */
    private ticket = 0;
    /** One per question of the engine, ended by the next or by our own stop. */
    private question = 0;
    private endNetworkWait: (() => void) | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private noticeTimer: ReturnType<typeof setTimeout> | null = null;

    /** `hushed`: `WebPlayerCutReturns.hushed`. */
    constructor(
        private readonly deps: WebPlayerLiveReturnDeps,
        private readonly hushed: () => boolean
    ) {}

    /** The engine lost the channel and starts it again by itself. */
    engineTries(): void {
        if (!this.deps.isLive()) return;
        // Before Direct may play it from another address of the account: a
        // start asks for a place this player lost, never for one it holds.
        if (this.cutAgain()) this.lose();
        this.noticeSoon();
    }

    /**
     * APK-MOBILE.md, 3.19: the phone app, hidden, closed the channel. Back in
     * sight, its player asks ({@link engineAsks}) before it opens it again:
     * the provider still counts this stop for some five minutes, as it does
     * those of a channel he closes himself.
     *
     * So does a channel closed because it sent nothing any more
     * (`silent`): a stream whose place goes to somebody else is closed by the
     * provider, never left open and silent. That one is down, and its engine
     * goes on trying: the screen says so from one try to the next.
     */
    letGo(silent = false): void {
        if (!this.deps.isLive()) return;
        // Paused while its engine tried: nothing tries any more.
        if (!silent) {
            this.dropNotice();
            this.dropQuestion();
        }
        this.stopIsOurs(silent);
    }

    /**
     * 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: the engine asks before each of
     * its own tries. Free, its place is the channel's again.
     */
    async engineAsks(): Promise<PlaceAfterCut> {
        // A cut film: `WebPlayerCutRestart` takes the failure that follows.
        if (!this.deps.isLive()) return this.askAccount();
        this.dropQuestion();
        const { question } = this;
        if (phoneApp() && this.deps.offline()) await this.networkBack();
        if (question !== this.question) return 'unreachable';
        if (!this.lost && !this.cutAgain()) return this.engineGoes('unknown');
        this.lose();
        // Back in sight, with nothing on screen while the account is asked.
        if (this.ownStop) this.noticeSoon();
        // « Compte plein » is up: its own watch would open the channel too.
        const full = this.fullState();
        if (full) this.dropWait();
        const { ticket } = this;
        const place = await this.askAccount();
        // Another channel since, his own start, or the phone app hidden and the
        // channel closed: no longer its place.
        if (ticket !== this.ticket || question !== this.question) return place;
        if (full && place === 'unreachable') {
            this.watchPlace(LIVE_RETURN_FULL_TIMES);
            return place;
        }
        if (full) this.cancel();
        this.engineFull = place === 'full';
        return place === 'free' || place === 'unknown'
            ? this.engineGoes(place)
            : place;
    }

    /** True when this failure is an outage the channel is awaited after. */
    take(issue: PlaybackDiagnostic): boolean {
        if (this.phaseState() === 'waiting') return true;
        if (this.fullState()) return false;
        if (this.engineFull) {
            // The account just said so: no need to ask it once more.
            this.engineFull = false;
            this.issue = issue;
            this.dropNotice();
            this.phaseState.set(null);
            this.fullState.set(true);
            if (!this.hushed()) this.watchPlace(LIVE_RETURN_FULL_TIMES);
            return false;
        }
        if (!this.isOutage(issue)) {
            this.cancel();
            return false;
        }
        this.lose();
        // Opened again as Aurora paused it, and failed since: his to start.
        if (this.hushed()) {
            this.cancel();
            return false;
        }
        this.issue = issue;
        this.wait();
        return true;
    }

    /** A time report of the channel shown. */
    heard(playing: boolean | undefined): void {
        // Waiting, a dead engine may still play what it had buffered.
        if (!playing || this.lost) return;
        this.played = true;
        if (this.backAt === null) this.backAt = Date.now();
        this.dropNotice();
        if (this.phaseState() !== null) this.cancel();
    }

    /** The player took its failure back: a stuck channel that moves again. */
    recovered(): void {
        if (this.phaseState() !== 'waiting') return;
        this.giveBack();
        this.cancel();
    }

    /**
     * 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8: hidden in the notification area, the
     * PC locked or asleep, Aurora paused what plays. A channel still awaited
     * would speak by itself hours later, on the account's only place.
     */
    appPaused(): void {
        const phase = this.phaseState();
        if (phase === 'waiting') this.stop();
        else if (phase === 'starting') this.cancel();
        else if (this.fullState()) this.dropWait();
    }

    /** The network is back: no need to wait for the next try. */
    online(): boolean {
        if (this.endNetworkWait) {
            this.endNetworkWait();
            return true;
        }
        if (this.phaseState() !== 'waiting') return false;
        this.later(0, (ticket) => this.tryAgain(ticket));
        return true;
    }

    /** « Arrêter »: the failure it had, and « Réessayer » with it. */
    stop(): void {
        const issue = this.issue;
        this.cancel();
        if (issue) this.deps.giveUp(issue);
    }

    /** « Réessayer »: his start, not this one's. */
    startedByHand(): void {
        this.cancel();
        this.giveBack();
    }

    /** The view applies a stream; `newTitle`: not the one it had. */
    applied(newTitle: boolean): void {
        if (newTitle) {
            this.played = false;
            this.backAt = undefined;
        }
        // Its own restart is already `starting`: only that one goes on.
        if (!newTitle && this.phaseState() === 'starting') return;
        this.cancel();
        // The same channel chosen again: the address noted has not changed,
        // so its place would stay lost, and the next channel ask for it.
        this.giveBack();
    }

    cancel(): void {
        this.dropWait();
        this.dropQuestion();
        this.issue = null;
        this.engineFull = false;
        this.phaseState.set(null);
        this.fullState.set(false);
        this.dropNotice();
    }

    private dropWait(): void {
        this.ticket += 1;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    private dropQuestion(): void {
        this.question += 1;
        this.endNetworkWait?.();
    }

    /**
     * APK-MOBILE.md, 4.24, a tunnel: Android says the phone has no network. No
     * try could pass: thirty were gone in 3 min 20, and the question asked at
     * the way out counted the channel's own place, « Compte plein ». Nothing
     * goes meanwhile, and the place is given back: whoever took it since is
     * seen. Windows only guesses it is offline: the PC goes on trying.
     */
    private networkBack(): Promise<void> {
        if (!this.ownStop && Date.now() - this.lostAt < LIVE_CUT_BY_NETWORK_MS)
            this.giveBack();
        this.stopIsOurs();
        this.noticeSoon();
        this.offlineState.set(true);
        return new Promise((resolve) => {
            const look = setInterval(() => {
                if (!this.deps.offline()) this.endNetworkWait?.();
            }, LIVE_NETWORK_LOOK_MS);
            this.endNetworkWait = () => {
                clearInterval(look);
                this.endNetworkWait = null;
                this.offlineState.set(false);
                resolve();
            };
        });
    }

    private noticeSoon(): void {
        if (!this.played) return;
        if (this.noticeTimer !== null || this.noticeState()) return;
        this.noticeTimer = setTimeout(() => {
            this.noticeTimer = null;
            this.noticeState.set(true);
        }, LIVE_RETURN_NOTICE_MS);
    }

    private dropNotice(): void {
        if (this.noticeTimer !== null) clearTimeout(this.noticeTimer);
        this.noticeTimer = null;
        this.noticeState.set(false);
    }

    private isOutage(issue: PlaybackDiagnostic): boolean {
        const status = getDiagnosticHttpStatus(issue);
        return (
            this.played &&
            this.deps.isLive() &&
            issue.code === PlaybackDiagnosticCode.NetworkError &&
            (status === undefined || status < 400 || status > 499) &&
            !issue.moment?.paused &&
            readsOverNetwork(issue.sourceUrl)
        );
    }

    private wait(): void {
        this.dropNotice();
        this.phaseState.set('waiting');
        this.later(LIVE_RETURN_EVERY_MS, (ticket) => this.tryAgain(ticket));
    }

    private async tryAgain(ticket: number): Promise<void> {
        const place = await this.askPlace();
        if (ticket !== this.ticket) return;
        if (place === 'free' || place === 'unknown') return this.start();
        // Its account does not answer either: the provider is still down.
        if (place === 'unreachable') return this.wait();
        const { issue } = this;
        this.phaseState.set(null);
        this.fullState.set(true);
        if (issue) this.deps.giveUp(issue);
        this.watchPlace(LIVE_RETURN_FULL_TIMES);
    }

    /** « Compte plein » is up: the place asked again, for six minutes. */
    private watchPlace(left: number): void {
        if (left <= 0) return;
        this.later(LIVE_RETURN_EVERY_MS, async (ticket) => {
            const place = await this.askPlace();
            if (ticket !== this.ticket) return;
            // Answered once the phone app is hidden: asked again in sight.
            if (place === 'free' && !this.hushed()) return this.start();
            this.watchPlace(left - 1);
        });
    }

    private start(): void {
        this.fullState.set(false);
        this.phaseState.set('starting');
        this.giveBack();
        if (!this.deps.restart()) return this.cancel();
        // Taken, and nothing sent: awaited again, its connection still open —
        // a slow provider may answer, and its first picture ends the wait.
        this.later(LIVE_RETURN_OPENING_MS, async () => this.wait());
    }

    /** The engine got its channel back, and lost it at once. */
    private cutAgain(): boolean {
        return (
            typeof this.backAt === 'number' &&
            Date.now() - this.backAt < LIVE_CUT_AGAIN_MS
        );
    }

    private engineGoes(place: PlaceAfterCut): PlaceAfterCut {
        this.backAt = null;
        // It opens now, as a channel he chooses: nothing is down.
        if (this.ownStop === 'asked') this.dropNotice();
        this.giveBack();
        return place;
    }

    private lose(): void {
        if (this.lost) return;
        this.lost = true;
        this.lostAt = Date.now();
        this.deps.places.placeLost(this.deps.notedUrl());
    }

    /** Closed by us, or by our own network: the account still counts it. */
    private stopIsOurs(silent = false): void {
        if (this.lost) return;
        this.lost = true;
        this.ownStop = silent ? 'silent' : 'asked';
        this.deps.places.letGo(this.deps.notedUrl(), Date.now(), silent);
    }

    /** The channel is his again: its place too. */
    private giveBack(): void {
        if (!this.lost) return;
        this.lost = false;
        this.ownStop = null;
        this.deps.places.placeBack(this.deps.notedUrl());
    }

    private async askPlace(): Promise<PlaceAfterCut> {
        // Opened again and silent: the place the account counts is its own.
        if (!this.lost && !this.deps.offline()) return 'free';
        return this.askAccount();
    }

    /** Without a network nothing is asked: its return tries at once. */
    private async askAccount(): Promise<PlaceAfterCut> {
        if (this.deps.offline()) return 'unreachable';
        const { streamUrl, userAgent } = this.deps.stream();
        return this.deps
            .ask({ streamUrl, userAgent, letGo: this.ownStop !== null })
            .catch((): PlaceAfterCut => 'unreachable');
    }

    private later(
        delayMs: number,
        run: (ticket: number) => Promise<void>
    ): void {
        const ticket = ++this.ticket;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.timer = null;
            void run(ticket);
        }, delayMs);
    }
}
