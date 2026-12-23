import { signal } from '@angular/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type {
    AskPlaceAfterCut,
    CutStream,
    NotePlaybackCut,
    PlaceAfterCut,
} from '@iptvnator/services';
import type { PlaybackCut } from '@iptvnator/shared/interfaces';
import type { DiagnosticCutFacts } from '../playback-diagnostic-panel/playback-diagnostic-report.util';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import { readsOverNetwork } from '../playback-diagnostic-panel/playback-offline.util';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { filmInSight } from './film-in-sight';
import type { PlayingStreamsService } from './playing-streams.service';

/** How long each try waits before it asks for the place and starts again. */
export const CUT_RESTART_DELAYS_MS: readonly number[] = [1_000, 2_000, 3_000];

/**
 * 3R-RECONNEXION-SANS-FIN-F1: how long the film opened again may stay without
 * a picture before its failure is shown. A provider that takes the connection
 * and sends nothing raises no error, and the player counts a stuck film only
 * once it played (`mayStall`): « Reconnexion… » stayed for ever, without
 * « Réessayer ». His provider plays again in 0.15 to 0.52 s
 * (`STALL_NOTICE_SECONDS`).
 */
export const CUT_RESTART_OPENING_MS = 20_000;

/** A film that played this long since its last start has its tries back. */
export const CUT_RESTART_SETTLED_MS = 30_000;

/**
 * « Compte plein » is on screen: the place is asked again this often, this
 * many times — six minutes in all, as for a channel (idea 46). Zapping cannot
 * fool it: the provider counts a stream somebody stopped 305 to 307 s more
 * (`RELEASED_STREAM_GRACE_MS`), so a free place means nobody watched for five
 * minutes.
 *
 * 3R-COMPTE-PLEIN-DIT-DE-NOUS-MEMES-F1: one minute was never enough. A film
 * its server closed, nobody else on the account, was still counted 302 s
 * later (measured on 23 Dec 2026 at 04:20): the place the film waits for may
 * be its own.
 */
export const PLACE_ASKED_AGAIN_MS = 30_000;
export const PLACE_ASKED_AGAIN_TIMES = 12;

/**
 * {@link WebPlayerCutRestart.mayGoOn}: an account that does not answer is
 * asked again this often, for this long, the film playing on what it holds.
 * Chromium alone would ask for the film itself, thirty times in 31 s.
 */
export const REDEMAND_ASKED_AGAIN_MS = 1_000;
export const REDEMAND_PATIENCE_MS = 30_000;

/**
 * His own network went while he had paused: the provider counts our place up
 * to 307 s more (`RELEASED_STREAM_GRACE_MS`). Later, a place it counts is
 * somebody else's.
 */
export const OWN_PLACE_COUNTED_MS = 6 * 60_000;

/** `waiting`: before a try; `starting`: the film opens again, no picture yet. */
export type CutRestartPhase = 'waiting' | 'starting';

/** Where the film was. */
type CutMoment =
    | Pick<
          NonNullable<PlaybackDiagnostic['moment']>,
          'positionSeconds' | 'durationSeconds'
      >
    | undefined;

