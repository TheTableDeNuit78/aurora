import {
    DestroyRef,
    InjectionToken,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { formatTime } from './controls-format.utils';
import {
    INTRO_MAX_SECONDS,
    INTRO_MIN_SECONDS,
    INTRO_REWATCH_SECONDS,
    type IntroError,
    type IntroMemoryStore,
    type PlayerIntro,
    inIntro,
    introError,
    introFromChapters,
    introSeasonKey,
    localIntroMemoryStore,
} from './controls-intro-rules';
import { PLAYER_TITLE_SOURCE, sessionKeyParts } from './controls-title-memory';
import type {
    PlayerControlsState,
    PlayerTimelineSegment,
} from './player-controls.model';

export * from './controls-intro-rules';

/**
 * « Passer le générique tout seul », from the settings (checked by default,
 * like the old player's). Absent, the controls skip a known opening.
 */
export const PLAYER_INTRO_AUTO_SKIP = new InjectionToken<Signal<boolean>>(
    'PLAYER_INTRO_AUTO_SKIP'
);

export interface ControlsIntroDeps {
    readonly state: Signal<PlayerControlsState>;
    /** Chapters; an opening chapter is skipped like a marked one. */
    readonly segments: Signal<readonly PlayerTimelineSegment[] | null>;
    readonly canSeek: Signal<boolean>;
    /** The settings panel covers the button's corner; it yields while open. */
    readonly settingsOpen: Signal<boolean>;
    readonly seekTo: (seconds: number) => void;
}

/** What the player controls give their opening. */
export interface IntroControls {
    readonly state: Signal<PlayerControlsState>;
    readonly timelineSegments: Signal<readonly PlayerTimelineSegment[] | null>;
    readonly canSeek: Signal<boolean>;
    readonly settings: { readonly isOpen: Signal<boolean> };
    controller(): { readonly commands: { seekTo(seconds: number): void } };
}

/**
 * The opening of the player controls, which pass themselves while their
 * fields are still being set: each member is read when it is used.
 */
export function introOf(controls: IntroControls): ControlsIntroDeps {
    return {
        state: computed(() => controls.state()),
        segments: computed(() => controls.timelineSegments()),
        canSeek: computed(() => controls.canSeek()),
        settingsOpen: computed(() => controls.settings.isOpen()),
        seekTo: (seconds) => controls.controller().commands.seekTo(seconds),
    };
}

/** Tests pass these; the controls read them from the player view. */
export interface ControlsIntroOptions {
    readonly sessionKey?: Signal<string | null>;
    readonly autoSkip?: Signal<boolean>;
    readonly store?: IntroMemoryStore;
}

/** What the « Générique » menu says, as a translation key and its values. */
export interface IntroNote {
    readonly key: string;
    readonly params: Readonly<Record<string, string | number>>;
}

type IntroMessage = IntroError | 'saved' | 'forgotten';

const ERROR_KEYS: Readonly<Record<IntroError, string>> = {
    unreadable: 'EMBEDDED_MPV.PLAYER.INTRO_ERROR_UNREADABLE',
    endBeforeStart: 'EMBEDDED_MPV.PLAYER.INTRO_ERROR_END_BEFORE_START',
    tooShort: 'EMBEDDED_MPV.PLAYER.INTRO_ERROR_TOO_SHORT',
    tooLong: 'EMBEDDED_MPV.PLAYER.INTRO_ERROR_TOO_LONG',
};

/**
 * Idea 16, « Passer le générique »: the opening of a series, marked once for
 * its season (or named by the file's chapters), is skipped with one click —
 * or by itself, when the setting says so (checked by default), once per
 * playback and never while paused, so it can be marked; « Revoir le
 * générique » then stays 8 s. The « Générique » menu of the settings panel
 * marks its start and end on any episode of the season, or forgets it.
 */
export class ControlsIntro {
    private readonly sessionKey: Signal<string | null>;
    private readonly autoSkip: Signal<boolean>;
    private readonly store: IntroMemoryStore;
    /** Bumped when a mark is written or forgotten: the store is re-read. */
    private readonly version = signal(0);
    /** The opening skipped in this playback (`key#start-end`). */
    private readonly skipped = signal<string | null>(null);
    private rewatchTimer: ReturnType<typeof setTimeout> | null = null;

    /** The opening skipped by itself, while « Revoir » is offered. */
    readonly rewatch = signal<PlayerIntro | null>(null);
    /** The start the viewer noted, waiting for the end. */
    readonly noted = signal<number | null>(null);
    private readonly message = signal<IntroMessage | null>(null);

    constructor(
        private readonly deps: ControlsIntroDeps,
        options: ControlsIntroOptions = {}
    ) {
        this.store = options.store ?? localIntroMemoryStore();
        this.autoSkip =
            options.autoSkip ??
            inject(PLAYER_INTRO_AUTO_SKIP, { optional: true }) ??
            signal(true).asReadonly();
        this.sessionKey =
            options.sessionKey ??
            inject(PLAYER_TITLE_SOURCE, { optional: true })
                ?.playbackSessionKey ??
            computed(() => null);
        inject(DestroyRef).onDestroy(() => this.clearRewatch());
        effect(() => {
            this.sessionKey();
            // Another title: nothing skipped, noted or offered yet.
            untracked(() => {
                this.skipped.set(null);
                this.noted.set(null);
                this.message.set(null);
                this.clearRewatch();
            });
        });
        effect(() => this.skipByItself());
    }

    /** The season this episode belongs to; null outside a known season. */
    readonly seasonKey = computed(() => introSeasonKey(this.sessionKey()));

    private readonly season = computed(() => {
        const key = this.sessionKey();
        return (key && sessionKeyParts(key)?.[4]) || '';
    });

    readonly marked = computed<PlayerIntro | null>(() => {
        this.version();
        const key = this.seasonKey();
        return key ? this.store.read(key) : null;
    });

    readonly chapter = computed<PlayerIntro | null>(() => {
        const key = this.sessionKey();
        if (!key || sessionKeyParts(key)?.[0] !== 'episode') {
            return null;
        }
        return introFromChapters(
            this.deps.segments(),
            this.deps.state().durationSeconds
        );
    });

    /** The marked opening wins over the chapter. */
    readonly intro = computed(() => this.marked() ?? this.chapter());

    private readonly introId = computed(() => {
        const intro = this.intro();
        const key = this.sessionKey();
        return intro && key ? `${key}#${intro.start}-${intro.end}` : null;
    });

    private readonly position = computed(() =>
        Math.max(0, this.deps.state().positionSeconds)
    );

    private readonly seekable = computed(
        () => !this.deps.state().isLive && this.deps.canSeek()
    );

    /** About to be skipped by itself: no button for a blink. */
    private readonly skipsByItself = computed(
        () =>
            this.autoSkip() &&
            this.deps.state().status === 'playing' &&
            this.skipped() !== this.introId()
    );

    readonly showSkip = computed(
        () =>
            this.seekable() &&
            !this.deps.settingsOpen() &&
            inIntro(this.intro(), this.position()) &&
            !this.skipsByItself()
    );

    readonly showRewatch = computed(
        () =>
            this.rewatch() !== null &&
            this.seekable() &&
            !this.deps.settingsOpen() &&
            !inIntro(this.intro(), this.position())
    );

    /** The « Générique » menu: an episode of a known season. */
    readonly menuAvailable = computed(
        () => this.seasonKey() !== null && this.seekable()
    );

    /** Where the menu's buttons would note the start or the end. */
    readonly here = computed(() => formatTime(Math.round(this.position())));

    readonly note = computed((): IntroNote => {
        const season = this.season();
        const message = this.message();
        if (message === 'saved' || message === 'forgotten') {
            return {
                key: `EMBEDDED_MPV.PLAYER.INTRO_${message.toUpperCase()}`,
                params: { season },
            };
        }
        if (message) {
            return {
                key: ERROR_KEYS[message],
                params: {
                    seconds: INTRO_MIN_SECONDS,
                    minutes: INTRO_MAX_SECONDS / 60,
                },
            };
        }
        const noted = this.noted();
        if (noted !== null) {
            return {
                key: 'EMBEDDED_MPV.PLAYER.INTRO_STARTED',
                params: { time: formatTime(noted) },
            };
        }
        const span = (intro: PlayerIntro) => ({
            season,
            start: formatTime(intro.start),
            end: formatTime(intro.end),
        });
        const marked = this.marked();
        if (marked) {
            return {
                key: 'EMBEDDED_MPV.PLAYER.INTRO_MARKED',
                params: span(marked),
            };
        }
        const chapter = this.chapter();
        if (chapter) {
            return {
                key: 'EMBEDDED_MPV.PLAYER.INTRO_CHAPTER',
                params: span(chapter),
            };
        }
        return { key: 'EMBEDDED_MPV.PLAYER.INTRO_HINT', params: { season } };
    });

    skip(): void {
        const intro = this.intro();
        if (!intro) {
            return;
        }
        this.skipped.set(this.introId());
        this.deps.seekTo(intro.end);
    }

    rewatchNow(): void {
        const intro = this.rewatch();
        if (!intro) {
            return;
        }
        this.clearRewatch();
        this.deps.seekTo(intro.start);
    }

    noteStart(): void {
        this.message.set(null);
        this.noted.set(Math.round(this.position()));
    }

    noteEnd(): void {
        const start = this.noted();
        const key = this.seasonKey();
        if (start === null || !key) {
            return;
        }
        const end = Math.round(this.position());
        const error = introError(start, end);
        if (error) {
            this.message.set(error);
            return;
        }
        this.store.write(key, { start, end });
        this.noted.set(null);
        this.version.update((value) => value + 1);
        // Just marked here: playing on does not jump back past it.
        this.skipped.set(this.introId());
        this.message.set('saved');
    }

    cancel(): void {
        this.noted.set(null);
        this.message.set(null);
    }

    forget(): void {
        const key = this.seasonKey();
        if (!key) {
            return;
        }
        this.store.forget(key);
        this.noted.set(null);
        this.version.update((value) => value + 1);
        this.message.set('forgotten');
    }

    /** In the opening, playing, setting on, not yet skipped: past it. */
    private skipByItself(): void {
        const intro = this.intro();
        const id = this.introId();
        if (
            !intro ||
            !id ||
            !this.skipsByItself() ||
            !this.seekable() ||
            !inIntro(intro, this.position())
        ) {
            return;
        }
        untracked(() => {
            this.skipped.set(id);
            this.deps.seekTo(intro.end);
            this.offerRewatch(intro);
        });
    }

    private offerRewatch(intro: PlayerIntro): void {
        this.clearRewatch();
        this.rewatch.set(intro);
        this.rewatchTimer = setTimeout(
            () => this.clearRewatch(),
            INTRO_REWATCH_SECONDS * 1000
        );
    }

    private clearRewatch(): void {
        if (this.rewatchTimer !== null) {
            clearTimeout(this.rewatchTimer);
            this.rewatchTimer = null;
        }
        this.rewatch.set(null);
    }
}
