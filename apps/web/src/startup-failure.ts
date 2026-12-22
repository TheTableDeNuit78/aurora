/**
 * 4-28 (Idée 64 ; Hugo, 9 Dec 2026 at 20:50: « Un écran « Aurora n'a pas pu
 * démarrer » avec la cause et « Réessayer », au lieu d'une fenêtre vide. »).
 *
 * When the start fails (`main.ts`'s catch: a provider, an initializer or the
 * root component threw), index.html's waiting splash used to spin for ever.
 * This screen takes its place, on the old app's failed start (C531, RELEVE.md
 * § E n° 3 ; `App.tsx:327-342`, `styles.css:526-537, 8579-8592`): the warning
 * triangle, the title, the cause (the error's own words), what to do, all in
 * the dim ink, « Réessayer » as the main button (a new start: the page loads
 * again) and the technical detail, folded (the old one had none).
 *
 * Angular is down, so it is plain DOM. It takes the theme from what is already
 * there without Angular: the preset early-theme.ts put on <body> and the
 * global stylesheet's `--app-*` tokens. It is a lazy chunk, fetched only on a
 * failure: nothing at the start. The error's words go in as text, never as
 * markup.
 */

export const STARTUP_FAILURE_ID = 'startup-failure';

/** The longest cause shown; the detail keeps everything. */
const CAUSE_MAX = 300;

interface StartupFailureTexts {
    readonly lang: 'fr' | 'en';
    readonly title: string;
    readonly message: string;
    readonly hint: string;
    readonly retry: string;
    readonly details: string;
}

const FRENCH: StartupFailureTexts = {
    lang: 'fr',
    title: 'Aurora n’a pas pu démarrer',
    message: 'Une erreur l’a arrêtée pendant son démarrage :',
    hint: 'Réessaie. Si ça recommence, ferme Aurora puis rouvre-la.',
    retry: 'Réessayer',
    details: 'Détail technique',
};

const ENGLISH: StartupFailureTexts = {
    lang: 'en',
    title: 'Aurora could not start',
    message: 'An error stopped it while it was starting:',
    hint: 'Try again. If it happens again, close Aurora and open it again.',
    retry: 'Try again',
    details: 'Technical details',
};

/** French unless the kept language is English (a first start is French, C33 A). */
export function startupFailureTexts(
    language: string | null | undefined
): StartupFailureTexts {
    return language?.toLowerCase().startsWith('en') ? ENGLISH : FRENCH;
}

function textOf(value: unknown): string {
    try {
        return String(value);
    } catch {
        return Object.prototype.toString.call(value);
    }
}

/** The cause in one line: the error's message, else what was thrown. */
export function startupFailureCause(error: unknown): string {
    const raw =
        error instanceof Error
            ? error.message || error.name
            : typeof error === 'string'
              ? error
              : textOf(error);
    const line =
        raw
            .split('\n')
            .map((part) => part.trim())
            .find((part) => part.length > 0) ?? '';
    const cause = line || textOf(error);
    return cause.length > CAUSE_MAX
        ? `${cause.slice(0, CAUSE_MAX - 1).replace(/\s+$/, '')}…`
        : cause;
}

/** The whole error: its stack (or name and message), then each `cause`. */
export function startupFailureDetail(error: unknown): string {
    const parts: string[] = [];
    const seen = new Set<unknown>();
    let current: unknown = error;
    while (current !== undefined && current !== null && !seen.has(current)) {
        seen.add(current);
        if (current instanceof Error) {
            const head = `${current.name}: ${current.message}`;
            const stack = current.stack ?? '';
            parts.push(
                stack.includes(current.message)
                    ? stack
                    : `${head}\n${stack}`.trim()
            );
            current = (current as { cause?: unknown }).cause;
        } else {
            parts.push(textOf(current));
            current = undefined;
        }
    }
    return parts.join('\nCaused by: ');
}

