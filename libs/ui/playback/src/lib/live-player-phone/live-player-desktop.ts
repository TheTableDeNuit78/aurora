import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { summaryTimeMs, type EpgItemDialogData } from '@iptvnator/ui/epg';
import type { PlayerLiveProgramme } from '../player-controls/player-live-programme';

/**
 * What Direct's guide says is on the playing channel (any `EpgProgram`, or
 * a panel's summary, fits): the provider's own times, shifted by the
 * guide's offset (`livePlayerEpgOffset`) as every view of the guide does —
 * by the guide's own `summaryTimeMs`, as its collapsed panel's bar.
 */
export interface LivePlayerProgramme extends Partial<
    Omit<EpgProgram, 'title' | 'start' | 'stop'>
> {
    readonly title?: string | null;
    readonly start?: string | number | Date | null;
    readonly stop?: string | number | Date | null;
}

/**
 * A guide's programme on the clock, the guide's offset applied: what the big
 * player's bar and the mini's draw. Null without a title, or times that do
 * not make a length.
 */
export function programmeOnClock(
    programme: LivePlayerProgramme | null | undefined,
    offsetMinutes: number
): PlayerLiveProgramme | null {
    const title = programme?.title?.trim() ?? '';
    const startMs = summaryTimeMs(programme?.start, offsetMinutes);
    const stopMs = summaryTimeMs(programme?.stop, offsetMinutes);
    return title && startMs !== null && stopMs !== null && stopMs > startMs
        ? { title, startMs, stopMs }
        : null;
}

/** Feeds overlap by a few seconds at times: a minute of slack (the guide's). */
const OVERLAP_MS = 60_000;

/**
 * What comes after the programme on air: the earliest one of the channel's
 * schedule that starts when it ends, on the same clock — as the guide's own
 * « Ensuite » (`epg-guide-now-playing.component.ts`). Null without either.
 */
export function programmeAfter(
    schedule: readonly LivePlayerProgramme[],
    onAir: PlayerLiveProgramme | null,
    offsetMinutes: number
): PlayerLiveProgramme | null {
    if (!onAir) {
        return null;
    }
    let next: PlayerLiveProgramme | null = null;
    for (const programme of schedule) {
        const shown = programmeOnClock(programme, offsetMinutes);
        if (
            shown &&
            shown.startMs > onAir.startMs &&
            shown.startMs >= onAir.stopMs - OVERLAP_MS &&
            (!next || shown.startMs < next.startMs)
        ) {
            next = shown;
        }
    }
    return next;
}

/** The one before `shown`, as `programmeAfter` gives the one after. */
export function programmeBefore(
    schedule: readonly LivePlayerProgramme[],
    shown: PlayerLiveProgramme,
    offsetMinutes: number
): PlayerLiveProgramme | null {
    let before: PlayerLiveProgramme | null = null;
    for (const programme of schedule) {
        const told = programmeOnClock(programme, offsetMinutes);
        if (
            told &&
            told.startMs < shown.startMs &&
            told.stopMs <= shown.startMs + OVERLAP_MS &&
            (!before || told.startMs > before.startMs)
        ) {
            before = told;
        }
    }
    return before;
}

/** The first of `told` that is `shown`, as its host told it. */
export function programmeTold<T extends LivePlayerProgramme | null>(
    shown: PlayerLiveProgramme,
    told: readonly T[],
    offsetMinutes: number
): T | undefined {
    return told.find((programme) => {
        const clock = programmeOnClock(programme, offsetMinutes);
        return clock?.title === shown.title && clock.startMs === shown.startMs;
    });
}

/**
 * 4.58 — what the guide's own sheet (`EpgProgrammeDialogService`) needs of a
 * programme the big phone player names: its summary from the first of `told`
 * that is this very one (a panel's summary has none, the schedule does), and
 * the player's own times, so the sheet never says another hour than the row.
 */
