import type { Page } from '@playwright/test';

/**
 * Renderer-side probe for the performance journeys.
 *
 * J1 "Launch to usable" starts at document start: the probe is injected from
 * the test side through `addInitScript` while the journey gate
 * (`journey-renderer-gate.cjs`) parks the window on `about:blank`, so it runs
 * before any renderer script and never touches production code. Journeys that
 * start with a click (J2 "Open a source") pass `startClick`: the probe is
 * evaluated in the loaded document, arms a capture-phase `click` listener on
 * `window` (which runs before any listener of the app) and starts counting at
 * the first click inside `startClick.selector`. It counts DOM mutations,
 * layout shifts and long tasks until the journey's terminal condition and
 * then emits one JSON blob under `options.stateKey`. With `options.settle`
 * (J1) it keeps summing layout shifts after the first card until the page
 * has settled, for shifts such as collapsing skeletons that land later, and
 * with `options.idle` it then counts what the untouched page does for a
 * fixed window. With `options.media` (J3 "Playback") the terminal condition
 * is a media event (`playing`) on an element matching `cardSelector` instead
 * of that element becoming visible.
 *
 * Change-detection ticks are read from the counter that only the
 * `electron-performance` build of `apps/web` installs
 * (`apps/web/src/environments/change-detection-tick-counter.ts`) under
 * `options.cdTickCounterKey`. The probe takes differences of that running
 * total at the journey's boundaries; a build without the counter fails the
 * iteration in the journey record.
 *
 * IPC invocations are not counted here: the bridge object exposed by
 * `contextBridge` is frozen, so the probe cannot wrap it. Instead the probe
 * fires one sentinel bridge call at the terminal moment (and, for a click
 * start, one start sentinel before the app sees the click); the main-process
 * capture (`journey-main-ipc-capture.ts`) counts the preload's renderer-API
 * trace events received between the two. Renderer-to-main IPC is ordered, so
 * the count is exact regardless of clock skew.
 */
export const JOURNEY_PROBE_STATE_KEY = '__iptvnatorJourneyProbe';
export const JOURNEY_PROBE_SCHEMA_VERSION = 1;
export const JOURNEY_IPC_SENTINEL_ID = '__iptvnator-journey-sentinel__';
export const JOURNEY_OPEN_SOURCE_PROBE_STATE_KEY =
    '__iptvnatorJourneyOpenSourceProbe';
export const JOURNEY_OPEN_SOURCE_START_SENTINEL_ID =
    '__iptvnator-journey-open-source-start__';
export const JOURNEY_OPEN_SOURCE_END_SENTINEL_ID =
    '__iptvnator-journey-open-source-end__';
export const JOURNEY_PLAYBACK_PROBE_STATE_KEY =
    '__iptvnatorJourneyPlaybackProbe';
export const JOURNEY_PLAYBACK_START_SENTINEL_ID =
    '__iptvnator-journey-playback-start__';
export const JOURNEY_PLAYBACK_END_SENTINEL_ID =
    '__iptvnator-journey-playback-end__';
/**
 * A live channel in the Xtream live layout: its row, or its tile while a
 * category shows its tiles. Since C63 A (Hugo, 18 Nov 2026 at 12:55) a
 * category opens on tiles and the rows only come once a channel plays, so J3
 * clicks a tile; playback journeys measured before 19 Nov 2026 at 19:45
 * (3fffcc0fa) started on a row and do not compare as is.
 */
export const JOURNEY_PLAYBACK_START_SELECTOR =
    'app-live-stream-layout [data-test-id="channel-item"], app-live-stream-layout mat-card.grid-card--tile';
/** The HTML5 player's video element inside the web player view. */
export const JOURNEY_PLAYBACK_VIDEO_SELECTOR = 'app-web-player-view video';
/**
 * The bar tab of an account's section (Movies, Series, Live TV): J2 makes
 * the Xtream portal active on « Comptes », then clicks the tab of its first
 * section. The dashboard no longer has a sources rail (Hugo, 17 Nov 2026 at
 * 21:13: « dans accueil ne jamais montre les sources recement »), and since
 * S2-6 (cfb651429, C167 b, 29 Nov 2026) Sources with an account is the
 * mock-up's poster alone: the portal's row J2 clicked there until then is
 * gone. Only the account's tabs match, not the bar's other ones nor "More".
 */
export const JOURNEY_OPEN_SOURCE_START_SELECTOR = ['movies', 'series', 'live']
    .map((key) => `nav.rail-scroller a.bar-tab[data-test-id="bar-tab-${key}"]`)
    .join(', ');
/**
 * J1's first card: the dashboard's hero slide or the first card of any of
 * its rails, now that the sources rail J1 used to end on is gone (launches
 * measured before 17 Nov 2026 ended on that rail and do not compare as is).
 * A source row still ends the journey for a profile that opens on Sources.
 */
export const JOURNEY_LAUNCH_FIRST_CARD_SELECTOR =
    '[data-test-id="dashboard-hero-slide"], [data-test-id$="-rail-card"], app-source-row';
/**
 * Bridge method used for the sentinels. The preload emits the trace event
 * before it forwards the call, and `SOURCE_HEALTH_CANCEL` only looks the id
 * up in an in-memory map in the main process, so a marker call never
 * reaches the database worker, the disk or the network and cannot queue
 * ahead of the work being measured.
 */
export const JOURNEY_IPC_SENTINEL_METHOD = 'cancelSourceProbe';

export interface JourneyRendererProbeStartClick {
    /** The journey starts at the first click inside this selector. */
    readonly selector: string;
    /** Id of the start sentinel sent before the app handles the click. */
    readonly sentinelId: string;
}

/**
 * J1's settle window after the first card: it ends once nothing under
 * `rootSelector` has mutated for `quietMs`, or `capMs` after the first-card
 * cutoff, whichever comes first. See docs/architecture/performance-journeys.md.
 */
export interface JourneyRendererProbeSettleOptions {
    readonly capMs: number;
    readonly quietMs: number;
    /** Falls back to the document element when nothing matches. */
    readonly rootSelector: string;
}

/**
 * A journey that ends on a media event rather than on visibility (J3). The
 * first `endEvent` after the start on an element matching `cardSelector`
 * is the terminal moment; the first of each `phaseEvents` after the start
 * is recorded under `media.phases`.
 */
export interface JourneyRendererProbeMediaOptions {
    readonly endEvent: string;
    readonly phaseEvents: readonly string[];
}

/**
 * Longer than any pause between two parts of a launch: the showcase's poster,
 * decoded apart, landed 0.9 s after the change before it (23 Dec 2026), and
 * with 500 ms it was counted at rest. Well under the showcase's own 6 s turn.
 */
export const JOURNEY_SETTLE_QUIET_MS = 1_500;
export const JOURNEY_SETTLE_CAP_MS = 3_000;
/** The workspace shell's content pane; the rail and header stay outside. */
export const JOURNEY_SETTLE_ROOT_SELECTOR = 'main.workspace-content';

/**
 * Global the electron-performance build's tick counter lives under; the
 * build-config spec checks it against
 * `CHANGE_DETECTION_TICK_COUNTER_KEY` in apps/web.
 */
