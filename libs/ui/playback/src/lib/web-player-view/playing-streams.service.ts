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
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { StreamProbeService, TvCastService } from '@iptvnator/services';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    parseAuroraPlayingUrls,
} from '@iptvnator/shared/interfaces';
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
 * The streams this app's players read, and those it stopped a moment ago,
 * by address (« Compte plein », 20 Nov 2026). A provider still counts a stream
 * for a while after it stops — 305 to 307 s on Hugo's provider, measured by the
 * old Aurora (`account-connections.ts`, `RELEASED_STREAM_GRACE_MS`) —, so the
 * check before a start must not take the film just closed for someone else's.
 * Every built-in player view notes its stream here (the embedded MPV
 * included), and the external player's session is followed below; the
 * streams the probes opened (the ⚠'s, a film's page) come from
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
    /** This app's stops, the last run's included: read once, at the start. */
    private stopped: StoppedStream[] = readStoppedStreams(Date.now());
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

        const external = inject(PORTAL_EXTERNAL_PLAYBACK, { optional: true });
        if (!external) return;
        // MPV or VLC outside the app: its session reads its stream from
        // `launching` to `closed` or `error`; a switch in place (same session,
        // new address) gives the old one back.
        let held: { readonly key: string; readonly stop: () => void } | null =
            null;
        effect(() => {
            const session = external.activeSession();
            const reading =
                session?.streamUrl &&
                session.status !== 'closed' &&
                session.status !== 'error'
                    ? session
                    : null;
            const key = reading ? `${reading.id}\n${reading.streamUrl}` : null;
            if (held?.key === key) return;
            untracked(() => {
                held?.stop();
                held =
                    reading && key
                        ? { key, stop: this.begin(reading.streamUrl) }
                        : null;
            });
        });
    }

    /**
     * A stream starts in a player; the function it returns says the stream
     * stopped (the player changed stream or closed). Calling it again does
     * nothing. Both write to disk (C319 b).
     */
    begin(url: string, now: () => number = Date.now): () => void {
        const id = this.nextId++;
        this.playing.set(id, url);
        this.reading.set([...this.playing.values()]);
        this.save();
        this.startRewriting();
        return () => {
            if (!this.playing.delete(id)) return;
            this.reading.set([...this.playing.values()]);
            this.stopped.push({ url, at: now() });
            if (!this.playing.size) this.stopRewriting();
            this.save();
        };
    }

    /** The addresses the players read now, one per player. */
    playingUrls(): string[] {
        return [...this.playing.values()];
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
     * C319 b: the stops on disk, and each stream still playing as stopped
     * now — what the next run must take for its own if this one ends here.
     */
    private save(): void {
        const nowMs = Date.now();
        const playingAsStopped = [...this.playing.values()].map((url) => ({
            url,
            at: nowMs,
        }));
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
 * channel checker (`LiveCheckPlayback`): it waits while the phone reads on an
 * account, and cuts its probe when the phone starts; and for the downloads'
 * pause (3R-T3-tel-pendant-telechargement): the provider keeps the most
 * recent connection, so the phone and this PC's download of a one-place
 * account would cut each other, as this app's player did before C226 b.
 * Never for « Compte plein » or a 407's count: there the phone is someone
 * else, as the provider sees it. So its stops are not this app's
 * (`stoppedWithin`): a stream the phone just let go, still counted by the
 * provider, must not be taken for ours, or a refusal would read as a dead
 * channel.
 */
@Injectable({ providedIn: 'root' })
export class PlayingAnywhereService {
    private readonly streams = inject(PlayingStreamsService);
    private readonly elsewhere = signal<readonly string[]>(
        readElsewherePlaying()
    );

    /** What the phone alone reads now (none of this app's players). */
    readonly elsewhereNow: Signal<readonly string[]> =
        this.elsewhere.asReadonly();

    readonly playingNow: Signal<readonly string[]> = computed(() => {
        const here = this.streams.playingNow();
        const there = this.elsewhere();
        return there.length ? [...here, ...there] : here;
    });

    constructor() {
        if (typeof window === 'undefined') return;
        const take = () => this.elsewhere.set(readElsewherePlaying());
        window.addEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, take);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_ELSEWHERE_PLAYING_EVENT, take)
        );
    }

    playingUrls(): string[] {
        return [...this.streams.playingUrls(), ...untracked(this.elsewhere)];
    }

    stoppedWithin(withinMs: number, nowMs: number): string[] {
        return this.streams.stoppedWithin(withinMs, nowMs);
    }
}

function readElsewherePlaying(): string[] {
    if (typeof window === 'undefined') return [];
    return parseAuroraPlayingUrls(
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_PLAYING_GLOBAL
        ]
    );
}

/**
 * Called once in a player view's constructor: notes the stream it reads, and
 * gives it back when the address changes or the view closes.
 */
export function notePlayingStream(streamUrl: Signal<string>): void {
    const streams = inject(PlayingStreamsService);
    effect((onCleanup) => {
        const url = streamUrl();
        if (url) onCleanup(untracked(() => streams.begin(url)));
    });
}
