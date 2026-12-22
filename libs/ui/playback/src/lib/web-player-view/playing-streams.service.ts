import { HttpClient } from '@angular/common/http';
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
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    AURORA_PLAYING_DEVICE_KEY,
    AURORA_PLAYING_DEVICE_PATTERN,
    AURORA_PLAYING_EXCEPT_QUERY,
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_PATH,
    AURORA_PLAYING_STOPPED_MS,
    parseAuroraElsewhereStops,
    parseAuroraPlayingStopped,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, timeout } from 'rxjs';
import { getDiagnosticHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import {
    readStoppedStreams,
    writeStoppedStreams,
    type StoppedStream,
} from './stopped-streams-storage';

/**
 * How often the streams still playing are written again (C319 b): an app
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
 * C407 D, the other way: the phone asks its PC's server for the stops it
 * keeps right before « Compte plein » would show, and shows it after this
 * long at most (an answer of a few hundred bytes on the home Wi-Fi): a PC
 * that does not answer only delays the sheet as it was before.
 */
export const PC_STOPS_READ_TIMEOUT_MS = 2_000;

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
 * still knows them for its own; the probes' stay in memory.
 */
@Injectable({ providedIn: 'root' })
export class PlayingStreamsService {
    private readonly probes = inject(StreamProbeService);
    private readonly playing = new Map<number, string>();
    private readonly reading = signal<readonly string[]>([]);
    private readonly withoutPlace = signal<readonly string[]>([], {
        equal: (a, b) => a.join('\n') === b.join('\n'),
    });
    /** By address, when a player last failed on it after an answer. */
    private readonly answers = new Map<string, number>();
    /**
     * The players whose address their server refused ({@link refused}), with
     * the status it gave — null for none.
     */
    private readonly refusedIds = new Map<number, number | null>();
    /** The players whose place the provider took back ({@link placeLost}). */
    private readonly lostIds = new Set<number>();
    /** This app's stops, the last run's included: read once, at the start. */
    private stopped: StoppedStream[] = readStoppedStreams(Date.now());
    /** One more at each stop counted (C407 D: the PC tells its server). */
    private readonly stopCount = signal(0);
    private nextId = 0;
    /** Writes the streams still playing again, while one plays (C319 b). */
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
        const tellServer =
            typeof window === 'undefined'
                ? undefined
                : window.electron?.hostedServerPcStops;
        if (typeof tellServer === 'function') {
            const downloads = inject(DownloadsService);
            const pulling = computed(() =>
                downloads
                    .downloads()
                    .filter((item) => item.status === 'downloading')
                    .map((item) => item.url)
            );
            let sending: ReturnType<typeof setTimeout> | null = null;
            const send = () => {
                sending = null;
                const stops = this.stopsWithin(
                    AURORA_PLAYING_STOPPED_MS,
                    Date.now()
                ).slice(-AURORA_PLAYING_MAX_STOPPED);
                const playing = [
                    ...new Set([...this.placesHeld(), ...pulling()]),
                ];
                void (
                    playing.length
                        ? tellServer(stops, playing)
                        : tellServer(stops)
                ).catch(() => undefined);
            };
            const readingKey = computed(() => this.reading().join('\n'));
            const pullingKey = computed(() => pulling().join('\n'));
            effect(() => {
                this.stopCount();
                this.probes.streamsOpened();
                readingKey();
                pullingKey();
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
        this.startRewriting();
        return () => {
            if (!this.playing.delete(id)) return;
            this.tellReading();
            // A refused address opened no place, and a lost one went to
            // somebody else: nothing to count after either.
            const lost = this.lostIds.delete(id);
            if (!this.refusedIds.delete(id) && !lost) {
                this.stopped.push({ url, at: now() });
                this.stopCount.update((count) => count + 1);
            }
            if (!this.playing.size) this.stopRewriting();
            this.save();
        };
    }

    private tellReading(): void {
        this.reading.set([...this.playing.values()]);
        this.tellPlaces();
    }

    private tellPlaces(): void {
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
    }

    placeBack(url: string): void {
        this.markPlace(url, (id) => this.lostIds.delete(id));
    }

    /** The addresses the players show now without a place ({@link placeLost}). */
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
     * stop, then one per stream a probe opened (`openedWithin`).
     */
    stoppedWithin(withinMs: number, nowMs: number): string[] {
        this.stopped = this.stopped.filter(
            (stop) => nowMs - stop.at < withinMs
        );
        return [
            ...this.stopped.map((stop) => stop.url),
            ...this.probes.openedWithin(withinMs, nowMs),
        ];
    }

    /**
     * C407 D, the other way: the same stops as {@link stoppedWithin}, with
     * when each was, oldest first — what the PC tells its server. Forgets
     * nothing: the checks' own window decides what they drop.
     */
    stopsWithin(withinMs: number, nowMs: number): AuroraElsewhereStop[] {
        return [
            ...this.stopped.filter((stop) => nowMs - stop.at < withinMs),
            ...this.probes.openedSince(withinMs, nowMs),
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
     * C319 b: the stops on disk, and each stream still playing as stopped
     * now — what the next run must take for its own if this one ends here.
     */
    private save(): void {
        const nowMs = Date.now();
        const playingAsStopped = [...this.playing]
            .filter(([id]) => this.holdsPlace(id))
            .map(([, url]) => ({ url, at: nowMs }));
        writeStoppedStreams([...this.stopped, ...playingAsStopped], nowMs);
    }

    private startRewriting(): void {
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
 * T3, step 5 (« le téléphone lit »): what this app's players read (above)
 * and what Hugo's phone reads, as the PC's server tells the page — for the
 * downloads' pause (3R-T3-tel-pendant-telechargement): the provider keeps the most
 * recent connection, so the phone and this PC's download of a one-place
 * account would cut each other, as this app's player did before C226 b.
 * What the phone reads never counts for « Compte plein » or a 407: there the
 * phone is someone else, as the provider sees it. So its stops are not this
 * app's (`stoppedWithin`): a stream the phone just let go, still counted by
 * the provider, must not be taken for ours, or a refusal would read as a dead
 * channel. C407 D (Hugo, 8 Dec 2026 at 13:04: « tu fais le D »): except the
 * stops the phone SAID, for « Compte plein » alone
 * ({@link elsewhereStoppedWithin}) — the place the provider keeps ~5 min
 * after Hugo closed a film on his phone is his, not someone else's. And the
 * other way, on the phone: the stops its PC said ({@link
 * refreshElsewhereStops}), read only when « Compte plein » would show.
 */
@Injectable({ providedIn: 'root' })
export class PlayingAnywhereService {
    private readonly streams = inject(PlayingStreamsService);
    /** The phone's read of its PC's stops, signed by the source interceptor. */
    private readonly http = inject(HttpClient);
    private readonly elsewhere = signal<readonly string[]>(
        readElsewhereUrls(AURORA_ELSEWHERE_PLAYING_GLOBAL)
    );
    private readonly elsewhereLost = signal<readonly string[]>(
        readElsewhereUrls(AURORA_ELSEWHERE_LOST_GLOBAL)
    );
    private readonly elsewhereStops =
        signal<readonly AuroraElsewhereStop[]>(readElsewhereStops());
    private readonly pcReading = signal<readonly string[]>([]);

    /** What the phone alone reads now (none of this app's players). */
    readonly elsewhereNow: Signal<readonly string[]> =
        this.elsewhere.asReadonly();

    /**
     * 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1: of {@link elsewhereNow}, what holds
     * a place — for « Compte plein » alone: a film cut on the phone holds
     * none, whoever cut it does, and the sheet must not say « ton
     * téléphone ». The downloads' pause keeps the whole list: a download that
     * went on then would take the place back from that person.
     */
    readonly elsewhereHeldNow: Signal<readonly string[]> = computed(() => {
        const lost = this.elsewhereLost();
        return this.elsewhere().filter((url) => !lost.includes(url));
    });

    /**
     * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2): on the phone, what
     * its PC said it reads, as {@link refreshElsewhereStops} last read it —
     * for « Compte plein » alone, to say « ton PC ». Never on the PC.
     */
    readonly pcReadingNow: Signal<readonly string[]> =
        this.pcReading.asReadonly();

    readonly playingNow: Signal<readonly string[]> = computed(() => {
        const here = this.streams.playingNow();
        const there = this.elsewhere();
        return there.length ? [...here, ...there] : here;
    });

    constructor() {
        if (typeof window === 'undefined') return;
        const take = () => {
            this.elsewhere.set(
                readElsewhereUrls(AURORA_ELSEWHERE_PLAYING_GLOBAL)
            );
            this.elsewhereLost.set(
                readElsewhereUrls(AURORA_ELSEWHERE_LOST_GLOBAL)
            );
            this.elsewhereStops.set(readElsewhereStops());
        };
        window.addEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, take);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, take)
        );
    }

    playingUrls(): string[] {
        return [...this.streams.playingUrls(), ...untracked(this.elsewhere)];
    }

    /**
     * C407 D: the streams the phone said it stopped less than `withinMs` ago,
     * one per stop as {@link PlayingStreamsService.stoppedWithin} — for
     * « Compte plein » alone, never a 407.
     */
    elsewhereStoppedWithin(withinMs: number, nowMs: number): string[] {
        return untracked(this.elsewhereStops)
            .filter(({ at }) => nowMs - at < withinMs)
            .map(({ url }) => url);
    }

    /**
     * C407 D, the other way: on the phone served by the PC, the stops its PC
     * and the other phones said, asked of the PC's server — this phone's own
     * left out, it counts them itself — right before « Compte plein » would
     * show; never on a timer. Read: {@link elsewhereStoppedWithin} gives
     * them now. Nothing asked on the PC (its main process hands them over)
     * nor on a page with no PC's server; no answer in time: what was read
     * before stays. 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2): in the
     * same answer, what the PC reads now ({@link pcReadingNow}); with no
     * answer, nothing — a PC not heard is never named.
     */
    async refreshElsewhereStops(nowMs: () => number = Date.now): Promise<void> {
        if (typeof window === 'undefined' || window.electron) return;
        const url = pcStopsUrl();
        if (!url) return;
        try {
            const body = await firstValueFrom(
                this.http
                    .get<unknown>(url)
                    .pipe(timeout(PC_STOPS_READ_TIMEOUT_MS))
            );
            const at = nowMs();
            const answer = body as { stopped?: unknown; pc?: unknown } | null;
            this.elsewhereStops.set(
                parseAuroraPlayingStopped(answer?.stopped).map(
                    ({ url, agoMs }) => ({ url, at: at - agoMs })
                )
            );
            this.pcReading.set(parseAuroraPlayingUrls(answer?.pc));
        } catch {
            // No answer in time, or a failure: what was read before stays;
            // the PC's reading, never guessed, goes.
            this.pcReading.set([]);
        }
    }
}

/**
 * Where the phone asks its PC's server for the others' stops, this phone's
 * name left out (`aurora-playing-report.ts` made it, letters, digits, `_`
 * and `-` only: nothing to escape); `null`: no PC's server.
 */
function pcStopsUrl(): string | null {
    const connection = sourceConnection();
    if (!connection) return null;
    let device: string | null = null;
    try {
        device = localStorage.getItem(AURORA_PLAYING_DEVICE_KEY);
    } catch {
        // No storage: no name, so none of this phone's stops on the server.
    }
    return `${connection.apiUrl}${AURORA_PLAYING_PATH}${
        device && AURORA_PLAYING_DEVICE_PATTERN.test(device)
            ? `?${AURORA_PLAYING_EXCEPT_QUERY}=${device}`
            : ''
    }`;
}

/**
 * 3R-C179-M3U8-F4: the server opened no place for the stream — it refused it
 * at its first request (a 4xx or 5xx on the address itself, or on an HLS or
 * DASH stream's own manifest), or nothing at all answered that request: hls.js
 * failed to load the manifest, mpegts.js its request, with no status (its
 * picture, had one come, notes the place before: `answered`).
 * Chromium turns a 407 met without a proxy into such a failure
 * (`net::ERR_UNEXPECTED_PROXY_AUTH`, the page sees status 0: measured on
 * 10 Dec 2026, `c179-m3u8/chromium-407.cjs`) — Hugo's provider's refusal
 * while somebody else is on his account. Never a wait cut short (the server
 * may have taken the request and sent nothing yet), an answer the player
 * could not read, a segment after a manifest it answered, nor a source
 * already read before.
 */
function refusedAtFirstRequest(
    issue: PlaybackDiagnostic,
    status: number | undefined
): boolean {
    if (issue.sourceReadBefore === true) return false;
    if (status !== undefined)
        return (
            status >= 400 &&
            status < 600 &&
            (!issue.hls || issue.hls.stage === 'manifest') &&
            (!issue.shaka || issue.shaka.stage === 'manifest')
        );
    if (issue.hls) {
        const details: string = issue.hls.engineDetails;
        return details === 'manifestLoadError';
    }
    return issue.mpegTs?.engineDetails === 'Exception';
}

function readElsewhereUrls(name: string): string[] {
    if (typeof window === 'undefined') return [];
    return parseAuroraPlayingUrls(
        (window as unknown as Record<string, unknown>)[name]
    );
}

function readElsewhereStops(): AuroraElsewhereStop[] {
    if (typeof window === 'undefined') return [];
    return parseAuroraElsewhereStops(
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_STOPPED_GLOBAL
        ]
    );
}

/**
 * Called once in a player view's constructor: notes the stream it reads, and
 * gives it back when the address changes or the view closes. 3R-C361A-EXE-
 * SANS-WARN: a failure (`diagnostic`) after its server answered — a 2xx,
 * closed without a picture, or once `started` — is noted too ({@link PlayingStreamsService.answered}).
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
    };
    effect(() => {
        if (diagnostic()) untracked(note);
    });
    // 3R-WARN-DES-ECHEC: the view notes its failure before it tells it, so
    // the page that hears the failure reads the answer at once — the
    // effect comes after.
    return () => untracked(note);
}