export const JOURNEY_CD_TICK_COUNTER_KEY = '__iptvnatorCdTicks';

/**
 * J1's idle window: it opens at the settle point and counts what the page
 * does, with no input, for `durationMs`. See performance-journeys.md.
 */
export interface JourneyRendererProbeIdleOptions {
    readonly durationMs: number;
}

export const JOURNEY_IDLE_WINDOW_MS = 30_000;

/**
 * A moment after the first card (the `launch-large` journey's
 * "dashboard rails settled"): the first mutation batch after the terminal
 * batch in which every `requiredSelectors` entry matches a visible element
 * and nothing matches `absentSelectors`. The probe sends `sentinelId` when
 * it is reached, so the main process can sample its counters at that
 * arrival; a phase not reached `timeoutMs` after the first card is marked
 * `timeout` with the selectors still unmet, and the record refuses it.
 */
export interface JourneyRendererProbePhaseOptions {
    readonly absentSelectors: readonly string[];
    readonly name: string;
    readonly requiredSelectors: readonly string[];
    readonly sentinelId: string;
    readonly timeoutMs: number;
}

export interface JourneyRendererProbeOptions {
    /** Selector for the element whose visibility ends the journey. */
    readonly cardSelector: string;
    /** Global holding the build's change-detection tick counter. */
    readonly cdTickCounterKey: string;
    /** Further selectors that must each match a visible element as well. */
    readonly companionSelectors?: readonly string[];
    /** Absent: no idle window. Needs `settle`, which it follows. */
    readonly idle?: JourneyRendererProbeIdleOptions;
    readonly journey: string;
    /**
     * Diagnosis only (`withJourneyDiagnosis`): also observe the
     * `long-animation-frame` entries. Absent: no such observer, and the state
     * has no `longAnimationFrames`.
     */
    readonly longAnimationFrames?: boolean;
    /** Absent: the journey ends when `cardSelector` becomes visible. */
    readonly media?: JourneyRendererProbeMediaOptions;
    /** Moments after the first card to stamp; absent: none. */
    readonly phases?: readonly JourneyRendererProbePhaseOptions[];
    /** Pathname fragment the terminal route must contain. */
    readonly routeFragment: string;
    readonly sentinelId: string;
    /** Absent: no settle window, the probe ends at the first-card cutoff. */
    readonly settle?: JourneyRendererProbeSettleOptions;
    readonly sentinelMethod: string;
    /** Element id of the inline splash that must be gone at the end. */
    readonly splashId: string;
    /** Absent: the journey starts at document start (J1). */
    readonly startClick?: JourneyRendererProbeStartClick;
    readonly stateKey: string;
}

export interface JourneyRendererProbeCounters {
    /**
     * `ApplicationRef` ticks from the journey's start until the terminal
     * batch. Null when the build has no tick counter.
     */
    changeDetectionTicks: number | null;
    domMutations: number;
    /** Shifts with `hadRecentInput === false` (the CLS definition). */
    layoutShiftScore: number;
    /**
     * The same filter from the journey's start until the settle point. Zero
     * while `settle.status` is `pending` or `disabled`.
     */
    layoutShiftScoreSettled: number;
    longTasks: number;
    /**
     * Shifts with `hadRecentInput === true`. Zero for J1, which has no
     * input; a click-started journey runs inside the 500 ms input window.
     */
    recentInputLayoutShiftScore: number;
}

/** A shift counted in `layoutShiftScore` or `recentInputLayoutShiftScore`. */
export interface JourneyRendererProbeShift {
    readonly hadRecentInput: boolean;
    /** Entry start minus the journey start (navigation start for J1). */
    readonly sinceStartMs: number;
    /** `tag.class[data-test-id]` and the move of each source. */
    readonly sources: JourneyRendererProbeLateShift['sources'];
    readonly value: number;
}

export interface JourneyRendererProbeLateShift {
    /** Entry start minus the first-card terminal epoch. */
    readonly afterFirstCardMs: number;
    /** `tag.class[data-test-id]` and the move of each source. */
    readonly sources: readonly {
        readonly deltaHeight: number;
        readonly deltaWidth: number;
        readonly deltaX: number;
        readonly deltaY: number;
        readonly node: string;
    }[];
    readonly value: number;
}

/**
 * A script over 5 ms inside a long animation frame. The source is the
 * script's entry point (the listener or callback), not the slow function it
 * calls; a worker's script is never attributed.
 */
export interface JourneyRendererProbeFrameScript {
    readonly durationMs: number;
    /** Style and layout the script forced while it ran (thrashing). */
    readonly forcedStyleAndLayoutMs: number;
    /** `BUTTON.onclick`, `Window.requestAnimationFrame`, `Response.json.then`… */
    readonly invoker: string;
    /** `event-listener`, `user-callback`, `resolve-promise`, `module-script`… */
    readonly invokerType: string;
    /** Synchronous pauses (alert, synchronous XHR). */
    readonly pauseMs: number;
    readonly sinceFrameStartMs: number;
    /** -1 when unknown. */
    readonly sourceCharPosition: number;
    readonly sourceFile: string;
    readonly sourceFunctionName: string;
}

/** A `long-animation-frame` entry (over 50 ms) inside the journey's window. */
export interface JourneyRendererProbeLongAnimationFrame {
    /** Time it would block input: each task over 50 ms, minus 50 ms. */
    readonly blockingDurationMs: number;
    readonly durationMs: number;
    /** The frame's first UI event since the journey's start; null without. */
    readonly firstUIEventSinceStartMs: number | null;
    /** rAF callbacks, observers, style and layout; 0 when it did not render. */
    readonly renderMs: number;
    readonly scriptCount: number;
    /** Its scripts over 5 ms, longest first, at most 5. */
    readonly scripts: readonly JourneyRendererProbeFrameScript[];
    /** Entry start minus the journey start (navigation start for J1). */
    readonly sinceStartMs: number;
    readonly styleAndLayoutMs: number;
    /** Before the rendering: tasks and their scripts. */
    readonly workMs: number;
}

export interface JourneyRendererProbeLongAnimationFrames {
    /** Every frame counted, like `counters.longTasks`; `frames` keeps 20. */
    count: number;
    readonly frames: JourneyRendererProbeLongAnimationFrame[];
    /**
     * False when the renderer does not support the entry type: nothing was
     * observed, which never means "no long frame".
     */
    observed: boolean;
}