export interface WebPlayerCutRestartDeps {
    readonly isLive: () => boolean;
    readonly offline: () => boolean;
    /** What is asked about: the stream as its engine reads it. */
    readonly stream: () => CutStream;
    /** The address this view noted in `PlayingStreamsService`. */
    readonly notedUrl: () => string;
    readonly ask: AskPlaceAfterCut;
    /** Told of each cut once it is over, for the PC to keep. */
    readonly note: NotePlaybackCut;
    readonly places: Pick<
        PlayingStreamsService,
        'placeLost' | 'placeBack' | 'placeRested'
    >;
    /** Starts the film again at its second; false when it could not. */
    readonly restart: () => boolean;
    /** The player says the cut, and drops the film unless he paused it. */
    readonly letGo: () => void;
    /** Shows the failure, as if it had just come. */
    readonly giveUp: (issue: PlaybackDiagnostic) => void;
}

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B, Hugo, 22 Dec 2026 at 21:35: « B. »):
 * a film or an episode whose connection is cut while it plays starts again by
 * itself, at the same second, three tries — the old Aurora did
 * (`PlayerHost.tsx:2154-2171`), and this app only after a lost network
 * (`whenOnline`, idea 37).
 *
 * Better than the old one, which tried blindly: his provider keeps the most
 * recent connection, and his parents share the account (#2628: « il y avait
 * une deuxième personne sur le compte, donc un de mes parents, mais j'ai pas
 * eu la notif »). Measured on 22 Dec 2026 at 21:52: a second film on the
 * account cuts the first one 7 s later, one place counted all along. So the
 * account is asked before each try, and a place somebody holds ends there:
 * « Compte plein », nothing started, « Réessayer » left to him.
 *
 * Direct has its own restarts, and is never taken here. Nor is a server's
 * answer (404, 403…), a decode failure, or a film that never showed a picture.
 *
 * 3R-FILM-COUPE-EN-PAUSE-SANS-PANNEAU-F1 (the phone's list, 3.35: « une heure
 * de pause, puis Lecture : ça repart à la même seconde, jamais une erreur »):
 * a film cut while he had it paused says nothing and asks nothing. His
 * « Lecture » asks for the place, then starts it again ({@link resumed}).
 *
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1: each cut is noted once, with its end, and
 * the panel's copied diagnostic says what the account answered (`facts`).
 *
 * 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1: on the PC, Chromium's own request for
 * the rest of the film asks here first ({@link mayGoOn}).
 *
 * IDEE-160: a film put to sleep in a long pause gave its place back
 * ({@link fellAsleep}). His « Lecture » plays it at once on what it holds; the
 * account is asked meanwhile, and its own request waits for that answer.
 */
export class WebPlayerCutRestart {
    private readonly phaseState = signal<CutRestartPhase | null>(null);
    private readonly fullState = signal(false);
    private readonly factsState = signal<DiagnosticCutFacts | null>(null);
    readonly phase = this.phaseState.asReadonly();
    /** The place is somebody else's: the panel says « Compte plein ». */
    readonly accountFull = this.fullState.asReadonly();
    /** What was asked and tried for the failure shown; null: it is not a cut. */
    readonly facts = this.factsState.asReadonly();

    private tries = 0;
    /** This title showed pictures, before or after a restart. */
    private played = false;
    /** When it played again after its last start. */
    private playingSince: number | null = null;
    /** Nothing can be asked: three tries for the whole title, never more. */
    private blind = false;
    /** The provider let this film go, and it was not started since. */
    private lost = false;
    /** Shown as failed while its connection stayed open, no picture since. */
    private silent = false;
    /** This start is his, or was allowed: its first request leaves unasked. */
    private allowed = false;
    /** The player's own request was dropped: the account is somebody else's. */
    private taken = false;
    /** Cut during his pause, and when: it waits for his « Lecture ». */
    private held: { issue: PlaybackDiagnostic; at: number } | null = null;
    /** The failure the try to come answers, for {@link appPaused}. */
    private awaited: PlaybackDiagnostic | null = null;
    /** Asleep in a long pause: when its connection closed. */
    private asleep: number | null = null;
    /** Its place asked at his « Lecture »: one question, however many wait. */
    private waking: Promise<boolean> | null = null;
    /** When it woke: its next request leaves, the place was just asked. */
    private wokenAt = -Infinity;
    /** What waits for the place, the film untouched ({@link wanted}). */
    private go: (() => void) | null = null;
    /** The last picture heard, for a cut that raised no failure. */
    private last: CutMoment;
    /** One per wait: an answer that comes after it was dropped does nothing. */
    private ticket = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;

    /** The cut not over yet: when, and at which second. */
    private open: Pick<
        PlaybackCut,
        'at' | 'positionSeconds' | 'durationSeconds'
    > | null = null;
    /** Pictures since the last cut: a failure without them is the same cut. */
    private playedSinceCut = false;
    /** The last answer for this cut, and its tries (`tries`: the budget). */
    private place: PlaceAfterCut | null = null;
    private attempts = 0;

    /** `hushed`: `WebPlayerCutReturns.hushed`. */
    constructor(
        private readonly deps: WebPlayerCutRestartDeps,
        private readonly hushed: () => boolean
    ) {}