export function programmeSheet(
    shown: PlayerLiveProgramme,
    told: readonly (LivePlayerProgramme | null)[],
    offsetMinutes: number
): EpgItemDialogData {
    const same = programmeTold(shown, told, offsetMinutes);
    // The sheet shifts them by the guide's offset itself.
    const provider = (ms: number) =>
        new Date(ms - offsetMinutes * 60_000).toISOString();
    return {
        channel: '',
        desc: null,
        category: null,
        ...same,
        title: shown.title,
        start: provider(shown.startMs),
        stop: provider(shown.stopMs),
        startTimestamp: null,
        stopTimestamp: null,
    };
}

/** The `<video>`'s reading, in seconds. */
export interface LivePlayerReading {
    readonly current: number;
    readonly duration: number;
    /** It played to its end. */
    readonly ended?: boolean;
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

/**
 * The channel of an archive played back: its stream's title says the
 * programme too (« TF1 - Journal »), which the mini's first line names.
 */
function channelAlone(title: string, programme: string): string {
    const suffix = ` - ${programme}`;
    return programme && title.endsWith(suffix)
        ? title.slice(0, -suffix.length).trim()
        : title;
}

/**
 * The length an archive's bar spans, as the big player's
 * (`ControlsTimeline.duration`): what the stream tells, and at least up to
 * the end of its programmes — a catch-up arrives as fast as it plays, and
 * most tell no length. Once ended, what really played.
 */
function archiveLength(reading: LivePlayerReading, endSeconds: number): number {
    const told =
        Number.isFinite(reading.duration) && reading.duration > 0
            ? reading.duration
            : 0;
    return reading.ended ? told || reading.current : Math.max(told, endSeconds);
}

/** Neither the bar nor the time. */
const NO_BAR = { showProgress: false, progress: 0, time: null } as const;

/**
 * 4b-1 — the PC's mini of a channel (mini.html, frame 1, l. 127-135): the
 * programme on air as its title and the channel under it (« FR · Arène
 * Sport 1 »), the bar and the time of that programme (« 58:12 / 2:05:00 »:
 * since its start / its length) by the clock, the « Direct » pill. An
 * archive played back (`archive`) has no pill; its time is its
 * `<video>`'s, its length the stream's or its programmes' end
 * (`archiveEndSeconds`), no bar without either. Without a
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
    /** Where the archive's last programme ends (`segmentsEnd`); 0: unknown. */
    readonly archiveEndSeconds?: number;
}): LiveMiniView {
    const named = options.programme?.title?.trim() ?? '';
    const channel = options.archive
        ? channelAlone(options.channel.trim(), named)
        : options.channel.trim();
    const title = named || channel;
    const line = named && channel && named !== channel ? channel : null;
    if (options.archive) {
        const reading = options.reading;
        const duration =
            reading && Number.isFinite(reading.current)
                ? archiveLength(reading, options.archiveEndSeconds ?? 0)
                : 0;
        if (!reading || !(duration > 0)) {
            return { title, line, ...NO_BAR, live: false };
        }
        const current = Math.min(Math.max(0, reading.current), duration);
        return {
            title,
            line,
            live: false,
            showProgress: true,
            progress: clamp01(current / duration),
            time: { current, duration },
        };
    }
    const onAir = programmeOnClock(options.programme, options.offsetMinutes);
    if (!onAir) {
        return { title, line, ...NO_BAR, live: true };
    }
    const length = onAir.stopMs - onAir.startMs;
    // Clamped as the guide's own bar (`summaryProgress`): between the
    // programme's end and the host's next look at its guide, it stays full.
    const elapsed = Math.min(
        Math.max(0, options.nowMs - onAir.startMs),
        length
    );
    return {
        title,
        line,
        live: true,
        showProgress: true,
        progress: clamp01(elapsed / length),
        time: { current: elapsed / 1000, duration: length / 1000 },
    };
}
