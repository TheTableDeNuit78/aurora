import { summaryTimeMs } from '@iptvnator/ui/epg';

/**
 * What Direct's guide says is on the playing channel (any `EpgProgram`, or
 * a panel's summary, fits): the provider's own times, shifted by the
 * guide's offset (`livePlayerEpgOffset`) as every view of the guide does —
 * by the guide's own `summaryTimeMs`, as its collapsed panel's bar.
 */
export interface LivePlayerProgramme {
    readonly title?: string | null;
    readonly start?: string | number | Date | null;
    readonly stop?: string | number | Date | null;
}

/** The `<video>`'s reading, in seconds. */
export interface LivePlayerReading {
    readonly current: number;
    readonly duration: number;
}

/** What the PC's mini of a channel shows (mini.html, frame 1, l. 127-135). */
export interface LiveMiniView {
    readonly title: string;
    readonly line: string | null;
    /** The « Direct » pill: never for an archive played back. */
    readonly live: boolean;
    /** The bar and the time; neither without a programme nor a reading. */
    readonly showProgress: boolean;
    /** 0 → 1. */
    readonly progress: number;
    /** Seconds, for « 58:12 / 2:05:00 ». */
    readonly time: LivePlayerReading | null;
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

/** Neither the bar nor the time. */
const NO_BAR = { showProgress: false, progress: 0, time: null } as const;

/**
 * 4b-1 — the PC's mini of a channel (mini.html, frame 1, l. 127-135): the
 * programme on air as its title and the channel under it (« FR · Arène
 * Sport 1 »), the bar and the time of that programme (« 58:12 / 2:05:00 »:
 * since its start / its length) by the clock, the « Direct » pill. An
 * archive played back (`archive`) has no pill; its bar and time are its
 * `<video>`'s when the stream tells a length, none otherwise. Without a
 * programme: the channel's name alone, neither bar nor time. A live
 * stream's own length (hls.js gives a growing window) is never read.
 */
export function liveMiniView(options: {
    readonly channel: string;
    readonly programme: LivePlayerProgramme | null;
    readonly archive: boolean;
    readonly nowMs: number;
    readonly offsetMinutes: number;
    readonly reading: LivePlayerReading | null;
}): LiveMiniView {
    const channel = options.channel.trim();
    const named = options.programme?.title?.trim() ?? '';
    const title = named || channel;
    const line = named && channel && named !== channel ? channel : null;
    if (options.archive) {
        const reading = options.reading;
        if (
            !reading ||
            !(reading.duration > 0) ||
            !Number.isFinite(reading.duration) ||
            !Number.isFinite(reading.current)
        ) {
            return { title, line, ...NO_BAR, live: false };
        }
        const current = Math.min(
            Math.max(0, reading.current),
            reading.duration
        );
        return {
            title,
            line,
            live: false,
            showProgress: true,
            progress: clamp01(current / reading.duration),
            time: { current, duration: reading.duration },
        };
    }
    const start = summaryTimeMs(
        options.programme?.start,
        options.offsetMinutes
    );
    const stop = summaryTimeMs(options.programme?.stop, options.offsetMinutes);
    if (!named || start === null || stop === null || stop <= start) {
        return { title, line, ...NO_BAR, live: true };
    }
    // Clamped as the guide's own bar (`summaryProgress`): between the
    // programme's end and the host's next look at its guide, it stays full.
    const elapsed = Math.min(Math.max(0, options.nowMs - start), stop - start);
    return {
        title,
        line,
        live: true,
        showProgress: true,
        progress: clamp01(elapsed / (stop - start)),
        time: { current: elapsed / 1000, duration: (stop - start) / 1000 },
    };
}
