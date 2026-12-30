import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import {
    DownloadsService,
    StreamProbeService,
    TvCastService,
} from '@iptvnator/services';
import {
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_STOPPED_MS,
    type AuroraElsewhereStop,
} from '@iptvnator/shared/interfaces';
import type { AuroraPlayingFilm } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import { DownloadsJustEndedService } from './downloads-just-ended.service';
import { LastSilence } from './last-silence';
import { SeenThisEveningService } from './seen-this-evening.service';
import { PlaceLosses } from './place-losses';
import { refusedAtFirstRequest } from './refused-at-first-request';
import {
    pageLoadedAgain,
    readStoppedStreams,
    writeStoppedStreams,
    type StoppedStream,
} from './stopped-streams-storage';
import { tellPcStops } from './tell-pc-stops';

/**
 * How often the streams still open are written again (C319 b): an app
 * killed or crashed, with no `pagehide`, counts them as stopped at the last
 * write when it opens again — at worst 30 s of the 6 min grace lost, the
 * provider holding a stopped stream about 5 min 10 s.
 */
const STILL_PLAYING_WRITE_MS = 30_000;

/**
 * C407 D, the other way: the PC gives its server its stops at most this often
 * — the whole list, a few hundred bytes —, the changes of one second at once
 * (a probe sweep opens many streams in a row).
 */
export const PC_STOPS_SEND_MS = 1_000;

/**
 * The streams this app's players read, and those it stopped a moment ago,
 * by address (« Compte plein », 20 Nov 2026). A provider still counts a stream
 * for a while after it stops — 305 to 307 s on Hugo's provider, measured by the
 * old Aurora (`account-connections.ts`, `RELEASED_STREAM_GRACE_MS`) —, so the
 * check before a start must not take the film just closed for someone else's.
 * Every built-in player view notes its stream here, and the TV's below (MPV
 * and VLC left the app, P18f E2: no external-player session is followed any
 * more); the streams the probes opened (a title that failed) come from
 * `StreamProbeService` (R4-compte-plein-faux, 30 Nov 2026). The players'
 * stops outlive the app (C319 b, `stopped-streams-storage.ts`): an Aurora
 * closed, reloaded or killed and opened again within the provider's minutes
 * still knows them for its own; the probes' stay in memory. On the PC, its
 * downloads' too (DEFAUT-COMPTE-PLEIN-TELECHARGEMENT-PUIS-REOUVERT).
 */
@Injectable({ providedIn: 'root' })
export class PlayingStreamsService {
    private readonly probes = inject(StreamProbeService);
    /** Whom this app saw on an account this evening: his others know too. */
    readonly othersSeen = inject(SeenThisEveningService);
    private readonly playing = new Map<number, string>();
    private readonly reading = signal<readonly string[]>([]);
    private readonly withoutPlace = signal<readonly string[]>([], {
        equal: sameUrls,
    });
    /** By address, when a player last failed on it after an answer. */
    private readonly answers = new Map<string, number>();
    /** The last wait a player gave up. */
    readonly silences = new LastSilence();
    /**
     * The players whose address their server refused ({@link refused}), with
     * the status it gave — null for none.
     */
    private readonly refusedIds = new Map<number, number | null>();
    /** The players whose place the provider took back ({@link placeLost}). */
    private readonly lostIds = new Set<number>();
    /** Of those, the films asleep in a long pause ({@link placeRested}). */
    private readonly restingIds = new Set<number>();
    private readonly connected = signal<readonly string[]>([], {
        equal: sameUrls,
    });
    /** The places lost a moment ago, wherever: {@link noteLoss}. */
    readonly losses = new PlaceLosses();
    /** This app's stops, the last run's included: read once, at the start. */
    private stopped: StoppedStream[] = readStoppedStreams(Date.now());
    /** On the PC alone: his phone downloads nothing itself. */
    private downloadEnds: DownloadsJustEndedService | null = null;
    /** One more at each stop counted (C407 D: the PC tells its server). */
    private readonly stopCount = signal(0);
    /** Changes with {@link stopsWithin}: a phone tells them by his backup. */
    readonly stopsSoFar = computed(
        () => this.stopCount() + this.probes.streamsOpened()
    );
    private nextId = 0;
    /** On the PC alone: gives its server its stops ({@link tellStopsNow}). */
    private sendStops: (() => Promise<void>) | null = null;
    /** Writes the streams still open again, while there is one (C319 b). */
    private rewriting: ReturnType<typeof setInterval> | null = null;
    private destroyed = false;

