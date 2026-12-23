/**
 * 4b-1 b — the page of the PC's mini out of the app
 * (`notes/maquettes-validees/mini.html`, frame 2, l. 154-184), built in the
 * little window (`inline-player-mini-float.ts`) with Aurora's own document
 * tools: « Aurora », the pin « Toujours au-dessus », ✕; the picture with its
 * « Direct » pill, its title, its line and its thin bar; then pause, the
 * sound, the time and « Ouvrir Aurora ». Only fixed markup goes through
 * `innerHTML` (the icons); every word is text.
 *
 * Idea 2 — the window pulled bigger, the picture takes all the room; on it,
 * while the mouse is over the window: ten seconds back and on, what comes
 * next, the subtitles. The mock-up is untouched the rest of the time.
 */

/** Its words, already translated. */
export interface MiniFloatTexts {
    readonly live: string;
    readonly play: string;
    readonly pause: string;
    readonly mute: string;
    readonly unmute: string;
    readonly onTop: string;
    readonly openApp: string;
    readonly close: string;
    readonly back: string;
    readonly forward: string;
    readonly nextEpisode: string;
    readonly nextChannel: string;
    readonly subtitles: string;
}

/** What the page is made of: the parts the little window writes. */
export interface MiniFloatParts {
    readonly pin: HTMLButtonElement;
    readonly canvas: HTMLCanvasElement;
    readonly live: HTMLElement;
    readonly title: HTMLElement;
    readonly line: HTMLElement;
    readonly bar: HTMLElement;
    readonly fill: HTMLElement;
    readonly toggle: HTMLButtonElement;
    readonly sound: HTMLButtonElement;
    readonly time: HTMLElement;
    /** The subtitle lines, over the picture (`MiniFloatLines`). */
    readonly lines: HTMLElement;
    readonly back: HTMLButtonElement;
    readonly forward: HTMLButtonElement;
    readonly next: HTMLButtonElement;
    readonly subtitles: HTMLButtonElement;
}

/** On the page's root while the mouse is over the window: its buttons show. */
export const MINI_FLOAT_POINTER_CLASS = 'souris';

export interface MiniFloatPageOptions {
    readonly texts: MiniFloatTexts;
    /** Aurora's font (`font-family` of the mini); empty: the mock-up's. */
    readonly fontFamily: string;
    /** Aurora's `--pc-progress` (the bar's colour); empty: the mock-up's. */
    readonly progressColor: string;
    /** The buttons, by their `data-testid`'s end. */
    readonly on: {
        readonly pin: () => void;
        readonly close: () => void;
        readonly toggle: () => void;
        readonly sound: () => void;
        readonly openApp: () => void;
        readonly back: () => void;
        readonly forward: () => void;
        readonly next: () => void;
        readonly subtitles: () => void;
    };
}

const svg = (size: number, body: string): string =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const SOUND_STROKE =
    'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"';
const SPEAKER = '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>';
/** The frame 1's own (`inline-player-mini-desktop.component.html`). */
export const MINI_FLOAT_ICON_PLAY = svg(
    13,
    '<path fill="currentColor" d="M8 5v14l11-7z"/>'
);
export const MINI_FLOAT_ICON_PAUSE = svg(
    13,
    '<path fill="currentColor" d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>'
);
/** mini.html:70 (`#son`); cut: the speaker crossed. */
export const MINI_FLOAT_ICON_SOUND = svg(
    15,
    `<g ${SOUND_STROKE}>${SPEAKER}<path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></g>`
);
export const MINI_FLOAT_ICON_MUTED = svg(
    15,
    `<g ${SOUND_STROKE}>${SPEAKER}<path d="M16 9.5l5 5M21 9.5l-5 5"/></g>`
);
/** mini.html:73 (`#dessus`). */
const ICON_ON_TOP = svg(
    12,
    '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><rect x="11.5" y="11" width="7" height="5.5" rx="1.2" fill="currentColor"/></g>'
);
/** mini.html:72 (`#croix`). */
const ICON_CLOSE = svg(
    12,
    '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/>'
);
/** mini.html:71 (`#agrandir`). */
const ICON_OPEN = svg(
    13,
    '<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6"/>'
);

