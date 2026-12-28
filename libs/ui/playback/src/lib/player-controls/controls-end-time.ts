import {
    DestroyRef,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';

export interface ControlsEndTimeDeps {
    /** Seconds left at normal speed; null while unknown (live, no duration). */
    readonly remainingSeconds: Signal<number | null>;
    /** The playback rate; the minutes left shrink at 2×. */
    readonly speed: Signal<number>;
    /** The app language, for the clock's format. */
    readonly locale: () => string | null | undefined;
    /** The buttons are on the screen; hidden, nobody reads the time. */
    readonly shown: Signal<boolean>;
}

/** Tests pass their own clock. */
export interface ControlsEndTimeOptions {
    readonly now?: () => number;
}

const TICK_MS = 1000;

/** One formatter per language: the text is recomputed at every position. */
const formats = new Map<string, Intl.DateTimeFormat | null>();

function clockFormat(locale: string): Intl.DateTimeFormat | null {
    if (!formats.has(locale)) {
        let format: Intl.DateTimeFormat | null = null;
        try {
            format = new Intl.DateTimeFormat(locale, {
                hour: '2-digit',
                minute: '2-digit',
            });
        } catch {
            // An unknown language tag: the 24-hour clock below.
        }
        formats.set(locale, format);
    }
    return formats.get(locale) ?? null;
}

/** A time of day: « 21:32 » in French, « 09:32 PM » in English. */
export function formatClock(ms: number, locale: string): string {
    const time = new Date(ms);
    const format = clockFormat(locale);
    if (format) {
        return format.format(time);
    }
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${pad(time.getHours())}:${pad(time.getMinutes())}`;
}

/**
 * The clock time a playback ends at: now, plus what is left at the chosen
 * speed.
 */
export function formatEndTime(
    nowMs: number,
    remainingSeconds: number,
    speed: number,
    locale: string
): string {
    const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
    return formatClock(nowMs + (remainingSeconds / rate) * 1000, locale);
}

/**
 * Idea 25, « fini à 21:32 » beside the time left: it follows the speed, and
 * moves on while paused — the clock runs, the film waits. The time of day is
 * read afresh each time the text is worked out: a clock a second behind the
 * time left would make the minute flicker (21:31 ↔ 21:32) all through a
 * playback at normal speed. A tick every second, only while a finite
 * duration is known and the buttons are shown (they are, in pause), works it
 * out again while paused; the text, a computed string, changes once a minute.
 */
export class ControlsEndTime {
    private readonly now: () => number;
    private readonly tick = signal(0);
    private timer: ReturnType<typeof setInterval> | null = null;
    private readonly active = computed(
        () => this.deps.shown() && this.deps.remainingSeconds() !== null
    );

    constructor(
        private readonly deps: ControlsEndTimeDeps,
        options: ControlsEndTimeOptions = {}
    ) {
        this.now = options.now ?? Date.now;
        inject(DestroyRef).onDestroy(() => this.stop());
        effect(() => {
            const active = this.active();
            untracked(() => (active ? this.start() : this.stop()));
        });
    }

    readonly text = computed<string | null>(() => {
        const remaining = this.deps.remainingSeconds();
        if (remaining === null) {
            return null;
        }
        this.tick();
        return formatEndTime(
            this.now(),
            remaining,
            this.deps.speed(),
            this.deps.locale() || 'fr'
        );
    });

    private start(): void {
        if (this.timer === null) {
            this.timer = setInterval(
                () => this.tick.update((count) => count + 1),
                TICK_MS
            );
        }
    }

    private stop(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
}

/** What the controls give their end time: the timeline and the state. */
export interface EndTimeControls {
    readonly timeline: {
        readonly value: Signal<number>;
        readonly duration: Signal<number>;
    };
    readonly state: Signal<{
        readonly isLive: boolean;
        readonly canSeek: boolean;
        readonly playbackSpeed: number;
    }>;
    readonly capabilities: Signal<{ readonly seek: boolean }>;
    readonly controlsAreVisible: Signal<boolean>;
}

/**
 * The controls' end time, shown with the time left (same conditions as
 * `remainingTimeText`): a seekable, finite, not-live playback with time left.
 */
export function endTimeOf(
    controls: EndTimeControls,
    locale: () => string | null | undefined
): ControlsEndTimeDeps {
    return {
        remainingSeconds: computed(() => {
            const state = controls.state();
            const duration = controls.timeline.duration();
            if (
                state.isLive ||
                !state.canSeek ||
                !controls.capabilities().seek ||
                duration <= 0
            ) {
                return null;
            }
            const left = duration - Math.max(0, controls.timeline.value());
            return left > 0 ? left : null;
        }),
        speed: computed(() => controls.state().playbackSpeed),
        locale,
        // Read late: the controls set it after their end time.
        shown: computed(() => controls.controlsAreVisible()),
    };
}