    /**
     * The same addresses as {@link playingUrls}, as a signal: what follows
     * the players (C226 b, the downloads paused while one reads) reacts to
     * it; the checks before a start keep the plain read.
     */
    readonly playingNow: Signal<readonly string[]> = this.reading.asReadonly();

    /**
     * 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1: of {@link playingNow}, the addresses
     * that hold no place of the account — cut for somebody else
     * ({@link placeLost}) or refused ({@link refused}) —, each once. The
     * phone tells them apart to its PC, which took them for places Hugo gave
     * back: « Compte plein » said nothing for six minutes there, and its next
     * start cut whoever holds the place.
     */
    readonly withoutPlaceNow: Signal<readonly string[]> =
        this.withoutPlace.asReadonly();

    /** {@link playingNow} without the films asleep ({@link placeRested}). */
    readonly connectedNow: Signal<readonly string[]> =
        this.connected.asReadonly();

    /**
     * IDEE-160: of {@link playingNow}, what keeps a paused download waiting.
     * Written by the downloads' pause, read by the player: a film in a long
     * pause gives its place back only when something waits for it.
     */
    readonly awaited = signal<readonly string[]>([], { equal: sameUrls });

    /**
     * Idea 174, on a phone alone: the film its player holds open
     * (`inline-player-pc-film.ts` sets it), told to its PC with what it reads.
     */
    readonly filmNow = signal<AuroraPlayingFilm | null>(null);

