/**
 * What aurora-live-playing-speed.e2e.ts measures, and how it judges it.
 *
 * `runGesture` and `runWitness` are sent to the page as text
 * (`page.evaluate`): nothing outside their own body may be used in them.
 */

/** The one thing a gesture changes on the screen. */
export interface GestureEffect {
    /**
     * - `seen`: an element of `on` shows;
     * - `gone`: none of `on` shows any more;
     * - `list`: the first texts of `on` that show are others;
     * - `focus`: the first element of `on` that shows is another one;
     * - `picture`: another playback draws in the `<video>` of `on`;
     * - `caught-up`: the paused `<video>` of `on` plays, 3 s ahead at least.
     */
    kind: 'seen' | 'gone' | 'list' | 'focus' | 'picture' | 'caught-up';
    on: string;
}

export interface PlayingGesture {
    /** Its name in live-playing-ceilings-f7.json. */
    name: string;
    /** What is clicked, typed in or scrolled; for a key, where it goes when nothing has the focus. */
    on: string;
    key?: string;
    text?: string;
    /**
     * One step per frame, there and back: `longest` is then the longest
     * frame of the way, not a delay. A scroll along an axis, or a key held
     * down (`key` there, `back` on the way back), or the mouse across `on`,
     * which has to show `effect`.
     */
    steps?: { count: number; axis?: 'x' | 'y'; back?: string; mouse?: true };
    /** With `steps` along an axis: what fills the list, to count the empty frames. */
    rows?: string;
    /** With a scroll, none: the list has to move. */
    effect?: GestureEffect;
}

export interface GestureTime {
    name: string;
    /** The gesture → the first frame that shows its effect (or the longest frame of a scroll). */
    ms: number | null;
    /** The same frame, painted. */
    painted: number | null;
    /** Of a scroll or a held key: the frame in the middle, and the frames whose middle was empty. */
    median?: number;
    empty?: number;
    error?: string;
}

