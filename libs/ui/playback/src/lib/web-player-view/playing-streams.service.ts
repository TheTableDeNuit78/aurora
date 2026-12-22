import {
    effect,
    inject,
    Injectable,
    untracked,
    type Signal,
} from '@angular/core';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';

/**
 * The streams this app's players read, and those they stopped a moment ago,
 * by address (« Compte plein », 20 Nov 2026). A provider still counts a stream
 * for a while after it stops — 305 to 307 s on Hugo's provider, measured by the
 * old Aurora (`account-connections.ts`, `RELEASED_STREAM_GRACE_MS`) —, so the
 * check before a start must not take the film just closed for someone else's.
 * Every built-in player view notes its stream here (the embedded MPV
 * included), and the external player's session is followed below; nothing
 * else is kept.
 */
@Injectable({ providedIn: 'root' })
export class PlayingStreamsService {
    private readonly playing = new Map<number, string>();
    private stopped: { readonly url: string; readonly at: number }[] = [];
    private nextId = 0;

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
        return () => {
            if (!this.playing.delete(id)) return;
            this.stopped.push({ url, at: now() });
        };
    }

    /** The addresses the players read now, one per player. */
    playingUrls(): string[] {
        return [...this.playing.values()];
    }

    /** The addresses stopped less than `withinMs` ago, one per stop. */
    stoppedWithin(withinMs: number, nowMs: number): string[] {
        this.stopped = this.stopped.filter(
            (stop) => nowMs - stop.at < withinMs
        );
        return this.stopped.map((stop) => stop.url);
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