    constructor() {
        // C319 b: what was read goes back at once as it was kept (a time in
        // the future brought back to now stays so, and ages from now); a
        // stream still playing when the page goes away (closed, reloaded)
        // is written as stopped then. Set before the early return below.
        this.save();
        const destroyRef = inject(DestroyRef);
        destroyRef.onDestroy(() => {
            this.destroyed = true;
            this.stopRewriting();
        });
        if (typeof window !== 'undefined') {
            const leaving = () => this.save();
            window.addEventListener('pagehide', leaving);
            destroyRef.onDestroy(() =>
                window.removeEventListener('pagehide', leaving)
            );
        }

        // C228 d: the TV reads through this PC's relay — one more connection
        // of this app on the account, from its first status to its stop; an
        // episode that follows gives the previous one back.
        const tv = inject(TvCastService);
        if (tv.available) {
            let tvStop: (() => void) | null = null;
            effect((onCleanup) => {
                const url = tv.playingUrl();
                if (!url) return;
                tvStop = untracked(() => this.begin(url));
                onCleanup(() => {
                    tvStop?.();
                    tvStop = null;
                });
            });
        }

        // C407 D, the other way (Hugo, 8 Dec 2026 at 13:04: « tu fais le
        // D »): the PC's stops — its players', its probes' — go to its
        // server, for the phone's « Compte plein » to count them as Hugo's;
        // the last run's at once. The server forgets each after six minutes.
        // 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B,
        // Hugo, 16 Dec 2026 at 16:38: « 5 oui »): with them, what the players
        // read now — the phone's sheet then says « ton PC ». Left out when
        // they read nothing, so the message stays what it was. Followed by
        // their text: a start and a stop in the same turn send nothing.
        // 4-IDEE-13-COMPTE-PLEIN-TEL-TELECHARGEMENTS-DU-PC-F4: a download
        // running holds a place on its account as a player does — its
        // address goes with theirs, and the phone's sheet says « ton PC »
        // for it too; queued, paused or done, it holds none. Followed by
        // the addresses alone: its progress wakes nothing.
        // 3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1: and the places lost, when
        // there are any — the phone's own stops from before go too, and a
        // download that starts counts none of them.
        // DEFAUT-PARENT-COUPE-SIX-MINUTES: and whom this app saw, the same.
        const tellServer =
            typeof window === 'undefined'
                ? undefined
                : window.electron?.hostedServerPcStops;
        if (typeof tellServer === 'function') {
            const downloads = inject(DownloadsService);
            // From the start: one may end before « Compte plein » is asked.
            const ends = inject(DownloadsJustEndedService);
            this.takeDownloadsBack(ends);
            effect(() => {
                if (!ends.changes()) return;
                untracked(() => {
                    this.save();
                    this.keepRewriting();
                });
            });
            const pulling = computed(() =>
                downloads
                    .downloads()
                    .filter((item) => item.status === 'downloading')
                    .map((item) => item.url)
            );
            let sending: ReturnType<typeof setTimeout> | null = null;
            const send = async () => {
                if (sending !== null) clearTimeout(sending);
                sending = null;
                const nowMs = Date.now();
                const stops = this.stopsWithin(
                    AURORA_PLAYING_STOPPED_MS,
                    nowMs
                ).slice(-AURORA_PLAYING_MAX_STOPPED);
                const players = this.placesHeld();
                const running = pulling();
                const cut = await tellPcStops(tellServer, {
                    stops,
                    // The film playing may be the one downloading: one address.
                    playing: [...new Set([...players, ...running])],
                    lost: this.losses.within(AURORA_PLAYING_STOPPED_MS, nowMs),
                    players: running.length ? players : undefined,
                    seen: this.othersSeen.seenHere(),
                });
                // Its answer: the downloads the provider cut.
                cut.forEach(({ url, at }) => this.noteLoss(url, at));
            };
            this.sendStops = send;
            // A place refused, lost or taken back is said too: the engine
            // starts no download on one it takes for held (idea 146).
            const heldKey = computed(() => {
                this.reading();
                this.withoutPlace();
                return this.placesHeld().join('\n');
            });
            const pullingKey = computed(() => pulling().join('\n'));
            effect(() => {
                this.stopsSoFar();
                heldKey();
                pullingKey();
                this.othersSeen.seenHere();
                untracked(() => {
                    if (sending === null)
                        sending = setTimeout(send, PC_STOPS_SEND_MS);
                });
            });
            destroyRef.onDestroy(() => {
                if (sending !== null) clearTimeout(sending);
            });
        }
    }

    /**
     * A stream starts in a player; the function it returns says the stream
     * stopped (the player changed stream or closed). Calling it again does
     * nothing. Both write to disk (C319 b).
     */
    begin(url: string, now: () => number = Date.now): () => void {
        const id = this.nextId++;
        this.playing.set(id, url);
        this.tellReading();
        this.save();
        this.keepRewriting();
        return () => {
            if (!this.playing.delete(id)) return;
            this.tellReading();
            // A refused address opened no place, and a lost one went to
            // somebody else: nothing to count after either.
            const lost = this.lostIds.delete(id);
            this.restingIds.delete(id);
            if (!this.refusedIds.delete(id) && !lost) {
                this.stopped.push({ url, at: now() });
                this.stopCount.update((count) => count + 1);
            }
            this.keepRewriting();
            this.save();
        };
    }

    /**
     * Idea 174: its phone goes on with the PC's film and asks the provider
     * for the place at once: the PC's stop goes to its server now, not within
     * the second ({@link PC_STOPS_SEND_MS}). On a phone, nothing to give.
     */
    async tellStopsNow(): Promise<void> {
        await this.sendStops?.();
    }

    private tellReading(): void {
        this.reading.set([...this.playing.values()]);
        this.tellPlaces();
    }

    private tellPlaces(): void {
        this.connected.set(
            [...this.playing]
                .filter(([id]) => !this.restingIds.has(id))
                .map(([, url]) => url)
        );
        const held = this.placesHeld();
        this.withoutPlace.set([
            ...new Set(
                [...this.playing.values()].filter((url) => !held.includes(url))
            ),
        ]);
    }