/** The app's own ten seconds (`inline-player-mini.component.html`). */
const tenSeconds = (arrow: string, x: number): string =>
    svg(
        22,
        `<path ${SOUND_STROKE} d="${arrow}"/><text x="${x}" y="15" fill="currentColor" font-size="6.5" font-weight="700" text-anchor="middle">10</text>`
    );
const ICON_BACK = tenSeconds('M5 12a7 7 0 1 0 2.05-4.95M6.5 3.5v4h4', 12.2);
const ICON_FORWARD = tenSeconds(
    'M19 12a7 7 0 1 1-2.05-4.95M17.5 3.5v4h-4',
    11.8
);
const ICON_NEXT = svg(
    18,
    '<path fill="currentColor" d="M6 5v14l9.5-7zM16 5h2.5v14H16z"/>'
);
const ICON_SUBTITLES = svg(
    18,
    `<path ${SOUND_STROKE} d="M5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5zM7 11h4M14 11h3M7 15h2M12 15h5"/>`
);

/**
 * mini.html:10, 32-33, 37, 40-41, 52-54, 61-62, 154-156, 171-183, at the
 * pixel; the bar takes the player's colour (`--pc-progress`, as the frame 1).
 * The window's corners and shadow are Windows 11's: a transparent window
 * drawing the mock-up's 14 px and its shadow would take the clicks 80 px
 * around it and lose Windows' own move and shadow.
 */
const STYLE = `
*{box-sizing:border-box}
html,body{height:100%;margin:0;overflow:hidden}
body{display:flex;flex-direction:column;border:1px solid #3a3a47;background:#131318;color:#eeeef2;user-select:none;-webkit-user-select:none}
button{-webkit-app-region:no-drag;app-region:no-drag}
button:focus-visible{outline:2px solid #957bff;outline-offset:2px}
.haut{display:flex;flex-shrink:0;align-items:center;gap:8px;height:38px;padding:0 8px 0 14px;border-bottom:1px solid rgba(238,238,242,0.05);color:#b6b6c4;font-size:12.5px;-webkit-app-region:drag;app-region:drag}
.marque{color:#eeeef2;font-weight:700}
.esp{flex-grow:1}
.epingle{display:inline-flex;align-items:center;gap:6px;height:26px;margin:0;padding:0 10px;border:0;border-radius:999px;background:linear-gradient(120deg,#6a5cff,#914ff1);color:#fff;font:inherit;font-size:11.5px;font-weight:600;white-space:nowrap;cursor:pointer}
.epingle[aria-pressed="false"]{background:#1a1a22;color:#eeeef2;box-shadow:inset 0 0 0 1px #3a3a47}
.epingle[aria-pressed="false"]:hover{background:#24242e}
.rond{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;width:36px;height:36px;margin:0;padding:0;border:1px solid #3a3a47;border-radius:999px;background:rgba(14,14,18,0.5);color:#eeeef2;cursor:pointer;transition:background .2s,border-color .2s}
.rond:hover,.rond:focus-visible{border-color:#957bff;background:#1a1a22}
.rond.petit{width:28px;height:28px}
.image{position:relative;flex:1;min-height:0;container-type:size;overflow:hidden;background:#000;-webkit-app-region:drag;app-region:drag}
.image canvas{position:absolute;inset:0;display:block;width:100%;height:100%}
.direct{position:absolute;left:14px;top:13px;display:inline-flex;align-items:center;gap:7px;padding:4px 11px 4px 9px;border-radius:999px;background:rgba(14,14,18,0.7);font-size:11.5px;font-weight:600;letter-spacing:.04em}
.direct i{width:7px;height:7px;border-radius:999px;background:#957bff;box-shadow:0 0 0 3px rgba(149,123,255,0.25)}
.ombre{position:absolute;left:0;right:0;bottom:0;height:90px;background:linear-gradient(180deg,transparent,rgba(14,14,18,0.92))}
.quoi{position:absolute;left:14px;right:14px;bottom:28px}
.quoi b{display:block;overflow:hidden;font-size:15px;font-weight:600;white-space:nowrap;text-overflow:ellipsis}
.quoi span{display:block;margin-top:2px;overflow:hidden;color:#9494a4;font-size:12.5px;white-space:nowrap;text-overflow:ellipsis}
.barre{position:absolute;left:14px;right:14px;bottom:14px;display:block;height:3px;overflow:hidden;border-radius:999px;background:rgba(238,238,242,0.14)}
.barre span{display:block;width:100%;height:100%;border-radius:999px;background:var(--pc-progress,linear-gradient(90deg,#6a5cff,#ff6cab));transform-origin:left center}
.lignes{position:absolute;left:14px;right:14px;bottom:72px;font-size:calc(max(13px,5cqh)*var(--taille,1));line-height:1.3;text-align:center;white-space:pre-line;pointer-events:none}
.lignes>span{display:table;margin:0 auto 2px;padding:1px 6px;background:rgba(8,8,8,0.8);color:var(--couleur,#fff)}
.lignes>img{display:block;width:calc(max(270px,min(100cqh,100cqw/var(--film)))*var(--part));max-width:100%;aspect-ratio:var(--forme);margin:0 auto 2px}
.gestes{position:absolute;left:0;right:0;top:50%;display:flex;justify-content:center;gap:12px;transform:translateY(-50%);opacity:0;transition:opacity .2s ease-out -16ms;}
.${MINI_FLOAT_POINTER_CLASS} .gestes,body:hover .gestes,.gestes:focus-within{opacity:1}
.gestes .rond{width:40px;height:40px;background:rgba(14,14,18,0.72)}
.gestes .rond:hover,.gestes .rond:focus-visible{background:#1a1a22}
.gestes .rond[aria-pressed="true"]{border-color:transparent;background:linear-gradient(120deg,#6a5cff,#914ff1)}
.rangee{display:flex;flex-shrink:0;align-items:center;gap:8px;height:56px;padding:10px 12px}
.temps{flex-grow:1;min-width:0;overflow:hidden;color:#9494a4;font-size:12.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.ouvrir{display:inline-flex;flex-shrink:0;align-items:center;gap:9px;margin:0;padding:8px 14px;border:1px solid #3a3a47;border-radius:999px;background:#1a1a22;color:#eeeef2;font:inherit;font-size:13px;font-weight:600;white-space:nowrap;cursor:pointer;transition:background .2s}
.ouvrir:hover{background:#24242e}
[hidden]{display:none!important}
@media (prefers-reduced-motion: reduce){.rond,.ouvrir,.gestes{transition:none}}
`;

