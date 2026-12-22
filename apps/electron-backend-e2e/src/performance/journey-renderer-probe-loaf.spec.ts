import assert from 'node:assert/strict';
import test from 'node:test';

import { JSDOM } from 'jsdom';

import {
    assertJourneyRendererProbeState,
    createLaunchJourneyProbeOptions,
    createOpenSourceJourneyProbeOptions,
    JOURNEY_LONG_ANIMATION_FRAMES_ENV,
    JOURNEY_SETTLE_ROOT_SELECTOR,
    withJourneyDiagnosis,
    type JourneyRendererProbeOptions,
} from './journey-renderer-probe';
import {
    createFixtureFromDom,
    FAKE_SUPPORTED_ENTRY_TYPES,
    settle,
    type FakeEntry,
    type FakeObserver,
    type Fixture,
} from './journey-renderer-probe.test-helpers';

/**
 * The long animation frames of the renderer probe: a diagnosis, off by
 * default (3O-LOAF-SONDE-DIAGNOSTIC-OUI-F4, Hugo, 12 Dec 2026), that says
 * which listener and which forced layout made a frame of a journey long.
 * Never a counter.
 */

const LAUNCH_PAGE = `<!doctype html><html><head></head><body class="mat-app-background">
<div id="initial-splash" role="status" aria-label="Loading Aurora"><span class="splash-mark">Aurora</span></div>
<app-root><main class="workspace-content"></main></app-root></body></html>`;

interface FakeScript {
    duration: number;
    forcedStyleAndLayoutDuration?: number;
    invoker?: string;
    invokerType?: string;
    pauseDuration?: number;
    sourceCharPosition?: number;
    sourceFunctionName?: string;
    sourceURL?: string;
    startTime: number;
}

type FakeFrame = FakeEntry & {
    blockingDuration?: number;
    firstUIEventTimestamp?: number;
    renderStart?: number;
    scripts?: FakeScript[];
    styleAndLayoutStart?: number;
};

function frame(
    startTime: number,
    duration: number,
    extra: Partial<FakeFrame> = {}
): FakeFrame {
    return { duration, entryType: 'long-animation-frame', startTime, ...extra };
}

function createLaunchFixture(
    overrides: Partial<JourneyRendererProbeOptions> = {},
    supportedEntryTypes: readonly string[] = FAKE_SUPPORTED_ENTRY_TYPES
): Fixture {
    const dom = new JSDOM(LAUNCH_PAGE, {
        pretendToBeVisual: true,
        runScripts: 'outside-only',
        url: 'file:///dist/apps/web/workspace/dashboard',
    });
    return createFixtureFromDom(
        dom,
        {
            ...createLaunchJourneyProbeOptions(null),
            settle: {
                capMs: 1_000,
                quietMs: 30,
                rootSelector: JOURNEY_SETTLE_ROOT_SELECTOR,
            },
            ...overrides,
        },
        true,
        supportedEntryTypes
    );
}

function renderFirstCard(fixture: Fixture): void {
    const { document } = fixture.window;
    document.getElementById('initial-splash')?.remove();
    const card = document.createElement('div');
    card.setAttribute(
        'data-test-id',
        'dashboard-xtream-recently-added-rail-card'
    );
    document.querySelector('main.workspace-content')?.append(card);
}

function loafObserver(fixture: Fixture): FakeObserver {
    const observer = fixture.observers.find(
        (candidate) => candidate.type === 'long-animation-frame'
    );
    assert.ok(observer, 'the long-animation-frame observer must exist');
    return observer;
}

test('observes no long animation frame unless the diagnosis asks for it', async () => {
    const fixture = createLaunchFixture();
    assert.deepEqual(
        fixture.observers.map((observer) => observer.type),
        ['layout-shift', 'longtask']
    );
    renderFirstCard(fixture);
    await settle();
    const state = fixture.state();
    assert.equal(state.final, true);
    assert.equal('longAnimationFrames' in state, false);
});