export interface JourneyRendererProbeState {
    readonly capabilities: {
        changeDetectionTicks:
            'counted' | 'pending' | 'unavailable-counter-missing';
        layoutShift: boolean;
        longTask: boolean;
        observedTarget: 'document' | 'documentElement';
    };
    readonly counters: JourneyRendererProbeCounters;
    /**
     * Evidence only, never a counter: the records counted in
     * `counters.domMutations`, by 50 ms slice since the journey's start
     * (`"0"`, `"50"`…; navigation start for J1), each slice by
     * `<host> <record type>` — the host is the record target's nearest
     * component (the target itself or its first ancestor whose tag has a
     * dash), `document` without one, `detached` once it left the page — so a
     * count that moves with the machine's load names the component and the
     * moment that move it (J3, window 5, 27 Nov 2026). The probe always
     * sets it; optional so a hand-built state of an older shape (the record
     * specs) still types.
     */
    readonly domMutationSlices?: Record<string, Record<string, number>>;
    final: boolean;
    firstCardPaintEpochMs: number | null;
    /** The idle window after the settle point (J1). */
    idle: {
        /** Mutation records in the whole document during the window. */
        domMutations: number;
        endEpochMs: number | null;
        startEpochMs: number | null;
        status: 'disabled' | 'done' | 'pending';
        /** Ticks during the window; null without a tick counter. */
        ticks: number | null;
        /**
         * Diagnosis only: the window's first 20 ticks. The probe always sets
         * it; optional for the same reason as `domMutationSlices`.
         */
        readonly tickTrace?: readonly JourneyRendererProbeIdleTick[];
    };
    readonly installed: {
        readonly bridgePresent: boolean;
        readonly documentElementPresent: boolean;
        readonly epochMs: number;
        readonly readyState: string;
        readonly scriptCount: number;
    };
    readonly invalidReasons: string[];
    readonly journey: string;
    /**
     * Diagnosis only, with `options.longAnimationFrames`; absent otherwise.
     * Never a counter: what made a frame long, script by script.
     */
    readonly longAnimationFrames?: JourneyRendererProbeLongAnimationFrames;
    readonly longTaskDurationsMs: number[];
    /** Media-terminated journeys only; null otherwise. */
    readonly media: {
        /** At the terminal event, the element it fired on. */
        element: {
            readonly currentSrcScheme: string;
            readonly currentTime: number;
            readonly paused: boolean;
            readonly readyState: number;
            readonly videoHeight: number;
            readonly videoWidth: number;
        } | null;
        /** Event type → epoch of its first occurrence after the start. */
        readonly phases: Record<string, number>;
    } | null;
    navigation: {
        readonly domContentLoadedEpochMs: number;
        readonly loadEventEndEpochMs: number;
    } | null;
    /** One entry per `options.phases` item, by name; empty without any. */
    readonly phases: Record<string, JourneyRendererProbePhaseState>;
    /** Click-started journeys: activity before the click, for settling. */
    readonly preStart: {
        domMutations: number;
        lastMutationEpochMs: number | null;
    };
    readonly schemaVersion: number;
    sentinel: {
        readonly epochMs: number | null;
        readonly status: 'bridge-missing' | 'failed' | 'not-sent' | 'sent';
    };
    /** Every shift counted until the cutoff; `shifts` keeps the first 20. */
    shiftCount: number;
    /**
     * The first 20 shifts counted until the cutoff, with the nodes that
     * moved, so a layout-shift score can be traced to its components.
     */
    shifts: JourneyRendererProbeShift[];
    /** `final` freezes the first-card counters; the settle window ends later. */
    settle: {
        /** Mutation records under the settle root after the cutoff. */
        domMutations: number;
        epochMs: number | null;
        lastMutationEpochMs: number | null;
        /**
         * Counted shifts after the first-card cutoff, at most 20, with the
         * nodes that moved, so a late shift can be traced to its component.
         */
        lateShifts: JourneyRendererProbeLateShift[];
        observedTarget: 'documentElement' | 'root' | null;
        status: 'cap' | 'disabled' | 'pending' | 'quiet';
    };
    start: {
        /** `min(event.timeStamp, listener time)` as epoch milliseconds. */
        readonly epochMs: number;
        readonly listenerEpochMs: number;
        readonly pathname: string;
        readonly sentinelStatus: 'bridge-missing' | 'failed' | 'sent';
        readonly targetTag: string;
        readonly targetTestId: string | null;
    } | null;
    terminal: {
        readonly cardCount: number;
        readonly cardTag: string;
        readonly cardTestId: string | null;
        readonly companionCounts: readonly number[];
        readonly epochMs: number;
        readonly pathname: string;
    } | null;
}

/** One tick of the idle window: when it came, and what it changed. */
export interface JourneyRendererProbeIdleTick {
    /**
     * `<host> <record type>` of the first mutation batch after the tick, as
     * in `domMutationSlices`; empty when nothing changed before the next one.
     */
    readonly hosts: string[];
    /** From the tick to that batch: a long delay means it is not the tick's. */
    hostsAfterMs: number | null;
    readonly sinceIdleStartMs: number;
    readonly sinceStartMs: number;
}

export interface JourneyRendererProbePhaseState {
    /** Milliseconds from the terminal epoch; null until reached. */
    afterFirstCardMs: number | null;
    /** Mutation records from the terminal batch until the phase. */
    domMutations: number;
    epochMs: number | null;
    /** Selectors still unmet when the phase timed out. */
    missing: string[];
    sentinelStatus: 'bridge-missing' | 'failed' | 'not-sent' | 'sent';
    status: 'pending' | 'reached' | 'timeout';
}

/**
 * Page-side script. It must stay self-contained: Playwright serializes it
 * with `toString()`, so it may only use its argument and browser globals.
 */
