import { FRAME_PATH, strokeMasks } from './intro-trace';

/**
 * The scene of the startup intro (its markup and styles) and its warm-up
 * wait (D764, D767), split from `startup-intro.ts`, which plays it.
 */

/** D764: the longest warm-up; the intro then starts even on a slow screen. */
export const WARM_MAX_MS = 700;
/** D764: frames at their cadence, in a row, where nothing says the scene is shown. */
const ON_CADENCE_FRAMES = 3;
/** D764: a frame later than this is late (two frames of a 60 Hz screen). */
const LATE_FRAME_MS = 34;
/** D767: the Element Timing id of the letter that says the scene is shown. */
export const WITNESS = 'auroraIntroWarm';
const NAME = 'Aurora';
export const MASKS = strokeMasks();

/**
 * D764, D767: calls `done` at the first frame after Element Timing reports the
 * witness letter on screen (the scene was drawn, its GPU programs are ready) —
 * or after `WARM_MAX_MS`. Returns what stops the wait.
 *
 * It used to want `ON_CADENCE_FRAMES` frames in a row on top of that, each less
 * than `LATE_FRAME_MS` after the previous one: Angular's boot, on the same
 * thread, broke that row, and the intro started 899 ms after the page opened
 * instead of 679, with as many late frames in its sun, its sky and its opening
 * (5-LANCEMENT-INTRO-PART-TARD-F1, 24 Dec 2026). Only a browser without Element
 * Timing, which cannot say the scene is shown, still waits for them.
 */
export function whenSceneShown(
    win: Window & typeof globalThis,
    done: () => void
): () => void {
    let request = 0;
    let first: number | null = null;
    let previous = 0;
    let inARow = 0;
    let shown = false;
    const Observer = win.PerformanceObserver;
    const reported = !!Observer?.supportedEntryTypes?.includes('element');
    const observer = !reported
        ? null
        : new Observer((list) => {
              if (
                  list
                      .getEntries()
                      .some(
                          (e) =>
                              (e as PerformanceEntry & { identifier?: string })
                                  .identifier === WITNESS
                      )
              ) {
                  shown = true;
              }
          });
    observer?.observe({ type: 'element', buffered: true });
    const stop = (): void => {
        win.cancelAnimationFrame(request);
        observer?.disconnect();
    };
    const frame = (t: number): void => {
        if (first === null) first = t;
        else inARow = t - previous < LATE_FRAME_MS ? inARow + 1 : 0;
        previous = t;
        const ready = reported ? shown : inARow >= ON_CADENCE_FRAMES;
        if (ready || t - first >= WARM_MAX_MS) {
            stop();
            done();
        } else {
            request = win.requestAnimationFrame(frame);
        }
    };
    request = win.requestAnimationFrame(frame);
    return stop;
}

export const STYLES = `
.aurora-intro{--k:1;--night:#0a0a0e;position:fixed;inset:0;z-index:100000;overflow:hidden;color:#f2f0ff;
font-family:'Familjen Grotesk','Segoe UI',Roboto,sans-serif}
.aurora-intro:not(.is-ready) .ai-scene{visibility:hidden}
.aurora-intro.is-warming .ai-scene{opacity:.004}
.ai-covered,.ai-dawn{position:absolute;inset:0}
.ai-covered{background:var(--night)}
.ai-dawn{pointer-events:none}
.ai-scene{position:absolute;inset:0;display:grid;place-content:center;justify-items:center}
.ai-mark-box{position:relative}
.ai-masks{position:absolute;left:0;top:0;width:256px;height:256px;transform:scale(calc(var(--k) * 236 / 256));
transform-origin:0 0;pointer-events:none}
.ai-window{position:absolute;overflow:hidden}
.ai-mask{position:absolute;background:var(--night)}
.ai-mark{display:block;width:calc(var(--k) * 236px);height:calc(var(--k) * 236px);overflow:visible}
.ai-trace{fill:none;stroke:#f2f0ff;stroke-width:24}
.ai-sky{opacity:0}
.ai-sun{transform:translateY(72px)}
.ai-name{display:block;margin-top:calc(var(--k) * 14px);font-size:calc(var(--k) * 62px);font-weight:600;
line-height:1.1;letter-spacing:-.03em;white-space:nowrap;clip-path:inset(-40% -10% 0 -10%)}
.ai-letter{display:inline-block}
.ai-shim{visibility:hidden}
.ai-frame{position:fixed;box-sizing:border-box;border:0 solid #f2f0ff;opacity:0;pointer-events:none}
`;

/** One layer of the scene; `dawn`: the one that fades when the screen lights up. */
export function scene(dawn: boolean): string {
    const letters = Array.from(NAME)
        .map((c) => `<span class="ai-letter">${c}</span>`)
        .join('');
    const mark = dawn
        ? `<defs>
<linearGradient id="aiSunFill" gradientUnits="userSpaceOnUse" x1="0" y1="196" x2="0" y2="142">
<stop offset="0" stop-color="#9d5cff"/><stop offset="1" stop-color="#ff6cab"/></linearGradient>
<radialGradient id="aiSkyFill" gradientUnits="userSpaceOnUse" cx="128" cy="200" r="150">
<stop offset="0" stop-color="#ff6cab" stop-opacity=".5"/><stop offset=".45" stop-color="#9d5cff" stop-opacity=".25"/>
<stop offset="1" stop-color="#4ea8f5" stop-opacity="0"/></radialGradient>
<clipPath id="aiInside"><rect x="40" y="56" width="176" height="140" rx="30"/></clipPath></defs>
<g clip-path="url(#aiInside)"><rect class="ai-sky" x="40" y="56" width="176" height="140" fill="url(#aiSkyFill)"/>
<circle class="ai-sun" cx="128" cy="200" r="58" fill="url(#aiSunFill)"/></g>`
        : `<path class="ai-trace" d="${FRAME_PATH}"/>`;
    const masks = dawn
        ? ''
        : `<div class="ai-masks">${MASKS.map(
              ({ window: w, mask: m, origin }) =>
                  `<div class="ai-window" style="left:${w.x}px;top:${w.y}px;width:${w.w}px;height:${w.h}px">` +
                  `<div class="ai-mask" style="left:${m.x - w.x}px;top:${m.y - w.y}px;width:${m.w}px;` +
                  `height:${m.h}px;transform-origin:${origin}"></div></div>`
          ).join('')}</div>`;
    return (
        `<div class="ai-scene"><div class="ai-mark-box">` +
        `<svg class="ai-mark" viewBox="0 0 256 256">${mark}</svg>${masks}</div>` +
        `<span class="ai-name${dawn ? ' ai-shim' : ''}">${letters}</span></div>`
    );
}
