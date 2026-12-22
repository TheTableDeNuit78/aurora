import { cubicBezier } from './intro-trace';
import { MASKS, scene, STYLES, whenFramesFlow, WITNESS } from './intro-scene';

/**
 * **The startup intro, « Allumage »** (Hugo, 17 Nov 2026: « l'intro
 * Allumage, sans saccade »), adapted from the old Aurora's `IntroLancement`
 * (its kit of 4 Oct 2026, no sound). The logo is a screen where the day breaks
 * — the TV, and the app's name (Aurora, the dawn). The intro tells it:
 *
 * 1. the screen's frame draws itself in one stroke, from the top;
 * 2. the day breaks inside: the sun rises, the screen's sky lights up;
 * 3. the name rises under the screen, letter after letter;
 * 4. the screen lights up: the dawn gives way to the app, in miniature inside
 *    the screen, and the screen grows until it is the window.
 *
 * 2.6 s. Framework-free and lazy: `main.ts` imports this chunk only when
 * `shouldPlayStartupIntro` says so, and Angular boots underneath, untouched.
 * The intro sits **over** the page: to open, it is pierced by a rounded window
 * (`clip-path: path(evenodd, …)`) exactly where the logo's screen is, which
 * grows to the whole window; behind it, the page's other children (the boot
 * splash, `app-root`) are scaled to fit that window and grow back with it.
 * Nothing the user does cuts it short — no key, no click (choice C60, Hugo,
 * 18 Nov 2026 at 12:55: « pour aucune touche, coupe l'intro ou quoi » ;
 * 12:57: « Oui pour les clic »): it plays its 2.6 s. Only `remove()` takes it
 * away at once (a startup error must be readable).
 *
 * Kept from the old Aurora's measurements: the frame is uncovered on the
 * compositor (D781, `intro-trace.ts`); the scene is shown frozen and fully
 * drawn first, nearly transparent, and starts only once frames come at their
 * cadence, so GPU programs are compiled before it moves (D764), counted only
 * once Element Timing says the scene reached the screen (D767); the app grows
 * in `composite: 'add'` so it stays on the compositor's thread with the frame
 * (D698), under `will-change: transform` so it is not re-rastered at every
 * scale (D768); the intro follows a window resized mid-way (D563); finished,
 * it disappears at once rather than linger a frame for the old size (D579).
 */

export interface StartupIntro {
    /** Resolves once the intro is gone: played out, skipped or removed. */
    readonly finished: Promise<void>;
    /** Takes the intro away at once and gives the page back as it was. */
    remove(): void;
}

/** The screen lights up, in seconds. */
export const OPEN_AT_S = 1.8;
/** The time the screen takes to become the window. */
export const GROW_S = 0.78;
/** The longest wait for the typeface before starting, in milliseconds. */
export const FONT_WAIT_MS = 700;
/** D764: the instant where everything drawn before the lighting is there. */
export const WARM_AT_S = 1.64;
export { WARM_MAX_MS } from './intro-scene';
/** Keyframes of the growth (the window follows a curve). */
const GROW_FRAMES = 30;
const RISE = 'cubic-bezier(.2,.8,.2,1)';
/** `cubic-bezier(.7, 0, .2, 1)`: the growth starts gently, runs, settles. */
const growth = cubicBezier(0.7, 0, 0.2, 1);

/** A step of a track: at which second, which values, the curve to the next. */
type Step = [number, Keyframe, string?];

/** A track written in absolute times; one per element and property. */
function track(el: Element, steps: Step[]): Animation {
    const t0 = steps[0][0];
    const duration = Math.max(0.001, steps[steps.length - 1][0] - t0);
    const frames = steps.map(([t, values, easing]) => ({
        ...values,
        offset: Math.min(1, Math.max(0, (t - t0) / duration)),
        easing: easing ?? 'linear',
    }));
    return el.animate(frames, {
        delay: t0 * 1000,
        duration: duration * 1000,
        fill: 'both',
    });
}