export function journeyRendererProbeScript(
    options: JourneyRendererProbeOptions
): void {
    const target = globalThis as unknown as Record<string, unknown>;
    if (target[options.stateKey] !== undefined) {
        return;
    }
    const epoch = (): number => performance.timeOrigin + performance.now();
    const startClick = options.startClick ?? null;
    const mediaOptions = options.media ?? null;
    const settleOptions = options.settle ?? null;
    const idleOptions = options.idle ?? null;
    const phaseOptions = options.phases ?? [];
    const companionSelectors = options.companionSelectors ?? [];
    const bridge = target['electron'] as Record<string, unknown> | undefined;
    const domMutationSlices: Record<string, Record<string, number>> = {};
    const idleTicks: JourneyRendererProbeIdleTick[] = [];
    const state: JourneyRendererProbeState = {
        capabilities: {
            changeDetectionTicks: 'pending',
            layoutShift: false,
            longTask: false,
            observedTarget: document.documentElement
                ? 'documentElement'
                : 'document',
        },
        counters: {
            changeDetectionTicks: null,
            domMutations: 0,
            layoutShiftScore: 0,
            layoutShiftScoreSettled: 0,
            longTasks: 0,
            recentInputLayoutShiftScore: 0,
        },
        domMutationSlices,
        final: false,
        firstCardPaintEpochMs: null,
        idle: {
            domMutations: 0,
            endEpochMs: null,
            startEpochMs: null,
            status: idleOptions === null ? 'disabled' : 'pending',
            ticks: null,
            tickTrace: idleTicks,
        },
        installed: {
            bridgePresent: typeof bridge === 'object' && bridge !== null,
            documentElementPresent: document.documentElement !== null,
            epochMs: epoch(),
            readyState: document.readyState,
            scriptCount: document.scripts.length,
        },
        invalidReasons: [],
        journey: options.journey,
        ...(options.longAnimationFrames === true
            ? {
                  longAnimationFrames: {
                      count: 0,
                      frames: [],
                      observed: false,
                  },
              }
            : {}),
        longTaskDurationsMs: [],
        media: mediaOptions === null ? null : { element: null, phases: {} },
        navigation: null,
        phases: Object.fromEntries(
            phaseOptions.map((phase) => [
                phase.name,
                {
                    afterFirstCardMs: null,
                    domMutations: 0,
                    epochMs: null,
                    missing: [],
                    sentinelStatus: 'not-sent',
                    status: 'pending',
                },
            ])
        ),
        preStart: { domMutations: 0, lastMutationEpochMs: null },
        schemaVersion: 1,
        sentinel: { epochMs: null, status: 'not-sent' },
        shiftCount: 0,
        shifts: [],
        settle: {
            domMutations: 0,
            epochMs: null,
            lastMutationEpochMs: null,
            lateShifts: [],
            observedTarget: null,
            status: settleOptions === null ? 'disabled' : 'pending',
        },
        start: null,
        terminal: null,
    };
    target[options.stateKey] = state;
    // The build installs its counter while main.js evaluates, before
    // Angular bootstraps, so J1 starts from zero; a click start reads the
    // running total at the click.
    const readTicks = (): number | null => {
        const counter = target[options.cdTickCounterKey] as
            { count?: unknown } | undefined;
        return typeof counter?.count === 'number' ? counter.count : null;
    };
    let ticksAtStart: number | null = startClick === null ? 0 : null;
    if (
        startClick === null &&
        (state.installed.scriptCount > 0 ||
            state.installed.readyState !== 'loading')
    ) {
        state.invalidReasons.push('probe-installed-after-document-start');
    }
    if (mediaOptions !== null && startClick === null) {
        state.invalidReasons.push('media-terminal-needs-start-click');
    }
    // Performance entries before the journey's start belong to an earlier
    // journey (buffered entries included) and are dropped.
    let fromEpochMs =
        startClick === null
            ? Number.NEGATIVE_INFINITY
            : Number.POSITIVE_INFINITY;
    const inWindow = (entry: PerformanceEntry, untilEpochMs: number) => {
        const entryEpochMs = performance.timeOrigin + entry.startTime;
        return entryEpochMs >= fromEpochMs && entryEpochMs <= untilEpochMs;
    };
    // A task overlaps the window when it ends after the start. The main
    // thread runs one task at a time, so the only task that overlaps the
    // click is the one that dispatches it, which began before the event's
    // timestamp and must still count.
    const overlapsWindow = (entry: PerformanceEntry, untilEpochMs: number) => {
        const entryEpochMs = performance.timeOrigin + entry.startTime;
        return (
            entryEpochMs + entry.duration >= fromEpochMs &&
            entryEpochMs <= untilEpochMs
        );
    };

    const acceptLayoutShift = (
        entries: readonly PerformanceEntry[],
        untilEpochMs: number
    ): void => {
        for (const entry of entries) {
            const shift = entry as PerformanceEntry & {
                hadRecentInput?: boolean;
                sources?: readonly LateShiftSource[];
                value?: number;
            };
            if (
                typeof shift.value !== 'number' ||
                !inWindow(entry, untilEpochMs)
            ) {
                continue;
            }
            state.shiftCount += 1;
            if (state.shifts.length < 20) {
                state.shifts.push({
                    hadRecentInput: shift.hadRecentInput === true,
                    sinceStartMs:
                        performance.timeOrigin +
                        entry.startTime -
                        (state.start?.epochMs ?? performance.timeOrigin),
                    sources: (shift.sources ?? []).map(describeSource),
                    value: shift.value,
                });
            }
            if (shift.hadRecentInput === true) {
                state.counters.recentInputLayoutShiftScore += shift.value;
                continue;
            }
            state.counters.layoutShiftScore += shift.value;
        }
    };
    const acceptLongTasks = (
        entries: readonly PerformanceEntry[],
        untilEpochMs: number
    ): void => {
        for (const entry of entries) {
            if (entry.duration <= 50 || !overlapsWindow(entry, untilEpochMs)) {
                continue;
            }
            state.counters.longTasks += 1;
            state.longTaskDurationsMs.push(entry.duration);
        }
    };
    type FrameScript = PerformanceEntry & {
        forcedStyleAndLayoutDuration?: number;
        invoker?: string;
        invokerType?: string;
        pauseDuration?: number;
        sourceCharPosition?: number;
        sourceFunctionName?: string;
        sourceURL?: string;
    };
    type AnimationFrame = PerformanceEntry & {
        blockingDuration?: number;
        firstUIEventTimestamp?: number;
        renderStart?: number;
        scripts?: readonly FrameScript[];
        styleAndLayoutStart?: number;
    };
    const tenth = (ms: number): number => Math.round(ms * 10) / 10;
    // The file name finds a chunk of the build; the whole URL would carry
    // the machine's paths into the evidence.
    const fileOf = (url: string): string => url.slice(url.lastIndexOf('/') + 1);
    // The frame timings as the LoAF article splits them: work before the
    // rendering, the rendering, and its style and layout.
    const describeFrame = (
        entry: PerformanceEntry
    ): JourneyRendererProbeLongAnimationFrame => {
        const frame = entry as AnimationFrame;
        const endMs = frame.startTime + frame.duration;
        const renderStart = frame.renderStart ?? 0;
        const styleAndLayoutStart = frame.styleAndLayoutStart ?? 0;
        const firstUIEvent = frame.firstUIEventTimestamp ?? 0;
        const journeyStartMs =
            (state.start?.epochMs ?? performance.timeOrigin) -
            performance.timeOrigin;
        const scripts = [...(frame.scripts ?? [])];
        return {
            blockingDurationMs: tenth(frame.blockingDuration ?? 0),
            durationMs: tenth(frame.duration),
            firstUIEventSinceStartMs:
                firstUIEvent > 0 ? tenth(firstUIEvent - journeyStartMs) : null,
            renderMs: tenth(renderStart > 0 ? endMs - renderStart : 0),
            scriptCount: scripts.length,
            scripts: scripts
                .sort((a, b) => b.duration - a.duration)
                .slice(0, 5)
                .map((script) => ({
                    durationMs: tenth(script.duration),
                    forcedStyleAndLayoutMs: tenth(
                        script.forcedStyleAndLayoutDuration ?? 0
                    ),
                    invoker: script.invoker ?? '',
                    invokerType: script.invokerType ?? '',
                    pauseMs: tenth(script.pauseDuration ?? 0),
                    sinceFrameStartMs: tenth(
                        script.startTime - frame.startTime
                    ),
                    sourceCharPosition: script.sourceCharPosition ?? -1,
                    sourceFile: fileOf(script.sourceURL ?? ''),
                    sourceFunctionName: script.sourceFunctionName ?? '',
                })),
            sinceStartMs: tenth(frame.startTime - journeyStartMs),
            styleAndLayoutMs: tenth(
                styleAndLayoutStart > 0 ? endMs - styleAndLayoutStart : 0
            ),
            workMs: tenth(
                renderStart > 0 ? renderStart - frame.startTime : frame.duration
            ),
        };
    };
    // The same window as the long tasks: a frame counts when it overlaps it.
    const acceptLongAnimationFrames = (
        entries: readonly PerformanceEntry[],
        untilEpochMs: number
    ): void => {
        const frames = state.longAnimationFrames;
        if (frames === undefined) return;
        for (const entry of entries) {
            if (!overlapsWindow(entry, untilEpochMs)) continue;
            frames.count += 1;
            if (frames.frames.length < 20) {
                frames.frames.push(describeFrame(entry));
            }
        }
    };
    // Entries delivered between the terminal batch and the post-paint
    // cutoff wait here so the cutoff applies to them as well.
    const pendingLayoutShifts: PerformanceEntry[] = [];
    const pendingLongTasks: PerformanceEntry[] = [];
    // Every layout shift delivered until the settle point, kept apart from
    // the first-card path so that counter stays exactly as it was; the
    // settle bound is applied once it is known.
    const settleLayoutShifts: PerformanceEntry[] = [];
    const collectSettleShifts = (entries: readonly PerformanceEntry[]) => {
        if (state.settle.status === 'pending') {
            settleLayoutShifts.push(...entries);
        }
    };
    const observe = (
        type: string,
        accept: (entries: readonly PerformanceEntry[], until: number) => void,
        pending: PerformanceEntry[],
        collect: ((entries: readonly PerformanceEntry[]) => void) | null
    ): PerformanceObserver | null => {
        try {
            const observer = new PerformanceObserver((list) => {
                collect?.(list.getEntries());
                if (state.final) return;
                if (state.terminal !== null) {
                    pending.push(...list.getEntries());
                    return;
                }
                accept(list.getEntries(), Number.POSITIVE_INFINITY);
            });
            observer.observe({ type, buffered: true });
            return observer;
        } catch {
            return null;
        }
    };
    const layoutShiftObserver = observe(
        'layout-shift',
        acceptLayoutShift,
        pendingLayoutShifts,
        collectSettleShifts
    );
    const longTaskObserver = observe(
        'longtask',
        acceptLongTasks,
        pendingLongTasks,
        null
    );
    state.capabilities.layoutShift = layoutShiftObserver !== null;
    state.capabilities.longTask = longTaskObserver !== null;
    // Diagnosis only. Chromium only warns when asked for a type it does not
    // support, so the type is checked first: `observed` stays false rather
    // than reading as "no long frame".
    const pendingLongAnimationFrames: PerformanceEntry[] = [];
    const supportedEntryTypes = (
        target['PerformanceObserver'] as
            { supportedEntryTypes?: readonly string[] } | undefined
    )?.supportedEntryTypes;
    const longAnimationFrameObserver =
        state.longAnimationFrames !== undefined &&
        supportedEntryTypes?.includes('long-animation-frame') === true
            ? observe(
                  'long-animation-frame',
                  acceptLongAnimationFrames,
                  pendingLongAnimationFrames,
                  null
              )
            : null;
    if (state.longAnimationFrames !== undefined) {
        state.longAnimationFrames.observed =
            longAnimationFrameObserver !== null;
    }

    const endSettle = (status: 'cap' | 'quiet', untilEpochMs: number) => {
        if (layoutShiftObserver) {
            collectSettleShifts(layoutShiftObserver.takeRecords());
            layoutShiftObserver.disconnect();
        }
        let score = 0;
        for (const entry of settleLayoutShifts) {
            const shift = entry as PerformanceEntry & {
                hadRecentInput?: boolean;
                sources?: readonly LateShiftSource[];
                value?: number;
            };
            if (
                typeof shift.value !== 'number' ||
                shift.hadRecentInput === true ||
                !inWindow(entry, untilEpochMs)
            ) {
                continue;
            }
            score += shift.value;
            const entryEpochMs = performance.timeOrigin + entry.startTime;
            if (
                entryEpochMs > (state.firstCardPaintEpochMs ?? untilEpochMs) &&
                state.settle.lateShifts.length < 20
            ) {
                state.settle.lateShifts.push({
                    afterFirstCardMs:
                        entryEpochMs - (state.terminal?.epochMs ?? 0),
                    sources: (shift.sources ?? []).map(describeSource),
                    value: shift.value,
                });
            }
        }
        state.counters.layoutShiftScoreSettled = score;
        state.settle.epochMs = untilEpochMs;
        state.settle.status = status;
        if (idleOptions !== null) startIdle(idleOptions);
    };
    // Opens when the settle window closes, so startup work that is still
    // landing does not count as idle work. Nothing touches the page.
    const startIdle = (idle: JourneyRendererProbeIdleOptions): void => {
        let unnamedTick: JourneyRendererProbeIdleTick | null = null;
        const idleObserver = new MutationObserver((records) => {
            state.idle.domMutations += records.length;
            if (unnamedTick === null) return;
            unnamedTick.hostsAfterMs =
                epoch() - idleStartEpochMs - unnamedTick.sinceIdleStartMs;
            for (const record of records) {
                const host = `${hostOf(record.target)} ${record.type}`;
                if (!unnamedTick.hosts.includes(host)) {
                    unnamedTick.hosts.push(host);
                }
            }
            unnamedTick = null;
        });
        idleObserver.observe(document.documentElement ?? document, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
        });
        const startTicks = readTicks();
        const idleStartEpochMs = epoch();
        state.idle.startEpochMs = idleStartEpochMs;
        // The build adds one to a plain property: listening to that write
        // dates each tick without polling, which would keep the page awake.
        const counter = target[options.cdTickCounterKey] as object | undefined;
        const holdCount = (descriptor: PropertyDescriptor): void => {
            if (counter === undefined || startTicks === null) return;
            Object.defineProperty(counter, 'count', {
                configurable: true,
                enumerable: true,
                ...descriptor,
            });
        };
        let count = startTicks;
        holdCount({
            get: () => count,
            set: (next: number) => {
                count = next;
                if (idleTicks.length === 20) return;
                const sinceIdleStartMs = epoch() - idleStartEpochMs;
                unnamedTick = {
                    hosts: [],
                    hostsAfterMs: null,
                    sinceIdleStartMs,
                    sinceStartMs:
                        idleStartEpochMs +
                        sinceIdleStartMs -
                        (state.start?.epochMs ?? performance.timeOrigin),
                };
                idleTicks.push(unnamedTick);
            },
        });
        setTimeout(() => {
            const endTicks = readTicks();
            holdCount({ value: endTicks, writable: true });
            state.idle.domMutations += idleObserver.takeRecords().length;
            idleObserver.disconnect();
            state.idle.endEpochMs = epoch();
            state.idle.ticks =
                startTicks === null || endTicks === null
                    ? null
                    : endTicks - startTicks;
            state.idle.status = 'done';
        }, idle.durationMs);
    };
    type ShiftRect = { height: number; width?: number; x?: number; y: number };
    type LateShiftSource = {
        currentRect?: ShiftRect;
        node?: Node | null;
        previousRect?: ShiftRect;
    };
    const describeSource = (source: LateShiftSource) => {
        const node = source.node;
        let label = node ? node.nodeName.toLowerCase() : 'unknown';
        if (node instanceof Element) {
            const className = node.classList.item(0);
            // Component hosts such as `lib-dashboard-rail` carry the test
            // id on their first child.
            const testId =
                node.getAttribute('data-test-id') ??
                node.firstElementChild?.getAttribute('data-test-id');
            label += className ? `.${className}` : '';
            label += testId ? `[data-test-id="${testId}"]` : '';
        }
        const before = source.previousRect;
        const after = source.currentRect;
        const delta = (key: keyof ShiftRect) =>
            before && after ? (after[key] ?? 0) - (before[key] ?? 0) : 0;
        return {
            deltaHeight: delta('height'),
            deltaWidth: delta('width'),
            deltaX: delta('x'),
            deltaY: delta('y'),
            node: label,
        };
    };
    // Starts at the first-card cutoff. Every mutation record under the root
    // restarts the quiet timer; the cap timer never moves. A timer can run
    // late on a busy main thread, so the settle point is the deadline it was
    // scheduled for, never the moment it ran: a late timer must not let
    // shifts after the deadline into the counter.
    const startSettle = (settle: JourneyRendererProbeSettleOptions) => {
        const root = document.querySelector(settle.rootSelector);
        state.settle.observedTarget =
            root === null ? 'documentElement' : 'root';
        let quietTimer: ReturnType<typeof setTimeout> | undefined;
        let quietDeadlineEpochMs = Number.POSITIVE_INFINITY;
        const capDeadlineEpochMs = epoch() + settle.capMs;
        const capTimer = setTimeout(() => end('cap'), settle.capMs);
        const settleObserver = new MutationObserver((records) => {
            if (state.settle.status !== 'pending') return;
            state.settle.domMutations += records.length;
            state.settle.lastMutationEpochMs = epoch();
            armQuiet();
        });
        const end = (status: 'cap' | 'quiet'): void => {
            if (state.settle.status !== 'pending') return;
            clearTimeout(quietTimer);
            clearTimeout(capTimer);
            state.settle.domMutations += settleObserver.takeRecords().length;
            settleObserver.disconnect();
            const deadline =
                status === 'cap' ? capDeadlineEpochMs : quietDeadlineEpochMs;
            endSettle(status, Math.min(epoch(), deadline));
        };
        const armQuiet = (): void => {
            clearTimeout(quietTimer);
            quietDeadlineEpochMs = epoch() + settle.quietMs;
            quietTimer = setTimeout(() => end('quiet'), settle.quietMs);
        };
        settleObserver.observe(root ?? document.documentElement ?? document, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
        });
        armQuiet();
    };

    // A media journey's counters stop at the terminal event itself (the
    // task that dispatched it still overlaps and counts); the others count
    // until the post-paint cutoff.
    const finalize = (untilEpochMs: number): void => {
        const countUntilEpochMs =
            mediaOptions !== null && state.terminal !== null
                ? state.terminal.epochMs
                : untilEpochMs;
        if (layoutShiftObserver) {
            const records = layoutShiftObserver.takeRecords();
            collectSettleShifts(records);
            acceptLayoutShift(
                [...pendingLayoutShifts, ...records],
                countUntilEpochMs
            );
            if (settleOptions === null) layoutShiftObserver.disconnect();
        }
        if (longTaskObserver) {
            acceptLongTasks(
                [...pendingLongTasks, ...longTaskObserver.takeRecords()],
                countUntilEpochMs
            );
            longTaskObserver.disconnect();
        }
        if (longAnimationFrameObserver) {
            acceptLongAnimationFrames(
                [
                    ...pendingLongAnimationFrames,
                    ...longAnimationFrameObserver.takeRecords(),
                ],
                countUntilEpochMs
            );
            longAnimationFrameObserver.disconnect();
        }
        state.firstCardPaintEpochMs = untilEpochMs;
        state.final = true;
        if (settleOptions !== null) startSettle(settleOptions);
    };
    const callSentinel = (id: string): 'bridge-missing' | 'failed' | 'sent' => {
        const method = bridge?.[options.sentinelMethod];
        if (typeof method !== 'function') {
            return 'bridge-missing';
        }
        try {
            const result: unknown = method.call(bridge, id);
            void Promise.resolve(result).catch(() => undefined);
            return 'sent';
        } catch {
            return 'failed';
        }
    };
    const sendSentinel = (): void => {
        const status = callSentinel(options.sentinelId);
        state.sentinel = {
            epochMs: status === 'sent' ? epoch() : null,
            status,
        };
    };
    const isVisible = (element: Element | null): element is HTMLElement =>
        element instanceof HTMLElement && element.getClientRects().length > 0;
    const readNavigation = (): JourneyRendererProbeState['navigation'] => {
        if (typeof performance.getEntriesByType !== 'function') {
            return null;
        }
        const entry = performance.getEntriesByType('navigation')[0] as
            PerformanceNavigationTiming | undefined;
        if (!entry || entry.loadEventEnd <= 0) {
            return null;
        }
        return {
            domContentLoadedEpochMs:
                performance.timeOrigin + entry.domContentLoadedEventEnd,
            loadEventEndEpochMs: performance.timeOrigin + entry.loadEventEnd,
        };
    };

    const countPreStart = (count: number): void => {
        if (count === 0) return;
        state.preStart.domMutations += count;
        state.preStart.lastMutationEpochMs = epoch();
    };
    // `domMutationSlices`: the slice is the batch's delivery, a microtask
    // after its records, so a record can only land a slice late.
    const hostOf = (node: Node): string => {
        let element: Element | null =
            node instanceof Element ? node : node.parentElement;
        while (element !== null && !element.localName.includes('-')) {
            element = element.parentElement;
        }
        if (element !== null) return element.localName;
        return node.isConnected ? 'document' : 'detached';
    };
    const countSlices = (records: readonly MutationRecord[]): void => {
        if (records.length === 0) return;
        const fromMs = state.start?.epochMs ?? performance.timeOrigin;
        const slice = String(
            Math.max(0, Math.floor((epoch() - fromMs) / 50) * 50)
        );
        const hosts = (domMutationSlices[slice] ??= {});
        for (const record of records) {
            const key = `${hostOf(record.target)} ${record.type}`;
            hosts[key] = (hosts[key] ?? 0) + 1;
        }
    };
    const mutationObserver = new MutationObserver((records) => {
        if (state.terminal !== null) return;
        if (startClick !== null && state.start === null) {
            countPreStart(records.length);
            return;
        }
        state.counters.domMutations += records.length;
        countSlices(records);
        if (
            mediaOptions !== null ||
            !location.pathname.includes(options.routeFragment) ||
            document.getElementById(options.splashId) !== null
        ) {
            return;
        }
        const card = document.querySelector(options.cardSelector);
        if (!isVisible(card)) return;
        const companionCounts: number[] = [];
        for (const selector of companionSelectors) {
            if (!isVisible(document.querySelector(selector))) return;
            companionCounts.push(document.querySelectorAll(selector).length);
        }
        end(card, companionCounts, epoch());
    });
    // Phases are checked at the terminal batch itself and then on every
    // later mutation batch; the observer watches the whole document because
    // a rail or skeleton can land anywhere in the page.
    const unmetSelectors = (
        phase: JourneyRendererProbePhaseOptions
    ): string[] => [
        ...phase.requiredSelectors.filter(
            (selector) => !isVisible(document.querySelector(selector))
        ),
        ...phase.absentSelectors.filter(
            (selector) => document.querySelector(selector) !== null
        ),
    ];
    const watchPhases = (terminalEpochMs: number): void => {
        if (phaseOptions.length === 0) return;
        const timers = new Map<string, ReturnType<typeof setTimeout>>();
        let observer: MutationObserver | null = null;
        const settle = (): void => {
            if (
                phaseOptions.every(
                    (phase) => state.phases[phase.name]?.status !== 'pending'
                )
            ) {
                observer?.disconnect();
            }
        };
        // A phase met in the terminal batch itself is stamped with the
        // terminal epoch: nothing after the first card was waited for.
        const check = (records: number, at: number): void => {
            for (const phase of phaseOptions) {
                const entry = state.phases[phase.name];
                if (entry === undefined || entry.status !== 'pending') continue;
                entry.domMutations += records;
                if (unmetSelectors(phase).length > 0) continue;
                clearTimeout(timers.get(phase.name));
                entry.sentinelStatus = callSentinel(phase.sentinelId);
                entry.epochMs = at;
                entry.afterFirstCardMs = at - terminalEpochMs;
                entry.status = 'reached';
            }
            settle();
        };
        for (const phase of phaseOptions) {
            timers.set(
                phase.name,
                setTimeout(() => {
                    const entry = state.phases[phase.name];
                    if (entry === undefined || entry.status !== 'pending') {
                        return;
                    }
                    entry.missing = unmetSelectors(phase);
                    entry.status = 'timeout';
                    settle();
                }, phase.timeoutMs)
            );
        }
        observer = new MutationObserver((records) =>
            check(records.length, epoch())
        );
        observer.observe(document.documentElement ?? document, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
        });
        check(0, terminalEpochMs);
    };
    const end = (
        card: Element,
        companionCounts: number[],
        epochMs: number
    ): void => {
        state.terminal = {
            cardCount: document.querySelectorAll(options.cardSelector).length,
            cardTag: card.tagName.toLowerCase(),
            cardTestId: card.getAttribute('data-test-id'),
            companionCounts,
            epochMs,
            pathname: location.pathname,
        };
        mutationObserver.disconnect();
        sendSentinel();
        watchPhases(epochMs);
        if (startClick === null) {
            state.navigation = readNavigation();
            if (state.navigation === null) {
                state.invalidReasons.push(
                    'load-event-not-finished-at-first-card'
                );
            }
        }
        // A tick that rendered the card ran before this microtask (or,
        // for a media terminal, before the event's task), so it is
        // included; no other tick can run in between.
        const ticks = readTicks();
        if (ticks === null || ticksAtStart === null) {
            state.capabilities.changeDetectionTicks =
                'unavailable-counter-missing';
        } else {
            state.capabilities.changeDetectionTicks = 'counted';
            state.counters.changeDetectionTicks = ticks - ticksAtStart;
        }
        // A rAF callback runs before that frame's style, layout and paint,
        // so the cutoff is sampled in a timer queued from it: by then the
        // frame that paints the card has been committed, and the render
        // task's own long task and layout shift fall inside the cutoff.
        requestAnimationFrame(() => {
            setTimeout(() => finalize(epoch()), 0);
        });
    };
    mutationObserver.observe(document.documentElement ?? document, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
    });
    if (startClick === null) return;

    // Capture phase on window runs before every listener of the app, so the
    // start sentinel precedes any bridge call the click causes and the
    // mutation count starts before the app touches the DOM.
    const onClick = (event: Event): void => {
        if (state.start !== null) return;
        const origin =
            event.target instanceof Element
                ? event.target.closest(startClick.selector)
                : null;
        if (origin === null) return;
        const listenerEpochMs = epoch();
        const eventEpochMs = performance.timeOrigin + event.timeStamp;
        countPreStart(mutationObserver.takeRecords().length);
        // Capture phase: no tick for this click has run yet.
        ticksAtStart = readTicks();
        const sentinelStatus = callSentinel(startClick.sentinelId);
        state.start = {
            epochMs:
                Number.isFinite(eventEpochMs) && eventEpochMs <= listenerEpochMs
                    ? eventEpochMs
                    : listenerEpochMs,
            listenerEpochMs,
            pathname: location.pathname,
            sentinelStatus,
            targetTag: origin.tagName.toLowerCase(),
            targetTestId: origin.getAttribute('data-test-id'),
        };
        fromEpochMs = state.start.epochMs;
        window.removeEventListener('click', onClick, true);
    };
    window.addEventListener('click', onClick, true);
    if (mediaOptions === null) return;

    // Media events do not bubble, but a capture listener on window still
    // sees them before any listener of the app. Mutations up to the event
    // are taken synchronously, so the count ends exactly at the event.
    const onMediaEvent = (event: Event): void => {
        const element = event.target;
        if (
            state.start === null ||
            state.terminal !== null ||
            state.media === null ||
            !(element instanceof HTMLMediaElement) ||
            !element.matches(options.cardSelector)
        ) {
            return;
        }
        const at = epoch();
        state.media.phases[event.type] ??= at;
        if (event.type !== mediaOptions.endEvent) return;
        const lastRecords = mutationObserver.takeRecords();
        state.counters.domMutations += lastRecords.length;
        countSlices(lastRecords);
        const video = element as HTMLMediaElement & {
            videoHeight?: number;
            videoWidth?: number;
        };
        state.media.element = {
            currentSrcScheme: element.currentSrc.split(':')[0] ?? '',
            currentTime: element.currentTime,
            paused: element.paused,
            readyState: element.readyState,
            videoHeight: video.videoHeight ?? 0,
            videoWidth: video.videoWidth ?? 0,
        };
        end(element, [], at);
    };
    for (const type of [mediaOptions.endEvent, ...mediaOptions.phaseEvents]) {
        window.addEventListener(type, onMediaEvent, true);
    }
}