// `.splash.splashError` (centred both ways, the dim ink, 12px apart, 24px
// round), its 18px bold title, its words at most 460px wide; the button is
// `.btn.primary` (the accent's gradient at 160 %, sliding under the mouse);
// the detail is the crash card's (`.crashDetails`), its lines wrapping.
const STYLE = `
#${STARTUP_FAILURE_ID}{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;box-sizing:border-box;overflow:auto;text-align:center;background:var(--app-page-bg,#1f1f23);color:var(--app-muted-color,#9494a4);font-family:var(--app-font-family,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif);font-size:14px;line-height:1.5}
#${STARTUP_FAILURE_ID} svg{flex:none;display:block;width:28px;height:28px}
#${STARTUP_FAILURE_ID} h1{margin:0;font-size:18px;font-weight:700;line-height:1.5;color:inherit}
#${STARTUP_FAILURE_ID} p{margin:0;max-width:460px;overflow-wrap:anywhere}
#${STARTUP_FAILURE_ID} .hint{font-size:12px}
#${STARTUP_FAILURE_ID} button{display:inline-flex;align-items:center;gap:6px;padding:8px 13px;border:1px solid transparent;border-radius:9px;background:var(--app-toolbar-on-bg,var(--app-cta-bg,#6a5cff));background-size:160% 160%;background-position:0% 50%;box-shadow:var(--app-toolbar-on-shadow,none);color:var(--app-cta-fg,#fff);font:inherit;font-size:14px;line-height:1.5;white-space:nowrap;cursor:pointer;transition:background-position 220ms,box-shadow 130ms,transform 130ms}
#${STARTUP_FAILURE_ID} button:hover{background-position:100% 50%;box-shadow:var(--app-toolbar-on-hover-shadow,none)}
#${STARTUP_FAILURE_ID} button:active{transform:translateY(1px)}
#${STARTUP_FAILURE_ID} button:focus-visible{outline:2px solid var(--app-focus-ring,var(--app-selection-color,#7c6cff));outline-offset:2px}
#${STARTUP_FAILURE_ID} details{width:min(100%,520px);text-align:left}
#${STARTUP_FAILURE_ID} summary{cursor:pointer}
#${STARTUP_FAILURE_ID} pre{max-height:220px;margin:1em 0;padding:10px;overflow:auto;border:1px solid var(--app-separator,#24242e);border-radius:9px;background:var(--app-widget-bg,#1a1a22);font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
`;

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Lucide's `triangle-alert`, the drawing `<mat-icon svgIcon="warning">` shows
 * (`libs/ui/icons`): drawn here, in the page, so there is nothing to load
 * and nothing that moves when it arrives. Its spec keeps it the registry's.
 */
export const STARTUP_FAILURE_ICON_PATHS: readonly string[] = [
    'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
    'M12 9v4',
    'M12 17h.01',
];

function drawWarning(doc: Document): SVGSVGElement {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    const attributes: Record<string, string> = {
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
        focusable: 'false',
    };
    for (const [name, value] of Object.entries(attributes)) {
        svg.setAttribute(name, value);
    }
    for (const d of STARTUP_FAILURE_ICON_PATHS) {
        const path = doc.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        svg.append(path);
    }
    return svg;
}

function element<K extends keyof HTMLElementTagNameMap>(
    doc: Document,
    tag: K,
    props: Partial<Record<'className' | 'id' | 'textContent', string>> = {}
): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    Object.assign(node, props);
    return node;
}

/**
 * Puts the screen in place of the waiting splash and focuses « Réessayer ».
 * A second call (a second failure in the same start) keeps the first screen.
 */
export function showStartupFailure(
    doc: Document,
    error: unknown,
    language: string | null | undefined,
    retry: () => void
): HTMLElement {
    const shown = doc.getElementById(STARTUP_FAILURE_ID);
    if (shown) return shown;

    const texts = startupFailureTexts(language);
    const style = element(doc, 'style');
    style.textContent = STYLE;
    doc.head.append(style);

    const screen = element(doc, 'section', { id: STARTUP_FAILURE_ID });
    screen.lang = texts.lang;
    screen.setAttribute('aria-labelledby', `${STARTUP_FAILURE_ID}-title`);
    screen.dataset['testId'] = STARTUP_FAILURE_ID;

    const icon = drawWarning(doc);
    const title = element(doc, 'h1', {
        id: `${STARTUP_FAILURE_ID}-title`,
        textContent: texts.title,
    });
    const message = element(doc, 'p', {
        id: `${STARTUP_FAILURE_ID}-message`,
        textContent: texts.message,
    });
    const cause = element(doc, 'p', {
        id: `${STARTUP_FAILURE_ID}-cause`,
        className: 'cause',
        textContent: startupFailureCause(error),
    });
    cause.dataset['testId'] = `${STARTUP_FAILURE_ID}-cause`;
    const hint = element(doc, 'p', {
        className: 'hint',
        textContent: texts.hint,
    });

    const button = element(doc, 'button', { textContent: texts.retry });
    button.type = 'button';
    button.dataset['testId'] = `${STARTUP_FAILURE_ID}-retry`;
    button.setAttribute(
        'aria-describedby',
        `${STARTUP_FAILURE_ID}-message ${STARTUP_FAILURE_ID}-cause`
    );
    button.addEventListener('click', () => retry());

    const details = element(doc, 'details');
    const summary = element(doc, 'summary', { textContent: texts.details });
    const pre = element(doc, 'pre', {
        textContent: startupFailureDetail(error),
    });
    pre.dataset['testId'] = `${STARTUP_FAILURE_ID}-detail`;
    details.append(summary, pre);

    screen.append(icon, title, message, cause, hint, button, details);
    doc.getElementById('initial-splash')?.remove();
    doc.body.append(screen);
    button.focus();
    return screen;
}