    /** The addresses the players read now, one per player. */
    playingUrls(): string[] {
        return [...this.playing.values()];
    }

    /**
     * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2): the addresses the
     * players read now that hold a place — a refused one opened none
     * ({@link refused}) —, each once: what the PC tells its server.
     */
    placesHeld(): string[] {
        const held = new Set<string>();
        for (const [id, url] of this.playing)
            if (this.holdsPlace(id)) held.add(url);
        return [...held];
    }

    private holdsPlace(id: number): boolean {
        return !this.refusedIds.has(id) && !this.lostIds.has(id);
    }

    /**
     * 3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1 (Hugo, 22 Dec 2026 at 21:35: « il
     * y avait une deuxième personne sur le compte […] j'ai pas eu la notif
     * […] compte plein »): the provider cut the film a player here reads on
     * `url` — its place went to whoever took it. Counted as ours for the six
     * minutes after its stop, it hid that person: « Compte plein » said
     * nothing, and his next start cut them. {@link placeBack}: the player
     * opens it again.
     */
    placeLost(url: string): void {
        this.answers.delete(url);
        this.markPlace(url, (id) => this.lostIds.add(id));
        this.noteLoss(url);
    }

    /**
     * 3R-PLACE-PERDUE-ARRETS-D-AVANT-F1: a stream of Hugo's lost its place at
     * `at` — a film here ({@link placeLost}), on his phone, a download. This
     * app's stops from before on that account go ({@link PlaceLosses}).
     */
    noteLoss(url: string, at = Date.now()): void {
        if (!this.losses.note({ url, at })) return;
        this.stopped = this.stopped.filter((stop) =>
            this.losses.mayCount(stop)
        );
        this.stopCount.update((count) => count + 1);
        this.save();
    }

    placeBack(url: string): void {
        this.markPlace(url, (id) => {
            this.lostIds.delete(id);
            this.restingIds.delete(id);
        });
    }

    /**
     * IDEE-160: the film a player shows on `url` is asleep in a long pause,
     * its connection closed at `at`. Told as a place lost, never as a stop of
     * ours: somebody may have taken it while he had paused, and nothing says
     * so. What starts next on the account asks for it, and waits until the
     * provider counts nobody. {@link placeBack}: he plays it again.
     */
    placeRested(url: string, at: number): void {
        this.markPlace(url, (id) => {
            this.lostIds.add(id);
            this.restingIds.add(id);
        });
        this.noteLoss(url, at);
    }

    /**
     * APK-MOBILE.md, 3.19: the phone app, hidden, closed the channel a player
     * still shows. It holds no place any more — the next start asks for one —,
     * and its stop counts from now as any other. {@link placeBack}: the player
     * opens it again.
     *
     * `silent`: the channel sent nothing any more, and its engine opens it
     * again; its last such stop only is kept ({@link LastSilence.add}).
     */
    letGo(url: string, nowMs: number = Date.now(), silent = false): void {
        this.markPlace(url, (id) => {
            if (!this.holdsPlace(id)) return;
            this.stopped = this.silences.add(this.stopped, url, nowMs, silent);
            this.lostIds.add(id);
        });
    }

    /**
     * The addresses the players show now without a place ({@link placeLost},
     * {@link letGo}).
     */
    lostUrls(): string[] {
        return [...this.playing]
            .filter(([id]) => this.lostIds.has(id))
            .map(([, url]) => url);
    }

    private markPlace(url: string, mark: (id: number) => unknown): void {
        for (const [id, playing] of this.playing) if (playing === url) mark(id);
        this.tellPlaces();
        // What the next run would take for its own changes (C319 b), and what
        // the PC tells its server (C407 D).
        this.stopCount.update((count) => count + 1);
        this.save();
    }

    /**
     * The addresses this app let go less than `withinMs` ago: one per player
     * stop, then one per stream a probe opened (`openedSince`). None from
     * before a place was lost on its account ({@link noteLoss}).
     */
    stoppedWithin(withinMs: number, nowMs: number): string[] {
        this.stopped = this.stopped.filter(
            (stop) => nowMs - stop.at < withinMs
        );
        return [
            ...this.stopped.map((stop) => stop.url),
            ...this.probed(withinMs, nowMs).map((stream) => stream.url),
        ];
    }