/**
 * Options for J1. `idleWindowMs` adds the idle window after the settle point;
 * journeys that continue from the launch (J2) pass null so their click does
 * not wait for it.
 */
export function createLaunchJourneyProbeOptions(
    idleWindowMs: number | null,
    phases: readonly JourneyRendererProbePhaseOptions[] = []
): JourneyRendererProbeOptions {
    return {
        cardSelector: JOURNEY_LAUNCH_FIRST_CARD_SELECTOR,
        cdTickCounterKey: JOURNEY_CD_TICK_COUNTER_KEY,
        ...(idleWindowMs === null
            ? {}
            : { idle: { durationMs: idleWindowMs } }),
        ...(phases.length === 0 ? {} : { phases }),
        journey: 'launch',
        routeFragment: '/workspace',
        sentinelId: JOURNEY_IPC_SENTINEL_ID,
        sentinelMethod: JOURNEY_IPC_SENTINEL_METHOD,
        settle: {
            capMs: JOURNEY_SETTLE_CAP_MS,
            quietMs: JOURNEY_SETTLE_QUIET_MS,
            rootSelector: JOURNEY_SETTLE_ROOT_SELECTOR,
        },
        splashId: 'initial-splash',
        stateKey: JOURNEY_PROBE_STATE_KEY,
    };
}