test('describes each long frame of the window, its scripts longest first', async () => {
    const fixture = createLaunchFixture({ longAnimationFrames: true });
    assert.deepEqual(
        fixture.observers.map((observer) => observer.type),
        ['layout-shift', 'longtask', 'long-animation-frame']
    );
    const loaf = loafObserver(fixture);
    const now = () => fixture.window.performance.now();
    loaf.emit([
        frame(10, 120, {
            blockingDuration: 70,
            firstUIEventTimestamp: 0,
            renderStart: 110,
            scripts: [
                {
                    duration: 6,
                    invoker: 'Window.requestAnimationFrame',
                    invokerType: 'user-callback',
                    startTime: 111,
                },
                {
                    duration: 90,
                    forcedStyleAndLayoutDuration: 25,
                    invoker: 'BUTTON.onclick',
                    invokerType: 'event-listener',
                    pauseDuration: 0,
                    sourceCharPosition: 1_234,
                    sourceFunctionName: 'onClick',
                    sourceURL:
                        'file:///C:/somewhere/dist/apps/web/browser/main-XYZ.js',
                    startTime: 12,
                },
            ],
            styleAndLayoutStart: 118,
        }),
    ]);
    // Still queued when the cutoff closes the observer: inside the window,
    // and one after it.
    loaf.queue.push(
        frame(0, 51.26, {
            scripts: [1, 2, 3, 4, 5, 6, 7].map((index) => ({
                duration: index,
                startTime: index,
            })),
        }),
        frame(now() + 60_000, 300)
    );
    renderFirstCard(fixture);
    await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
    assert.equal(fixture.rawState().final, false);
    // Delivered after the terminal batch, before the post-paint cutoff.
    loaf.emit([frame(0, 64), frame(now() + 60_000, 500)]);
    await settle();
    const state = fixture.state();
    assert.equal(state.final, true);
    assert.ok(loaf.disconnected, 'the cutoff disconnects the observer');
    const frames = state.longAnimationFrames;
    assert.ok(frames, 'the diagnosis must be in the state');
    assert.equal(frames.observed, true);
    assert.equal(frames.count, 3);
    assert.deepEqual(frames.frames[0], {
        blockingDurationMs: 70,
        durationMs: 120,
        firstUIEventSinceStartMs: null,
        renderMs: 20,
        scriptCount: 2,
        scripts: [
            {
                durationMs: 90,
                forcedStyleAndLayoutMs: 25,
                invoker: 'BUTTON.onclick',
                invokerType: 'event-listener',
                pauseMs: 0,
                sinceFrameStartMs: 2,
                sourceCharPosition: 1_234,
                // The file name only: the machine's paths stay out.
                sourceFile: 'main-XYZ.js',
                sourceFunctionName: 'onClick',
            },
            {
                durationMs: 6,
                forcedStyleAndLayoutMs: 0,
                invoker: 'Window.requestAnimationFrame',
                invokerType: 'user-callback',
                pauseMs: 0,
                sinceFrameStartMs: 101,
                sourceCharPosition: -1,
                sourceFile: '',
                sourceFunctionName: '',
            },
        ],
        sinceStartMs: 10,
        styleAndLayoutMs: 12,
        workMs: 100,
    });
    // The delivered frame first, then the queued one: no rendering, so all
    // of it is work; 7 scripts, the 5 longest kept.
    assert.equal(frames.frames[1]?.durationMs, 64);
    const queued = frames.frames[2];
    assert.equal(queued?.durationMs, 51.3);
    assert.equal(queued?.workMs, 51.3);
    assert.equal(queued?.renderMs, 0);
    assert.equal(queued?.styleAndLayoutMs, 0);
    assert.equal(queued?.scriptCount, 7);
    assert.deepEqual(
        queued?.scripts.map((script) => script.durationMs),
        [7, 6, 5, 4, 3]
    );
    // Never a counter: the long tasks and the rest are untouched.
    assert.equal(state.counters.longTasks, 0);
    assert.deepEqual(state.longTaskDurationsMs, []);
    assert.doesNotThrow(() => assertJourneyRendererProbeState(state));

    loaf.emit([frame(0, 99)]);
    assert.equal(fixture.state().longAnimationFrames?.count, 3);
});

test('keeps the first 20 frames and counts every one', async () => {
    const fixture = createLaunchFixture({ longAnimationFrames: true });
    const loaf = loafObserver(fixture);
    loaf.emit(Array.from({ length: 25 }, (_, index) => frame(index * 100, 60)));
    renderFirstCard(fixture);
    await settle();
    const frames = fixture.state().longAnimationFrames;
    assert.equal(frames?.count, 25);
    assert.equal(frames?.frames.length, 20);
    assert.equal(frames?.frames[19]?.sinceStartMs, 1_900);
});