    private probed(withinMs: number, nowMs: number) {
        return this.probes
            .openedSince(withinMs, nowMs)
            .filter((stream) => this.losses.mayCount(stream));
    }

    /**
     * C407 D, the other way: the same stops as {@link stoppedWithin}, with
     * when each was, oldest first — what the PC tells its server. Forgets
     * nothing: the checks' own window decides what they drop.
     */
    stopsWithin(withinMs: number, nowMs: number): AuroraElsewhereStop[] {
        return [
            ...this.stopped.filter((stop) => nowMs - stop.at < withinMs),
            ...this.probed(withinMs, nowMs),
        ]
            .map(({ url, at }) => ({ url, at }))
            .sort((a, b) => a.at - b.at);
    }

    /**
     * 3R-C361A-EXE-SANS-WARN (the 5th window, 5 Dec 2026): a player of this
     * app failed on an address its server had answered — a 2xx, or a picture
     * shown —, so it held a place of the account, which the provider still
     * counts after the player let go (Hugo's: about 70 s for a channel that
     * sent nothing). A 407 or no answer opened nothing, and is never noted.
     */
    answered(url: string, nowMs: number = Date.now()): void {
        this.answers.delete(url);
        this.answers.set(url, nowMs);
    }

    /** The addresses {@link answered} less than `withinMs` ago. */
    answeredWithin(withinMs: number, nowMs: number): string[] {
        for (const [url, at] of this.answers) {
            if (nowMs - at >= withinMs) this.answers.delete(url);
        }
        return [...this.answers.keys()];
    }

    /** When {@link answered} last noted this address; forgets nothing. */
    answeredAt(url: string): number | undefined {
        return this.answers.get(url);
    }

    /**
     * 3R-C179-M3U8-F4 (the 4th window, 10 Dec 2026): the players reading
     * `url` failed on its server's own refusal (a 4xx or 5xx at its first
     * request, or no answer to it at all — a 407, to Chromium; nothing
     * shown: `refusedAtFirstRequest`) — the provider opened no place, so
     * none is counted for this app: neither while their failure stays on
     * screen ({@link refusedUrls}) nor after their stop. Hugo's « TF1 HEVC »
     * has six versions: each one refused was taken for a place of his, and a
     * 407 met while somebody else was on the account read as the channel's
     * own — no « Quelqu'un est déjà sur ce compte » ever.
     */
    refused(url: string, status?: number): void {
        let marked = false;
        for (const [id, playing] of this.playing)
            if (playing === url && !this.refusedIds.has(id)) {
                this.refusedIds.set(id, status ?? null);
                marked = true;
            }
        if (!marked) return;
        this.tellPlaces();
        // What the next run would take for its own changes (C319 b).
        this.save();
    }

    /** The addresses of the players open now on a refusal ({@link refused}). */
    refusedUrls(): string[] {
        return [...this.playing]
            .filter(([id]) => this.refusedIds.has(id))
            .map(([, url]) => url);
    }

    /**
     * What the server answered the player open now on `url` when it refused it
     * ({@link refused}): the HTTP status, null when it gave none (a 407, to
     * Chromium) — undefined when it refused nothing there.
     */
    refusalStatus(url: string): number | null | undefined {
        for (const [id, status] of this.refusedIds)
            if (this.playing.get(id) === url) return status;
        return undefined;
    }