const URL_IN_CSS = /url\((['"]?)([^'")]+)\1\)/g;

/**
 * Aurora's `@font-face` rules, their addresses made whole: the little
 * window shares Aurora's origin (about:blank), not its sheets' folders.
 */
export function miniFloatFontFaces(doc: Document): string {
    const faces: string[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
        let rules: CSSRuleList;
        try {
            rules = sheet.cssRules;
        } catch {
            continue;
        }
        const base = sheet.href ?? doc.baseURI;
        for (const rule of Array.from(rules)) {
            if (!rule.cssText.startsWith('@font-face')) {
                continue;
            }
            faces.push(
                rule.cssText.replace(URL_IN_CSS, (whole, _quote, address) => {
                    if (/^(data|blob):/i.test(address)) {
                        return whole;
                    }
                    try {
                        return `url("${new URL(address, base).href}")`;
                    } catch {
                        return whole;
                    }
                })
            );
        }
    }
    return faces.join('\n');
}

/**
 * The picture inside the canvas, whole and centred (`contain`, as the
 * `<video>` of the frame 1).
 */
export function miniFloatContain(
    videoWidth: number,
    videoHeight: number,
    width: number,
    height: number
): { x: number; y: number; width: number; height: number } {
    const scale = Math.min(width / videoWidth, height / videoHeight);
    const drawnWidth = videoWidth * scale;
    const drawnHeight = videoHeight * scale;
    return {
        x: (width - drawnWidth) / 2,
        y: (height - drawnHeight) / 2,
        width: drawnWidth,
        height: drawnHeight,
    };
}

/** The page into the little window's document (`doc`). */
export function buildMiniFloatPage(
    doc: Document,
    aurora: Document,
    options: MiniFloatPageOptions
): MiniFloatParts {
    const { texts, on } = options;
    const make = <K extends keyof HTMLElementTagNameMap>(
        tag: K,
        className: string,
        parent: Element,
        testId?: string
    ): HTMLElementTagNameMap[K] => {
        const element = doc.createElement(tag);
        if (className) {
            element.className = className;
        }
        if (testId) {
            element.setAttribute('data-testid', testId);
        }
        parent.appendChild(element);
        return element;
    };
    const button = (
        className: string,
        parent: Element,
        name: keyof MiniFloatPageOptions['on'],
        testId: string
    ): HTMLButtonElement => {
        const made = make('button', className, parent, testId);
        made.type = 'button';
        made.addEventListener('click', () => on[name]());
        return made;
    };

    doc.title = 'Aurora';
    doc.documentElement.lang = aurora.documentElement.lang;
    make('style', '', doc.head).textContent =
        `${miniFloatFontFaces(aurora)}\n${STYLE}`;
    const root = doc.body;
    root.style.fontFamily =
        options.fontFamily.trim() || "'Familjen Grotesk', sans-serif";
    if (options.progressColor.trim()) {
        root.style.setProperty('--pc-progress', options.progressColor.trim());
    }

    // mini.html:171 — « Aurora », the pin, ✕.
    const top = make('div', 'haut', root);
    make('span', 'marque', top).textContent = 'Aurora';
    make('span', 'esp', top);
    const pin = button('epingle', top, 'pin', 'mini-float-pin');
    pin.innerHTML = ICON_ON_TOP;
    pin.append(texts.onTop);
    pin.setAttribute('aria-pressed', 'true');
    const close = button('rond petit', top, 'close', 'mini-float-close');
    close.innerHTML = ICON_CLOSE;
    close.setAttribute('aria-label', texts.close);

    // mini.html:172-177 — the picture, its pill, shade, words and bar.
    const picture = make('div', 'image', root);
    const canvas = make('canvas', '', picture, 'mini-float-picture');
    canvas.setAttribute('aria-hidden', 'true');
    const live = make('span', 'direct', picture, 'mini-float-live');
    live.appendChild(doc.createElement('i'));
    live.append(texts.live);
    make('span', 'ombre', picture);
    const what = make('span', 'quoi', picture);
    const title = make('b', '', what, 'mini-float-title');
    const line = make('span', '', what, 'mini-float-line');
    const bar = make('span', 'barre', picture);
    bar.setAttribute('aria-hidden', 'true');
    const fill = make('span', '', bar, 'mini-float-progress');

    // Idea 2 — the subtitle lines, and the buttons over them.
    const lines = make('span', 'lignes', picture, 'mini-float-lines');
    const extras = make('span', 'gestes', picture);
    const extra = (
        name: 'back' | 'forward' | 'next' | 'subtitles',
        icon: string,
        label: string
    ): HTMLButtonElement => {
        const made = button('rond', extras, name, `mini-float-${name}`);
        made.innerHTML = icon;
        made.setAttribute('aria-label', label);
        made.hidden = true;
        return made;
    };
    const back = extra('back', ICON_BACK, texts.back);
    const forward = extra('forward', ICON_FORWARD, texts.forward);
    const next = extra('next', ICON_NEXT, texts.nextEpisode);
    const subtitles = extra('subtitles', ICON_SUBTITLES, texts.subtitles);

    // mini.html:178-183 — pause, the sound, the time, « Ouvrir Aurora ».
    const row = make('div', 'rangee', root);
    const toggle = button('rond', row, 'toggle', 'mini-float-toggle');
    const sound = button('rond', row, 'sound', 'mini-float-sound');
    const time = make('span', 'temps', row, 'mini-float-time');
    const open = button('ouvrir', row, 'openApp', 'mini-float-open-app');
    open.innerHTML = ICON_OPEN;
    open.append(texts.openApp);

    return {
        pin,
        canvas,
        live,
        title,
        line,
        bar,
        fill,
        toggle,
        sound,
        time,
        lines,
        back,
        forward,
        next,
        subtitles,
    };
}