const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** A rounded rectangle, in px, for a hole pierced in evenodd. */
export function roundedRect(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    r: number
): string {
    const n = (v: number): string => v.toFixed(2);
    return (
        `M${n(x0 + r)} ${n(y0)}H${n(x1 - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x1)} ${n(y0 + r)}` +
        `V${n(y1 - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x1 - r)} ${n(y1)}H${n(x0 + r)}` +
        `A${n(r)} ${n(r)} 0 0 1 ${n(x0)} ${n(y1 - r)}V${n(y0 + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x0 + r)} ${n(y0)}Z`
    );
}

/**
 * Plays the intro once over `win`'s page, then removes itself when the screen
 * has become the app. `miniature: false` opens the screen on the app at its
 * size instead of growing it.
 */
export function playStartupIntro(
    win: Window & typeof globalThis,
    { miniature = true }: { miniature?: boolean } = {}
): StartupIntro {
    const doc = win.document;
    let resolveFinished: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
        resolveFinished = resolve;
    });

    const root = doc.createElement('div');
    root.className = 'aurora-intro';
    root.setAttribute('aria-hidden', 'true');
    root.dataset['testId'] = 'startup-intro';
    root.innerHTML =
        `<div class="ai-covered">${scene(false)}</div>` +
        `<div class="ai-dawn">${scene(true)}</div><div class="ai-frame"></div>`;
    const style = doc.createElement('style');
    style.textContent = STYLES;

    const tracks: Animation[] = [];
    const appTracks: Animation[] = [];
    /** D698, D768: each sibling's transform origin and will-change before the intro. */
    const before = new Map<
        HTMLElement,
        { origin: string; willChange: string }
    >();
    let cancelled = false;
    let done = false;
    let startedAt = 0;
    let size = '';
    let stopWarm = (): void => undefined;
    let followFrame = 0;

    const el = (name: string): HTMLElement =>
        root.querySelector<HTMLElement>('.' + name) as HTMLElement;
    const restoreSiblings = (): void => {
        for (const [sibling, was] of before) {
            sibling.style.transformOrigin = was.origin;
            sibling.style.willChange = was.willChange;
        }
        before.clear();
    };
    const all = (): Animation[] => [...tracks, ...appTracks];
    const cleanUp = (): void => {
        win.removeEventListener('resize', follow);
        win.cancelAnimationFrame(followFrame);
        stopWarm();
        for (const a of all()) a.cancel();
        restoreSiblings();
        root.remove();
        style.remove();
        resolveFinished();
    };
    const end = (): void => {
        if (done || cancelled) return;
        done = true;
        // D579: finished, the intro shows nothing more; it goes at once.
        root.style.display = 'none';
        cleanUp();
    };

    /** The tracks, computed for the window as it is, resumed at `elapsed` ms (D563). */
    const build = (elapsed: number): void => {
        const W = win.innerWidth;
        const H = win.innerHeight;
        size = `${W}×${H}`;
        // The brand's scale: 1 = the kit's 1280 × 800.
        const k = Math.min(1.3, Math.max(0.5, Math.min(W / 720, H / 800)));
        root.style.setProperty('--k', k.toFixed(4));
        // The inside of the logo's screen (grid of 256: 40→216 × 56→196, radius 30).
        const m = el('ai-mark').getBoundingClientRect();
        const u = m.width / 256;
        const inside = {
            x0: m.left + 40 * u,
            y0: m.top + 56 * u,
            x1: m.left + 216 * u,
            y1: m.top + 196 * u,
            r: 30 * u,
        };
        const border = 24 * u;
        const windowAt = (v: number): typeof inside => {
            const e = growth(v);
            return {
                x0: mix(inside.x0, 0, e),
                y0: mix(inside.y0, 0, e),
                x1: mix(inside.x1, W, e),
                y1: mix(inside.y1, H, e),
                r: mix(inside.r, 0, e),
            };
        };
        const frames = (f: (v: number) => Keyframe): Keyframe[] =>
            Array.from({ length: GROW_FRAMES + 1 }, (_, i) => ({
                ...f(i / GROW_FRAMES),
                offset: i / GROW_FRAMES,
            }));
        const timing = { delay: OPEN_AT_S * 1000, duration: GROW_S * 1000 };
        const add = (target: Element, steps: Step[]): void => {
            tracks.push(track(target, steps));
        };

        // 1. The frame draws itself, clockwise from the top: its masks move
        // away, on the compositor (D781).
        root.querySelectorAll('.ai-mask').forEach((node, i) => {
            const mask = MASKS[i];
            if (mask) {
                tracks.push(
                    node.animate(mask.frames, {
                        delay: mask.start * 1000,
                        duration: mask.duration * 1000,
                        fill: 'both',
                    })
                );
            }
        });
        // 2. The day breaks inside the screen.
        add(el('ai-sun'), [
            [0.58, { transform: 'translateY(72px)' }, RISE],
            [1.32, { transform: 'translateY(0)' }],
        ]);
        add(el('ai-sky'), [
            [0.55, { opacity: 0 }, 'ease-out'],
            [1.25, { opacity: 1 }],
        ]);
        // 3. The name rises, letter after letter; it fades when the screen lights up.
        root.querySelectorAll('.ai-covered .ai-letter').forEach((node, i) => {
            add(node, [
                [
                    1 + i * 0.04,
                    { transform: 'translateY(105%)', opacity: 0 },
                    'cubic-bezier(.16,1,.3,1)',
                ],
                [1.6 + i * 0.04, { transform: 'translateY(0)', opacity: 1 }],
            ]);
        });
        add(root.querySelector('.ai-covered .ai-name') as Element, [
            [OPEN_AT_S, { opacity: 1 }, 'ease-in'],
            [OPEN_AT_S + 0.2, { opacity: 0 }],
        ]);

        // 4. The lighting: the window is pierced in the intro and grows to the whole screen.
        const pierce =
            typeof CSS !== 'undefined' &&
            CSS.supports?.('clip-path', 'path(evenodd, "M0 0H1V1Z")');
        if (pierce) {
            tracks.push(
                el('ai-covered').animate(
                    frames((v) => {
                        const f = windowAt(v);
                        return {
                            clipPath: `path(evenodd, "M0 0H${W}V${H}H0Z${roundedRect(f.x0, f.y0, f.x1, f.y1, f.r)}")`,
                        };
                    }),
                    { ...timing, fill: 'forwards' }
                )
            );
        } else {
            add(el('ai-covered'), [
                [OPEN_AT_S, { opacity: 1 }, 'ease-in-out'],
                [OPEN_AT_S + GROW_S, { opacity: 0 }],
            ]);
        }
        // The dawn fades inside the screen: the app shows in its place.
        add(el('ai-dawn'), [
            [OPEN_AT_S, { opacity: 1 }, 'ease-out'],
            [OPEN_AT_S + 0.32, { opacity: 0 }],
        ]);
        // The drawn frame hands over to the DOM frame, which grows with the window.
        add(el('ai-trace'), [
            [OPEN_AT_S - 0.001, { opacity: 1 }],
            [OPEN_AT_S, { opacity: 0 }],
        ]);

        // The app, in miniature inside the screen, growing with it: each
        // sibling of the intro is scaled to cover the window (D561: the
        // window W × H, whatever the sibling's size at that instant), then
        // comes back to its size. Nothing stays applied afterwards.
        if (miniature && root.parentElement) {
            for (const sibling of Array.from(root.parentElement.children)) {
                if (
                    sibling === root ||
                    sibling === style ||
                    !(sibling instanceof win.HTMLElement)
                ) {
                    continue;
                }
                const e = sibling.getBoundingClientRect();
                if (!e.width || !e.height) continue;
                // The origin goes on the element, not in the frames: in "add",
                // it would add up to 50% 50%.
                if (!before.has(sibling)) {
                    before.set(sibling, {
                        origin: sibling.style.transformOrigin,
                        willChange: sibling.style.willChange,
                    });
                }
                sibling.style.transformOrigin = '0 0';
                sibling.style.willChange = 'transform';
                appTracks.push(
                    sibling.animate(
                        frames((v) => {
                            if (v >= 1) return { transform: 'none' };
                            const f = windowAt(v);
                            const s = Math.max(
                                (f.x1 - f.x0) / W,
                                (f.y1 - f.y0) / H
                            );
                            const tx =
                                (f.x0 + f.x1) / 2 -
                                (s * W) / 2 -
                                e.left * (1 - s);
                            const ty =
                                (f.y0 + f.y1) / 2 -
                                (s * H) / 2 -
                                e.top * (1 - s);
                            return {
                                transform: `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${s.toFixed(5)})`,
                            };
                        }),
                        { ...timing, fill: 'backwards', composite: 'add' }
                    )
                );
            }
        }

        // The frame of the DOM, last: its end is the intro's end.
        const frameTrack = el('ai-frame').animate(
            frames((v) => {
                const f = windowAt(v);
                return {
                    left: `${(f.x0 - border).toFixed(2)}px`,
                    top: `${(f.y0 - border).toFixed(2)}px`,
                    width: `${(f.x1 - f.x0 + 2 * border).toFixed(2)}px`,
                    height: `${(f.y1 - f.y0 + 2 * border).toFixed(2)}px`,
                    borderWidth: `${border.toFixed(2)}px`,
                    borderRadius: `${(f.r + border).toFixed(2)}px`,
                    opacity: 1,
                };
            }),
            { ...timing, fill: 'forwards' }
        );
        tracks.push(frameTrack);
        if (elapsed > 0) for (const a of all()) a.currentTime = elapsed;
        frameTrack.finished.then(end, () => undefined);
    };

    const rebuild = (elapsed: number): void => {
        for (const a of all()) a.cancel();
        tracks.length = 0;
        appTracks.length = 0;
        build(elapsed);
    };

    /** D764: starts from zero once frames flow; rebuilt if the window changed meanwhile. */
    const go = (): void => {
        if (cancelled || done) return;
        if (size !== `${win.innerWidth}×${win.innerHeight}`) {
            rebuild(0);
        } else {
            for (const a of all()) {
                a.currentTime = 0;
                a.play();
            }
        }
        root.classList.remove('is-warming');
        startedAt = win.performance.now();
    };

    const start = (): void => {
        if (cancelled) return;
        build(0);
        for (const a of all()) {
            a.pause();
            a.currentTime = WARM_AT_S * 1000;
        }
        // D781: the masks half-way, so their drawing is prepared too.
        root.querySelectorAll('.ai-mask').forEach((node, i) => {
            const mask = MASKS[i];
            if (mask) {
                for (const a of node.getAnimations()) {
                    a.currentTime = (mask.start + mask.duration / 2) * 1000;
                }
            }
        });
        // D767: set before the scene shows — reported only on its first paint,
        // and only on the element that holds the text.
        root.querySelector('.ai-covered .ai-letter')?.setAttribute(
            'elementtiming',
            WITNESS
        );
        root.classList.add('is-ready', 'is-warming');
        stopWarm = whenFramesFlow(win, go);
    };

    /** D563: the window changes size during the intro: the intro follows, at most once a frame. */
    function follow(): void {
        win.cancelAnimationFrame(followFrame);
        followFrame = win.requestAnimationFrame(() => {
            if (!startedAt || done || cancelled) return;
            const at = tracks[tracks.length - 1]?.currentTime;
            rebuild(
                typeof at === 'number' ? at : win.performance.now() - startedAt
            );
        });
    }

    if (typeof root.animate !== 'function') {
        resolveFinished();
        return { finished, remove: () => undefined };
    }

    doc.head.append(style);
    doc.body.append(root);
    win.addEventListener('resize', follow);
    // Wait for the typeface (a short while at most): the measures and the name
    // must be the right ones.
    const name = el('ai-name');
    const font =
        doc.fonts?.load(`600 62px ${win.getComputedStyle(name).fontFamily}`) ??
        Promise.resolve();
    void Promise.race([
        font,
        new Promise((ok) => win.setTimeout(ok, FONT_WAIT_MS)),
    ])
        .catch(() => undefined)
        .then(start);

    return {
        finished,
        remove: () => {
            if (done || cancelled) return;
            cancelled = true;
            cleanUp();
        },
    };
}