    /**
     * DEFAUT-COMPTE-PLEIN-TELECHARGEMENT-PUIS-REOUVERT (24 Dec 2026): a film
     * downloaded, Aurora closed and opened again within the provider's five
     * minutes, « Compte plein » said « un autre appareil » for his own
     * download. Opened again, the main process knows nothing any more: the
     * downloads of the last run are stops like the others, said to it and to
     * his phone. The page alone loaded again, it still counts those that ended
     * and runs the others: nothing to say twice.
     */
    private takeDownloadsBack(ends: DownloadsJustEndedService): void {
        this.downloadEnds = ends;
        const again = pageLoadedAgain();
        if (!this.stopped.some(({ download }) => download)) return;
        const plain = ({ url, at }: StoppedStream) => ({ url, at });
        if (again) {
            ends.restore(
                this.stopped
                    .filter(({ download }) => download === 'ended')
                    .map(plain)
            );
            this.stopped = this.stopped.filter(({ download }) => !download);
        } else {
            this.stopped = this.stopped.map(plain);
        }
        this.save();
    }

    /**
     * C319 b: the stops on disk, and each stream still open, a player's or a
     * download's, as stopped now — what the next run must take for its own if
     * this one ends here. Never a download that lost its place.
     */
    private save(): void {
        const nowMs = Date.now();
        const playingAsStopped = [...this.playing]
            .filter(([id]) => this.holdsPlace(id))
            .map(([, url]) => ({ url, at: nowMs }));
        const downloadsEnded = (
            this.downloadEnds?.within(AURORA_PLAYING_STOPPED_MS, nowMs) ?? []
        )
            .filter((end) => this.losses.mayCount(end))
            .map((end) => ({ ...end, download: 'ended' as const }));
        const downloadsRunning = (this.downloadEnds?.runningUrls() ?? []).map(
            (url) => ({ url, at: nowMs, download: 'running' as const })
        );
        writeStoppedStreams(
            [
                ...this.stopped,
                ...playingAsStopped,
                ...downloadsEnded,
                ...downloadsRunning,
            ],
            nowMs
        );
    }

    /** While a player reads or a download runs, and no longer. */
    private keepRewriting(): void {
        if (!this.playing.size && !this.downloadEnds?.runningUrls().length) {
            this.stopRewriting();
            return;
        }
        if (this.rewriting !== null || this.destroyed) return;
        this.rewriting = setInterval(() => this.save(), STILL_PLAYING_WRITE_MS);
    }

    private stopRewriting(): void {
        if (this.rewriting === null) return;
        clearInterval(this.rewriting);
        this.rewriting = null;
    }
}

/**
 * Called once in a player view's constructor: notes the stream it reads, and
 * gives it back when the address changes or the view closes. 3R-C361A-EXE-
 * SANS-WARN: a failure (`diagnostic`) after its server answered — a 2xx,
 * closed without a picture, or once `started` — is noted too ({@link PlayingStreamsService.answered}),
 * and so is a wait given up ({@link PlayingStreamsService.silences}).
 * Gives back the note, to call right before the failure is told.
 */
export function notePlayingStream(
    streamUrl: Signal<string>,
    diagnostic?: () => PlaybackDiagnostic | null,
    started?: () => boolean
): () => void {
    const streams = inject(PlayingStreamsService);
    effect((onCleanup) => {
        const url = streamUrl();
        if (url) onCleanup(untracked(() => streams.begin(url)));
    });
    if (!diagnostic) return () => undefined;
    const note = () => {
        const issue = diagnostic();
        if (!issue) return;
        const url = streamUrl();
        const status = getDiagnosticHttpStatus(issue);
        const answered =
            (status !== undefined && status >= 200 && status < 300) ||
            // A .ts closed without a picture: answered, its status unknown to
            // the page (3R-VERSIONS-CHAINE-VIDE-TS-F4).
            issue.sourceAnsweredEmpty === true ||
            started?.() === true;
        if (url && answered) streams.answered(url);
        else if (url && refusedAtFirstRequest(issue, status))
            streams.refused(url, status);
        else if (url) streams.silences.note(url, issue);
    };
    effect(() => {
        if (diagnostic()) untracked(note);
    });
    // 3R-WARN-DES-ECHEC: the view notes its failure before it tells it, so
    // the page that hears the failure reads the answer at once — the
    // effect comes after.
    return () => untracked(note);
}

function sameUrls(a: readonly string[], b: readonly string[]): boolean {
    return a.join('\n') === b.join('\n');
}