/**
 * Options for J2 "Open a source": the click on the Xtream portal's row on
 * /workspace/sources starts the journey; it ends when the section's category list in
 * the context panel and the first page of its items are visible.
 */
export function createOpenSourceJourneyProbeOptions(): JourneyRendererProbeOptions {
    return {
        // Grid cards (VOD/series, the section a portal opens on), content
        // cards and live channel rows; skeleton cards are not matched.
        cardSelector:
            'app-grid-list mat-card, .content-card, [data-test-id="channel-item"]',
        cdTickCounterKey: JOURNEY_CD_TICK_COUNTER_KEY,
        companionSelectors: ['app-workspace-context-panel .category-item'],
        journey: 'open-source',
        routeFragment: '/workspace/xtreams/',
        sentinelId: JOURNEY_OPEN_SOURCE_END_SENTINEL_ID,
        sentinelMethod: JOURNEY_IPC_SENTINEL_METHOD,
        splashId: 'initial-splash',
        startClick: {
            selector: JOURNEY_OPEN_SOURCE_START_SELECTOR,
            sentinelId: JOURNEY_OPEN_SOURCE_START_SENTINEL_ID,
        },
        stateKey: JOURNEY_OPEN_SOURCE_PROBE_STATE_KEY,
    };
}

/**
 * Options for J3 "Playback": the click on a live channel row starts the
 * journey; it ends at the first `playing` event of the HTML5 player's video
 * element, with `loadedmetadata` recorded as an intermediate phase.
 */