    /** True when this failure is a cut the film is brought back from. */
    take(issue: PlaybackDiagnostic): boolean {
        // The dead player may say more than one failure for the same cut.
        if (this.phaseState() === 'waiting') return true;
        if (this.fullState()) return false;
        this.phaseState.set(null);
        if (!this.wasCut(issue)) {
            // Started again, and refused another way (403, 404…).
            if (this.open) this.finish('failed');
            else this.factsState.set(null);
            return false;
        }
        this.openCut(issue.moment);
        const offline = this.deps.offline();
        if (!offline) {
            this.lose();
            // The silent connection closed at last: its panel is up already.
            if (this.silent) return true;
        }
        if (issue.moment?.paused || this.hushed()) {
            this.hold(issue);
            return true;
        }
        if (offline) {
            this.finish('offline');
            return false;
        }
        if (this.taken) {
            // Asked a moment ago ({@link mayGoOn}): said at once.
            this.taken = false;
            this.place = 'full';
            this.fullState.set(true);
            this.finish('full');
            this.watchPlace(issue, PLACE_ASKED_AGAIN_TIMES);
            return false;
        }
        if (
            !this.blind &&
            this.playingSince !== null &&
            Date.now() - this.playingSince >= CUT_RESTART_SETTLED_MS
        )
            this.tries = 0;
        this.playingSince = null;
        if (this.wait(issue)) return true;
        this.finish('failed');
        return false;
    }

    /**
     * The film's connection was cut, and the player itself asks for the rest:
     * whether that request may leave. No failure was raised yet, and none is
     * when a place is left: the film plays on what it holds, the cut is not
     * seen. A place somebody holds drops the request and the film: the
     * failure it says is « Compte plein » ({@link take}). Left to Chromium,
     * that failure may come thirty requests later, 31 s.
     *
     * 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1: `cut` is false for a film the
     * player itself closed long ago, asleep in a pause: the same question, but
     * nothing to note when it goes on.
     */
    async mayGoOn(cut: boolean): Promise<boolean> {
        // The try to come asks by itself, and so does his « Lecture ».
        if (this.phaseState() === 'waiting' || this.fullState() || this.held)
            return false;
        if (this.asleep !== null) {
            const awake = await this.wake();
            this.wokenAt = -Infinity;
            return awake;
        }
        const { wokenAt } = this;
        this.wokenAt = -Infinity;
        if (this.allowed) {
            this.allowed = false;
            return true;
        }
        // Asked again, the account would count the download it stopped.
        if (!cut && Date.now() - wokenAt < OWN_PLACE_COUNTED_MS) return true;
        if (!this.played || this.deps.isLive()) return true;
        this.lose();
        const place = await this.askPatiently();
        if (place === null) return false;
        this.giveBack();
        if (cut) this.noteMended(place);
        return true;
    }

    /**
     * IDEE-160: a long pause closed its connection at `closedAt`, for a
     * download that waits. Its place is nobody's now, or somebody else's.
     */
    fellAsleep(closedAt: number): boolean {
        if (
            this.lost ||
            this.held ||
            !this.played ||
            this.deps.isLive() ||
            this.fullState() ||
            this.phaseState() !== null
        )
            return false;
        this.asleep = closedAt;
        this.lost = true;
        this.deps.places.placeRested(this.deps.notedUrl(), closedAt);
        return true;
    }

    private wake(): Promise<boolean> {
        this.waking ??= this.askPatiently()
            .then((place) => {
                if (place === null) return false;
                this.wokenAt = Date.now();
                this.giveBack();
                return true;
            })
            .finally(() => (this.waking = null));
        return this.waking;
    }

    /**
     * The account's answer when a place is left; null when none is — the film
     * is let go of, and says so —, when no answer came in time, or when he
     * left meanwhile.
     */
    private async askPatiently(): Promise<'free' | 'unknown' | null> {
        const { ticket } = this;
        const until = Date.now() + REDEMAND_PATIENCE_MS;
        for (;;) {
            const place = await this.askPlace();
            // Left, started again, or stuck long enough to be a failure.
            if (ticket !== this.ticket) return null;
            if (place === 'free' || place === 'unknown') return place;
            this.taken = place === 'full';
            if (this.taken) this.deps.letGo();
            if (place === 'full' || Date.now() >= until) return null;
            await new Promise((next) =>
                setTimeout(next, REDEMAND_ASKED_AGAIN_MS)
            );
            if (ticket !== this.ticket) return null;
        }
    }

