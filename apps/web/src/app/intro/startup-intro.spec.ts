import { WARM_MAX_MS, WITNESS } from './intro-scene';
import {
    GROW_S,
    OPEN_AT_S,
    WARM_AT_S,
    playStartupIntro,
    roundedRect,
} from './startup-intro';

/** Web Animations, as far as the intro uses them (jsdom has none). */
class FakeAnimation {
    currentTime: number | null = 0;
    playing = true;
    cancelled = false;
    private settle?: { ok: () => void; ko: (e: unknown) => void };
    private promise?: Promise<FakeAnimation>;

    constructor(
        readonly target: Element,
        readonly keyframes: Keyframe[],
        readonly options: KeyframeAnimationOptions
    ) {}

    get finished(): Promise<FakeAnimation> {
        this.promise ??= new Promise<FakeAnimation>((ok, ko) => {
            this.settle = { ok: () => ok(this), ko };
        });
        return this.promise;
    }
    play(): void {
        this.playing = true;
    }
    pause(): void {
        this.playing = false;
    }
    cancel(): void {
        this.cancelled = true;
        this.settle?.ko(new DOMException('cancelled', 'AbortError'));
    }
    finish(): void {
        void this.finished;
        this.settle?.ok();
    }
}

let animations: FakeAnimation[] = [];
let frameQueue: FrameRequestCallback[] = [];
const proto = Element.prototype as unknown as Record<string, unknown>;
const box = (left: number, top: number, width: number, height: number) =>
    ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
    }) as DOMRect;
/** The logo, centred in jsdom's 1024 × 768 window. */
const MARK = { left: 394, top: 200, size: 236 };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Runs the frames queued so far at time `t`. */
const frame = (t: number) => frameQueue.splice(0).forEach((cb) => cb(t));
/** Frames come at their cadence: the intro starts (jsdom has no Element Timing). */
const framesFlow = () => [0, 16, 32, 48].forEach(frame);
/** Element Timing, as Chromium has it: returns what reports an element shown. */
const withElementTiming = () => {
    let tell: (list: { getEntries(): unknown[] }) => void = () => undefined;
    const observer = { observe: jest.fn(), disconnect: jest.fn() };
    const Observer = Object.assign(
        jest.fn((callback: typeof tell) => {
            tell = callback;
            return observer;
        }),
        { supportedEntryTypes: ['element'] }
    );
    Object.defineProperty(window, 'PerformanceObserver', {
        configurable: true,
        value: Observer,
    });
    return {
        observer,
        shown: (identifier: string) =>
            tell({ getEntries: () => [{ identifier }] }),
    };
};
const intro = () =>
    document.querySelector<HTMLElement>('[data-test-id="startup-intro"]');
const app = () => document.getElementById('app') as HTMLElement;
const on = (target: Element | null) =>
    animations.filter((a) => a.target === target && !a.cancelled);
const scaleOf = (transform: unknown) =>
    Number(/scale\(([\d.]+)\)/.exec(String(transform))?.[1]);

beforeEach(() => {
    animations = [];
    frameQueue = [];
    proto['animate'] = function (
        this: Element,
        keyframes: Keyframe[],
        options: KeyframeAnimationOptions
    ) {
        const a = new FakeAnimation(this, keyframes, options);
        animations.push(a);
        return a;
    };
    proto['getAnimations'] = function (this: Element) {
        return on(this);
    };
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        frameQueue.push(cb);
        return frameQueue.length;
    });
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(
        () => undefined
    );
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
        function (this: Element) {
            if (this.classList.contains('ai-mark')) {
                return box(MARK.left, MARK.top, MARK.size, MARK.size);
            }
            return this.id === 'app' ? box(0, 0, 1024, 768) : box(0, 0, 0, 0);
        }
    );
    document.body.innerHTML = '<div id="app"></div>';
});

afterEach(() => {
    delete proto['animate'];
    delete proto['getAnimations'];
    delete (globalThis as { CSS?: unknown }).CSS;
    Reflect.deleteProperty(window, 'PerformanceObserver');
    jest.restoreAllMocks();
    document.head.querySelectorAll('style').forEach((s) => s.remove());
    document.body.innerHTML = '';
});