export function createPlaybackJourneyProbeOptions(): JourneyRendererProbeOptions {
    return {
        cardSelector: JOURNEY_PLAYBACK_VIDEO_SELECTOR,
        cdTickCounterKey: JOURNEY_CD_TICK_COUNTER_KEY,
        journey: 'playback',
        media: { endEvent: 'playing', phaseEvents: ['loadedmetadata'] },
        routeFragment: '/workspace/xtreams/',
        sentinelId: JOURNEY_PLAYBACK_END_SENTINEL_ID,
        sentinelMethod: JOURNEY_IPC_SENTINEL_METHOD,
        splashId: 'initial-splash',
        startClick: {
            selector: JOURNEY_PLAYBACK_START_SELECTOR,
            sentinelId: JOURNEY_PLAYBACK_START_SENTINEL_ID,
        },
        stateKey: JOURNEY_PLAYBACK_PROBE_STATE_KEY,
    };
}

/**
 * Diagnosis only, off by default (3O-LOAF-SONDE-DIAGNOSTIC-OUI-F4, Hugo,
 * 12 Dec 2026): with `AURORA_JOURNEY_LOAF=1` the probe of J1,
 * `launch-large`, J2 and J3 also observes the long animation frames, and each
 * record says which listener and which forced layout made a frame long
 * (`evidence.longAnimationFrames`). The observer is renderer work of its own,
 * so such a run is never a baseline; its frames are never a counter.
 */