    /** A time report of the film shown. */
    heard({ playing, currentTime, duration }: PlayerTimeUpdate): void {
        // Until it starts again, a dead engine may still play what it had
        // buffered.
        if (!playing || this.lost) return;
        this.last = { positionSeconds: currentTime, durationSeconds: duration };
        this.allowed = false;
        this.played = true;
        this.playedSinceCut = true;
        this.silent = false;
        this.playingSince ??= Date.now();
        if (this.phaseState() !== 'starting') return;
        this.phaseState.set(null);
        this.finish('restarted');
    }

    /** The player took its failure back: a stuck film that moves again. */
    recovered(): void {
        // Asleep, it says « playing » before its place is asked.
        if (!this.lost || this.asleep !== null) return;
        this.finish('restarted');
        this.cancel();
        this.giveBack();
    }

    /**
     * « Lecture ». A film cut during his pause: the place is asked at once,
     * then the film starts at the same second. Asleep, it plays already.
     */
    resumed(): void {
        if (this.asleep !== null) void this.wake();
        const { held } = this;
        if (!held) return;
        this.held = null;
        if (Date.now() - held.at >= OWN_PLACE_COUNTED_MS) this.lose();
        if (!this.blind) this.tries = 0;
        this.playingSince = null;
        if (!this.wait(held.issue, 0)) this.stopTrying(held.issue, 'failed');
    }

    /**
     * 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1, on the phone: he wants a film
     * on (« Lecture », a jump) whose connection the player itself closed long
     * ago, in his pause. Its request would cut whoever took the place since:
     * the account is asked first. True: held; `go` runs once a place is left.
     */
    wanted(issue: PlaybackDiagnostic, go: () => void): boolean {
        if (this.phaseState() === 'waiting' || this.fullState()) return true;
        if (!this.played || this.deps.isLive()) return false;
        this.lose();
        if (!this.blind) this.tries = 0;
        this.attempts = 0;
        this.go = go;
        this.awaited = issue;
        this.phaseState.set('waiting');
        this.later(0, (ticket) => this.tryAgain(issue, ticket));
        return true;
    }

    /**
     * Aurora paused what plays (the PC locked or asleep, its window hidden):
     * no film starts after it. The one about to is now a film cut during his
     * pause: it waits for his « Lecture ».
     */
    appPaused(): void {
        if (this.fullState()) return this.dropWait();
        const phase = this.phaseState();
        if (phase === null) return;
        this.dropWait();
        this.go = null;
        this.phaseState.set(null);
        if (phase === 'waiting' && this.awaited) this.hold(this.awaited);
        // Its connection is open again: paused, it has nothing to ask.
        else this.finish('paused');
    }

    /** « Réessayer », or the network back: his start, not this one's. */
    startedByHand(): void {
        this.cancel();
        this.allowed = true;
        if (!this.blind) this.tries = 0;
        this.attempts = 0;
        this.place = null;
        this.giveBack();
    }

    /** The view applies a stream; `newTitle`: not the one it had. */
    applied(newTitle: boolean): void {
        if (newTitle) {
            this.tries = 0;
            this.played = false;
            this.playingSince = null;
            this.blind = false;
            // The same film chosen again keeps its address: its place too.
            this.giveBack();
            this.wokenAt = -Infinity;
            this.allowed = false;
        }
        // Its own restart is already `starting`: only that one goes on.
        if (newTitle || this.phaseState() !== 'starting') this.cancel();
    }

    cancel(): void {
        this.dropWait();
        this.silent = false;
        this.taken = false;
        this.held = null;
        this.go = null;
        this.phaseState.set(null);
        this.fullState.set(false);
        this.finish('left');
    }