/** The gesture and its time, in the page, frame by frame. */
export function runGesture(gesture: PlayingGesture): Promise<GestureTime> {
    const { name, on, key, text, steps, rows, effect } = gesture;
    const placed = (element: Element): boolean => {
        const box = element.getBoundingClientRect();
        return (
            box.width > 0 &&
            box.height > 0 &&
            box.bottom > 0 &&
            box.top < innerHeight &&
            box.right > 0 &&
            box.left < innerWidth
        );
    };
    const seen = (element: Element): boolean => {
        if (!placed(element)) return false;
        for (
            let node: Element | null = element;
            node && node !== document.body;
            node = node.parentElement
        ) {
            const style = getComputedStyle(node);
            if (
                style.visibility === 'hidden' ||
                style.display === 'none' ||
                Number(style.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const all = (selector: string) =>
        Array.from(document.querySelectorAll(selector));
    const failed = (error: string): Promise<GestureTime> =>
        Promise.resolve({ name, ms: null, painted: null, error });
    // A control of the player hides with the bar: its place is enough.
    const target = all(on).find(placed) as HTMLElement | undefined;
    if (!target) return failed(`nothing to act on: ${on}`);
    if ((target as HTMLButtonElement).disabled) return failed(`inert: ${on}`);
    const press = (pressed: string) => {
        const active = document.activeElement;
        (active && active !== document.body ? active : target).dispatchEvent(
            new KeyboardEvent('keydown', {
                key: pressed,
                bubbles: true,
                cancelable: true,
            })
        );
    };

    if (steps) {
        const { count, axis, back, mouse } = steps;
        const half = count / 2;
        const place = () =>
            axis === 'x' ? target.scrollLeft : target.scrollTop;
        const room = !axis
            ? 0
            : axis === 'x'
              ? target.scrollWidth - target.clientWidth
              : target.scrollHeight - target.clientHeight;
        const start = place();
        // Towards the farther end, 120 px a frame at most: a turn of the wheel.
        const way = start > room / 2 ? -1 : 1;
        const far = Math.min(120 * half, way > 0 ? room - start : start);
        if (axis && far < 200) return failed(`nothing to scroll: ${far} px`);
        const chosen = () => effect && all(effect.on).find(seen);
        const before = chosen();
        const beforeText = before?.textContent;
        return new Promise((done) => {
            const frames: number[] = [];
            let empty = 0;
            let farthest = 0;
            let changed = false;
            let step = 0;
            let last = 0;
            const frame = () => {
                const now = performance.now();
                if (step > 0) frames.push(now - last);
                last = now;
                farthest = Math.max(farthest, Math.abs(place() - start));
                if (rows) {
                    const box = target.getBoundingClientRect();
                    const middle = box.top + box.height / 2;
                    const filled = all(rows).some((row) => {
                        const { top, bottom } = row.getBoundingClientRect();
                        return top <= middle && bottom >= middle;
                    });
                    if (!filled) empty++;
                }
                if (effect && !changed) {
                    const now = chosen();
                    changed =
                        !!now &&
                        (mouse ||
                            now !== before ||
                            now.textContent !== beforeText);
                }
                if (step === count) {
                    const sorted = [...frames].sort((a, b) => a - b);
                    const longest = Math.round(sorted[sorted.length - 1]);
                    const moved = axis ? farthest >= far / 2 : changed;
                    done({
                        name,
                        ms: moved ? longest : null,
                        painted: moved ? longest : null,
                        median:
                            Math.round(sorted[sorted.length >> 1] * 10) / 10,
                        ...(rows ? { empty } : {}),
                        ...(moved ? {} : { error: 'nothing moved' }),
                    });
                    return;
                }
                step++;
                if (axis) {
                    const share = 1 - Math.abs(step / half - 1);
                    const to = start + way * far * share;
                    target.scrollTo(
                        axis === 'x'
                            ? { left: to, behavior: 'instant' }
                            : { top: to, behavior: 'instant' }
                    );
                } else if (mouse) {
                    const box = target.getBoundingClientRect();
                    const at = {
                        bubbles: true,
                        clientX: box.left + (box.width * step) / (count + 1),
                        clientY: box.top + box.height / 2,
                        pointerType: 'mouse',
                    };
                    target.dispatchEvent(new PointerEvent('pointermove', at));
                    target.dispatchEvent(new MouseEvent('mousemove', at));
                } else {
                    press((step > half ? back : key) ?? '');
                }
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        });
    }

    if (!effect) return failed('no effect to wait for');
    const texts = () =>
        all(effect.on)
            .filter(seen)
            .slice(0, 6)
            .map((element) => element.textContent?.trim())
            .join('|');
    const video = () =>
        document.querySelector<HTMLVideoElement>(effect.on) ?? undefined;
    const before = {
        texts: effect.kind === 'list' ? texts() : '',
        focus: all(effect.on).find(seen),
        focusText: all(effect.on).find(seen)?.textContent,
        video: video(),
        source: video()?.currentSrc,
        time: video()?.currentTime ?? 0,
    };
    const plays = (element?: HTMLVideoElement): boolean =>
        !!element &&
        element.readyState >= 2 &&
        !element.paused &&
        element.videoWidth > 0;
    const there = (): boolean => {
        switch (effect.kind) {
            case 'seen':
                return all(effect.on).some(seen);
            case 'gone':
                return !all(effect.on).some(seen);
            case 'list': {
                const now = texts();
                return now !== '' && now !== before.texts;
            }
            case 'focus': {
                const now = all(effect.on).find(seen);
                return (
                    !!now &&
                    (now !== before.focus ||
                        now.textContent !== before.focusText)
                );
            }
            case 'picture': {
                const now = video();
                return (
                    plays(now) &&
                    (now !== before.video ||
                        now?.currentSrc !== before.source) &&
                    (now?.currentTime ?? 0) > 0
                );
            }
            case 'caught-up': {
                const now = video();
                return plays(now) && (now?.currentTime ?? 0) >= before.time + 3;
            }
        }
    };
    if (there()) return failed('its effect is there before the gesture');
    return new Promise((done) => {
        const time: GestureTime = { name, ms: null, painted: null };
        const limit = effect.kind === 'picture' ? 30_000 : 8_000;
        const frame = () => {
            const now = performance.now() - start;
            if (time.ms === null && there()) {
                time.ms = Math.round(now);
                const channel = new MessageChannel();
                channel.port1.onmessage = () => {
                    time.painted = Math.round(performance.now() - start);
                    channel.port1.close();
                };
                channel.port2.postMessage(0);
            }
            if (time.ms === null && now > limit) {
                done({ ...time, error: 'its effect never came' });
                return;
            }
            // What follows the effect ends before the next gesture.
            if (time.painted !== null && now > time.painted + 300) {
                done(time);
                return;
            }
            requestAnimationFrame(frame);
        };
        const start = performance.now();
        if (key) {
            press(key);
        } else if (text !== undefined) {
            const field = target as HTMLInputElement;
            field.focus();
            field.value = text;
            field.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
            target.click();
        }
        requestAnimationFrame(frame);
    });
}

/**
 * The witness, in the page: 3 000 lines drawn off the screen, without the
 * app's code. It tells a loaded machine from a slower app.
 */
export function runWitness(): number {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:-9999px;top:0;width:400px';
    const start = performance.now();
    for (let i = 0; i < 3_000; i++) {
        const line = document.createElement('p');
        line.textContent = `line ${i}`;
        box.append(line);
    }
    document.body.append(box);
    void box.offsetHeight;
    const ms = performance.now() - start;
    box.remove();
    return ms;
}

export type Mode = 'normal' | 'reduit';
export type MeasuredGesture = GestureTime & { mode: Mode; round: number };

export interface PlayingCeilings {
    temoin: { nom: string; max: number };
    verrous: {
        nom: string;
        /** `PlayingGesture.name`. */
        geste: string;
        /** Without animations, then the gap between both. */
        reduitMax: number;
        ecartMax: number;
    }[];
}

export function median(values: number[]): number | null {
    if (values.length === 0) return null;
    return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

/** The median of a gesture in each mode, the painted frame. */
export function timesOf(measured: MeasuredGesture[], name: string) {
    const of = (mode: Mode) =>
        median(
            measured
                .filter((m) => m.name === name && m.mode === mode)
                .flatMap((m) => (m.painted === null ? [] : [m.painted]))
        );
    return { normal: of('normal'), reduit: of('reduit') };
}

/**
 * What is said of a run: `verdict` is what live-list-speed.sh reads (« machine
 * chargée »: run again; « Hugo joue »: thrown away), `fallen` the locks that
 * fall, judged on a calm machine only. A lock whose gesture was never
 * measured falls: a renamed gesture would otherwise hold for ever — also with
 * `measureOnly`, where no time is judged: the ceilings are those of Hugo's PC,
 * another machine (GitHub's) breaks them without the app being slower.
 */
export function judge(
    measured: MeasuredGesture[],
    witness: number,
    ceilings: PlayingCeilings | null,
    played: boolean,
    measureOnly = false
): { verdict: string; fallen: string[] } {
    // Said first: ceilings drawn from his game would be too high for ever.
    if (played) return { verdict: 'Hugo joue', fallen: [] };
    if (!ceilings) return { verdict: 'mesure seule', fallen: [] };
    if (!measureOnly && witness > ceilings.temoin.max)
        return { verdict: 'machine chargée', fallen: [] };
    const fallen = ceilings.verrous.flatMap((lock) => {
        const { normal, reduit } = timesOf(measured, lock.geste);
        if (normal === null || reduit === null)
            return [`${lock.nom}: not measured`];
        if (measureOnly) return [];
        const gap = Math.max(0, normal - reduit);
        return [
            ...(reduit > lock.reduitMax
                ? [`${lock.nom}: ${reduit} ms, ${lock.reduitMax} at most`]
                : []),
            ...(gap > lock.ecartMax
                ? [`${lock.nom}: ${gap} ms more with animations`]
                : []),
        ];
    });
    return { verdict: measureOnly ? 'mesure seule' : 'jugé', fallen };
}
