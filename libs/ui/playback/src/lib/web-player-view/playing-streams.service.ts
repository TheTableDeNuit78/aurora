import {
    effect,
    inject,
    Injectable,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { StreamProbeService } from '@iptvnator/services';

/**
 * The streams this app's players read, and those it stopped a moment ago,
 * by address (« Compte plein », 20 Nov 2026). A provider still counts a stream
 * for a while after it stops — 305 to 307 s on Hugo's provider, measured by the
 * old Aurora (`account-connections.ts`, `RELEASED_STREAM_GRACE_MS`) —, so the
 * check before a start must not take the film just closed for someone else's.
 * Every built-in player view notes its stream here (the embedded MPV
 * included), and the external player's session is followed below; the
 * streams the probes opened (the ⚠'s, a film's page) come from
 * `StreamProbeService` (R4-compte-plein-faux, 30 Nov 2026).
 */
@Injectable({ providedIn: 'root' })
export class PlayingStreamsService {
    private readonly probes = inject(StreamProbeService);
    private readonly playing = new Map<number, string>();
    private readonly reading = signal<readonly string[]>([]);
    private stopped: { readonly url: string; readonly at: number }[] = [];
    private nextId = 0;

    /**
     * The same addresses as {@link playingUrls}, as a signal: what follows
     * the players (C226 b, the downloads paused while one reads) reacts to
     * it; the checks before a start keep the plain read.
     */
    readonly playingNow: Signal<readonly string[]> = this.reading.asReadonly();

    constructor() {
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
     * nothing.
     */
    begin(url: string, now: () => number = Date.now): () => void {
        const id = this.nextId++;
        this.playing.set(id, url);
        this.reading.set([...this.playing.values()]);
        return () => {
            if (!this.playing.delete(id)) return;
            this.reading.set([...this.playing.values()]);
            this.stopped.push({ url, at: now() });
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