export const JOURNEY_LONG_ANIMATION_FRAMES_ENV = 'AURORA_JOURNEY_LOAF';

let longAnimationFramesWarned = false;

export function withJourneyDiagnosis(
    options: JourneyRendererProbeOptions,
    env: Readonly<Record<string, string | undefined>> = process.env
): JourneyRendererProbeOptions {
    const raw = env[JOURNEY_LONG_ANIMATION_FRAMES_ENV];
    if (raw === undefined || raw === '') return options;
    if (raw !== '1') {
        throw new Error(
            `${JOURNEY_LONG_ANIMATION_FRAMES_ENV} must be 1 or unset, not ${raw}`
        );
    }
    if (!longAnimationFramesWarned) {
        longAnimationFramesWarned = true;
        console.warn(
            `${JOURNEY_LONG_ANIMATION_FRAMES_ENV}=1: long animation frames observed (diagnosis, never a baseline)`
        );
    }
    return { ...options, longAnimationFrames: true };
}

/**
 * Registers the probe on a page that is still parked on `about:blank` by the
 * journey gate, so it is guaranteed to run at the start of the next document.
 */
export async function installJourneyRendererProbe(
    page: Page,
    options: JourneyRendererProbeOptions
): Promise<void> {
    await page.addInitScript(journeyRendererProbeScript, options);
}

/**
 * Arms a click-started probe in the current document. Playwright serializes
 * the same self-contained script as for `addInitScript`.
 */
export async function armJourneyRendererProbe(
    page: Page,
    options: JourneyRendererProbeOptions
): Promise<void> {
    if (!options.startClick) {
        throw new Error('journey-renderer-probe-arm-needs-start-click');
    }
    await page.evaluate(journeyRendererProbeScript, options);
}

export async function waitForJourneyRendererProbe(
    page: Page,
    stateKey: string,
    timeoutMs: number
): Promise<JourneyRendererProbeState> {
    // A settle window, where enabled, ends after `final`, an idle window
    // after that, and every phase is reached or timed out on its own clock.
    await page.waitForFunction(
        (key) => {
            const state = (
                globalThis as unknown as Record<
                    string,
                    {
                        final?: boolean;
                        idle?: { status?: string };
                        phases?: Record<string, { status?: string }>;
                        settle?: { status?: string };
                    }
                >
            )[key];
            return (
                state?.final === true &&
                state.settle?.status !== 'pending' &&
                state.idle?.status !== 'pending' &&
                Object.values(state.phases ?? {}).every(
                    (phase) => phase.status !== 'pending'
                )
            );
        },
        stateKey,
        { polling: 50, timeout: timeoutMs }
    );
    const state = await page.evaluate(
        (key) =>
            JSON.parse(
                JSON.stringify(
                    (globalThis as unknown as Record<string, unknown>)[key]
                )
            ) as unknown,
        stateKey
    );
    return assertJourneyRendererProbeState(state);
}

export function assertJourneyRendererProbeState(
    value: unknown
): JourneyRendererProbeState {
    const state = value as JourneyRendererProbeState | null;
    if (
        !state ||
        state.schemaVersion !== JOURNEY_PROBE_SCHEMA_VERSION ||
        state.final !== true ||
        state.terminal === null
    ) {
        throw new Error('journey-renderer-probe-incomplete');
    }
    if (state.settle.status === 'pending') {
        throw new Error('journey-renderer-probe-settle-pending');
    }
    if (state.idle.status === 'pending') {
        throw new Error('journey-renderer-probe-idle-pending');
    }
    if (state.invalidReasons.length > 0) {
        throw new Error(
            `journey-renderer-probe-invalid: ${state.invalidReasons.join(', ')}`
        );
    }
    if (state.sentinel.status !== 'sent') {
        throw new Error(
            `journey-renderer-probe-sentinel-${state.sentinel.status}`
        );
    }
    if (state.start !== null && state.start.sentinelStatus !== 'sent') {
        throw new Error(
            `journey-renderer-probe-start-sentinel-${state.start.sentinelStatus}`
        );
    }
    // A zero from an observer that never ran is not a measurement; a build
    // without these entry types must fail the iteration, never lower a
    // baseline.
    const missing = (['layoutShift', 'longTask'] as const).filter(
        (capability) => !state.capabilities[capability]
    );
    if (missing.length > 0) {
        throw new Error(
            `journey-renderer-probe-observer-unavailable: ${missing.join(', ')}`
        );
    }
    return state;
}