test('says when the renderer cannot observe long animation frames', async () => {
    const fixture = createLaunchFixture({ longAnimationFrames: true }, [
        'layout-shift',
        'longtask',
    ]);
    assert.deepEqual(
        fixture.observers.map((observer) => observer.type),
        ['layout-shift', 'longtask']
    );
    renderFirstCard(fixture);
    await settle();
    const state = fixture.state();
    // Nothing observed, said as such: never read as "no long frame".
    assert.deepEqual(state.longAnimationFrames, {
        count: 0,
        frames: [],
        observed: false,
    });
    // A diagnosis never fails the measured iteration.
    assert.doesNotThrow(() => assertJourneyRendererProbeState(state));
});

test('a click-started journey drops the frames before the click and times the rest from it', async () => {
    const dom = new JSDOM(
        `<!doctype html><html><body><app-root>
<nav class="rail-scroller"><a class="bar-tab" data-test-id="bar-tab-movies"
><span class="label">Movies</span></a></nav>
<app-workspace-context-panel></app-workspace-context-panel>
<main><app-dashboard></app-dashboard></main></app-root></body></html>`,
        {
            pretendToBeVisual: true,
            runScripts: 'outside-only',
            url: 'http://localhost/workspace/dashboard',
        }
    );
    const fixture = createFixtureFromDom(
        dom,
        { ...createOpenSourceJourneyProbeOptions(), longAnimationFrames: true },
        true
    );
    const loaf = loafObserver(fixture);
    const { document, history } = fixture.window;
    // A frame of the app before the click (hover, settling) is not J2's.
    loaf.emit([frame(1, 60)]);
    (
        document.querySelector('[data-test-id="bar-tab-movies"]') as HTMLElement
    ).click();
    const start = fixture.state().start;
    assert.ok(start, 'the click must start the journey');
    const clickMs = start.epochMs - fixture.window.performance.timeOrigin;
    loaf.emit([
        // Ended before the click: dropped.
        frame(clickMs - 200, 60),
        // Began before the click and ran its listener: counted.
        frame(clickMs - 5, 80, { firstUIEventTimestamp: clickMs + 1 }),
    ]);
    history.pushState({}, '', '/workspace/xtreams/playlist-1/vod');
    document.querySelector('main')?.replaceChildren();
    const category = document.createElement('div');
    category.className = 'category-item';
    document.querySelector('app-workspace-context-panel')?.append(category);
    const grid = document.createElement('app-grid-list');
    grid.append(document.createElement('mat-card'));
    document.querySelector('main')?.append(grid);
    await settle();
    const frames = fixture.state().longAnimationFrames;
    assert.equal(fixture.state().final, true);
    assert.equal(frames?.count, 1);
    assert.equal(frames?.frames[0]?.sinceStartMs, -5);
    assert.equal(frames?.frames[0]?.firstUIEventSinceStartMs, 1);
});

test('turns the diagnosis on with AURORA_JOURNEY_LOAF=1 only, and says so once', (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const options = createLaunchJourneyProbeOptions(null);
    assert.equal(JOURNEY_LONG_ANIMATION_FRAMES_ENV, 'AURORA_JOURNEY_LOAF');
    assert.equal(withJourneyDiagnosis(options, {}), options);
    assert.equal(
        withJourneyDiagnosis(options, { AURORA_JOURNEY_LOAF: '' }),
        options
    );
    assert.equal(warn.mock.callCount(), 0);
    assert.deepEqual(
        withJourneyDiagnosis(options, { AURORA_JOURNEY_LOAF: '1' }),
        { ...options, longAnimationFrames: true }
    );
    withJourneyDiagnosis(options, { AURORA_JOURNEY_LOAF: '1' });
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /never a baseline/);
    // A typo fails rather than running a plain measure the reader takes
    // for a diagnosis.
    assert.throws(
        () => withJourneyDiagnosis(options, { AURORA_JOURNEY_LOAF: 'yes' }),
        /AURORA_JOURNEY_LOAF must be 1 or unset, not yes/
    );
});