describe('startup intro « Allumage »', () => {
    it('leaves the page alone where Web Animations are missing', async () => {
        delete proto['animate'];
        const played = playStartupIntro(window);
        expect(intro()).toBeNull();
        await expect(played.finished).resolves.toBeUndefined();
    });

    it('shows the scene frozen and drawn while frames warm up, then plays it from the start', async () => {
        playStartupIntro(window);
        await flush();
        const root = intro() as HTMLElement;
        expect(root.getAttribute('aria-hidden')).toBe('true');
        expect(root.classList).toContain('is-warming');
        expect(root.querySelectorAll('.ai-mask')).toHaveLength(9);
        expect(animations.every((a) => !a.playing)).toBe(true);
        expect(on(root.querySelector('.ai-sun'))[0].currentTime).toBe(
            WARM_AT_S * 1000
        );
        // The witness the Element Timing wait listens for.
        expect(
            root
                .querySelector('.ai-covered .ai-letter')
                ?.getAttribute('elementtiming')
        ).toBe('auroraIntroWarm');

        framesFlow();
        expect(root.classList).not.toContain('is-warming');
        const live = animations.filter((a) => !a.cancelled);
        expect(live.every((a) => a.playing && a.currentTime === 0)).toBe(true);
    });

    // 5-LANCEMENT-INTRO-PART-TARD-F1 (24 Dec 2026): it also waited for three
    // frames at their cadence, which Angular's boot kept breaking.
    it('starts at the first frame after its scene is shown, however late the frames come', async () => {
        const timing = withElementTiming();
        playStartupIntro(window);
        await flush();
        const root = intro() as HTMLElement;

        // Frames at their cadence say nothing of the scene: it is not drawn yet.
        framesFlow();
        timing.shown('another element');
        frame(64);
        expect(root.classList).toContain('is-warming');

        timing.shown(WITNESS);
        frame(264);
        expect(root.classList).not.toContain('is-warming');
        expect(timing.observer.disconnect).toHaveBeenCalled();
    });

    it.each([true, false])(
        'starts 700 ms after at most, frames late and its scene never shown (Element Timing: %s)',
        async (timed) => {
            if (timed) withElementTiming();
            playStartupIntro(window);
            await flush();
            const root = intro() as HTMLElement;

            for (let t = 0; t < WARM_MAX_MS; t += 100) frame(t);
            expect(root.classList).toContain('is-warming');
            frame(WARM_MAX_MS);
            expect(root.classList).not.toContain('is-warming');
        }
    );

    it('grows the app from the logo screen to the window on the compositor, then gives it back untouched', async () => {
        app().style.transformOrigin = '10px 20px';
        const played = playStartupIntro(window);
        await flush();
        framesFlow();

        const [growth] = on(app());
        expect(growth.options).toEqual(
            expect.objectContaining({
                composite: 'add',
                delay: OPEN_AT_S * 1000,
                duration: GROW_S * 1000,
            })
        );
        // Inside the screen at first (176 × 140 of the 256 grid), the whole window at the end.
        const u = MARK.size / 256;
        expect(scaleOf(growth.keyframes[0].transform)).toBeCloseTo(
            Math.max((176 * u) / 1024, (140 * u) / 768),
            4
        );
        expect(growth.keyframes[growth.keyframes.length - 1].transform).toBe(
            'none'
        );
        expect(app().style.transformOrigin).toMatch(/^0(px)? 0(px)?$/);
        expect(app().style.willChange).toBe('transform');

        on(document.querySelector('.ai-frame'))[0].finish();
        await played.finished;
        expect(intro()).toBeNull();
        expect(document.head.querySelector('style')).toBeNull();
        expect(app().style.transformOrigin).toBe('10px 20px');
        expect(app().style.willChange).toBe('');
        expect(animations.every((a) => a.cancelled)).toBe(true);
    });

    it('pierces a rounded window exactly where the logo screen is', async () => {
        (globalThis as { CSS?: unknown }).CSS = { supports: () => true };
        playStartupIntro(window);
        await flush();
        const [pierce] = on(document.querySelector('.ai-covered')).filter(
            (a) => 'clipPath' in a.keyframes[0]
        );
        const u = MARK.size / 256;
        const hole = roundedRect(
            MARK.left + 40 * u,
            MARK.top + 56 * u,
            MARK.left + 216 * u,
            MARK.top + 196 * u,
            30 * u
        );
        expect(pierce.keyframes[0].clipPath).toBe(
            `path(evenodd, "M0 0H1024V768H0Z${hole}")`
        );
        expect(pierce.keyframes[pierce.keyframes.length - 1].clipPath).toBe(
            `path(evenodd, "M0 0H1024V768H0Z${roundedRect(0, 0, 1024, 768, 0)}")`
        );
    });

    // C60 (Hugo, 18 Nov 2026 at 12:55: « pour aucune touche, coupe l'intro ou
    // quoi » ; 12:57: « Oui pour les clic »): it plays its 2.6 s whatever is
    // pressed — F5 too, which reloads the page only once the app is there.
    it('plays on through clicks and keys, F5 included', async () => {
        const played = playStartupIntro(window);
        await flush();
        framesFlow();
        const count = animations.length;
        const running = animations.filter((a) => !a.cancelled).length;

        window.dispatchEvent(new Event('pointerdown'));
        for (const key of ['F5', 'Escape', 'Enter', ' ', 'a']) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key }));
        }

        expect(intro()).not.toBeNull();
        expect(intro()?.style.pointerEvents).toBe('');
        // Nothing cancelled, no fade started: the app still grows with the screen.
        expect(animations).toHaveLength(count);
        expect(animations.filter((a) => !a.cancelled)).toHaveLength(running);
        expect(on(app()).length).toBeGreaterThan(0);
        expect(app().style.willChange).toBe('transform');

        // It goes when its last track, the DOM frame's, ends.
        const [frameTrack] = on(intro()?.querySelector('.ai-frame') ?? null);
        frameTrack.finish();
        await played.finished;
        expect(intro()).toBeNull();
    });

    it('goes at once when removed (a startup error must be readable)', async () => {
        const played = playStartupIntro(window);
        await flush();
        played.remove();
        await played.finished;
        expect(intro()).toBeNull();
        expect(animations.every((a) => a.cancelled)).toBe(true);
        framesFlow();
        expect(animations.filter((a) => !a.cancelled)).toHaveLength(0);
    });

    it('follows a window resized mid-way', async () => {
        playStartupIntro(window);
        await flush();
        framesFlow();
        const before = on(document.querySelector('.ai-frame'))[0];
        const width = window.innerWidth;
        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            value: 800,
        });
        try {
            window.dispatchEvent(new Event('resize'));
            frame(64);

            expect(before.cancelled).toBe(true);
            const [after] = on(document.querySelector('.ai-frame'));
            const last = after.keyframes[after.keyframes.length - 1];
            const border = 24 * (MARK.size / 256);
            expect(last.width).toBe(`${(800 + 2 * border).toFixed(2)}px`);
        } finally {
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: width,
            });
        }
    });

    it('opens on the app at its size when the miniature is off', async () => {
        playStartupIntro(window, { miniature: false });
        await flush();
        framesFlow();
        expect(on(app())).toHaveLength(0);
        expect(app().style.transformOrigin).toBe('');
    });
});