    private dropWait(): void {
        this.ticket += 1;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    /** Cut during his pause: nothing said, his « Lecture » starts it. */
    private hold(issue: PlaybackDiagnostic): void {
        this.held = { issue, at: Date.now() };
        this.taken = false;
        this.finish('paused');
    }

    private wasCut(issue: PlaybackDiagnostic): boolean {
        return (
            this.played &&
            !this.deps.isLive() &&
            issue.code === PlaybackDiagnosticCode.NetworkError &&
            getDiagnosticHttpStatus(issue) === undefined &&
            readsOverNetwork(issue.sourceUrl)
        );
    }

    private wait(
        issue: PlaybackDiagnostic,
        delay = CUT_RESTART_DELAYS_MS[this.tries]
    ): boolean {
        if (this.tries >= CUT_RESTART_DELAYS_MS.length) return false;
        this.tries += 1;
        this.attempts += 1;
        this.awaited = issue;
        this.phaseState.set('waiting');
        this.later(delay, (ticket) => this.tryAgain(issue, ticket));
        return true;
    }

    private async tryAgain(
        issue: PlaybackDiagnostic,
        ticket: number
    ): Promise<void> {
        // The network went meanwhile: its return starts the film again.
        if (this.deps.offline()) return this.stopTrying(issue, 'offline');
        const place = await this.askPlace();
        if (ticket !== this.ticket) return;
        this.place = place;
        if (place === 'free' || place === 'unknown') {
            this.blind = place === 'unknown';
            const { go } = this;
            if (!go) return this.start(issue);
            this.go = null;
            this.phaseState.set(null);
            this.giveBack();
            return go();
        }
        if (place === 'full') {
            this.fullState.set(true);
            this.stopTrying(issue, 'full');
            return this.watchPlace(issue, PLACE_ASKED_AGAIN_TIMES);
        }
        // Nobody knows who is there: never started on a doubt.
        if (!this.wait(issue)) this.stopTrying(issue, 'failed');
    }

    /**
     * « Compte plein » is up: the place asked again. Not while nothing shows
     * the film ({@link filmInSight}): none starts by itself in his pocket.
     */
    private watchPlace(issue: PlaybackDiagnostic, left: number): void {
        if (left <= 0) return;
        this.later(PLACE_ASKED_AGAIN_MS, async (ticket) => {
            const place =
                this.deps.offline() || !filmInSight()
                    ? 'unreachable'
                    : await this.askPlace();
            if (ticket !== this.ticket) return;
            if (place !== 'free') return this.watchPlace(issue, left - 1);
            this.place = place;
            this.start(issue);
        });
    }

    private start(issue: PlaybackDiagnostic): void {
        this.fullState.set(false);
        this.phaseState.set('starting');
        this.allowed = true;
        this.giveBack();
        if (!this.deps.restart()) {
            this.phaseState.set(null);
            this.finish('left');
            return;
        }
        // Not started once more: a slow provider may still answer, and its
        // first picture takes the panel away.
        this.later(CUT_RESTART_OPENING_MS, async () => {
            if (this.phaseState() !== 'starting') return;
            this.silent = true;
            this.stopTrying(issue, this.deps.offline() ? 'offline' : 'failed');
        });
    }

    private stopTrying(
        issue: PlaybackDiagnostic,
        end: PlaybackCut['end']
    ): void {
        this.go = null;
        this.phaseState.set(null);
        // Before the panel, which says it.
        this.finish(end);
        this.deps.giveUp(issue);
    }

    /** The provider let the film go: its place is not ours any more. */
    private lose(): void {
        this.lost = true;
        this.deps.places.placeLost(this.deps.notedUrl());
    }

    /** The player's own request leaves; the cut it mends is noted, unseen. */
    private noteMended(place: PlaceAfterCut): void {
        // While it opens again, that is still the cut before.
        if (this.phaseState() !== null || !this.playedSinceCut) return;
        this.openCut(this.last);
        this.place = place;
        this.finish('restarted');
    }

    /** The film is his again: its place too. */
    private giveBack(): void {
        if (!this.lost) return;
        this.lost = false;
        this.asleep = null;
        this.deps.places.placeBack(this.deps.notedUrl());
    }

    private openCut(moment: CutMoment): void {
        if (!this.playedSinceCut) return;
        this.playedSinceCut = false;
        this.place = null;
        this.attempts = 0;
        this.open = {
            at: Date.now(),
            positionSeconds: wholeSeconds(moment?.positionSeconds),
            durationSeconds: wholeSeconds(moment?.durationSeconds),
        };
    }

    /** Notes the cut, once; what the panel says of it, while it is up. */
    private finish(end: PlaybackCut['end']): void {
        const { open, place, attempts } = this;
        this.factsState.set(
            end === 'restarted' || end === 'left' ? null : { place, attempts }
        );
        if (!open) return;
        this.open = null;
        this.deps.note({ ...open, place, attempts, end });
    }

    private askPlace(): Promise<PlaceAfterCut> {
        return this.deps
            .ask(this.deps.stream())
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

function wholeSeconds(value: number | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.floor(value)
        : null;
}
