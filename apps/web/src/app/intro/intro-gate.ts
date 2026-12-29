/**
 * Whether the startup intro plays (Hugo, 17 Nov 2026, point « l'intro
 * Allumage, sans saccade »). Imported eagerly by `main.ts`, so it stays tiny:
 * the intro itself is a lazy chunk, loaded only when this says yes.
 *
 * - reduced motion: never — the app opens straight away;
 * - `sessionStorage['aurora:intro']`: `'off'` skips it, `'on'` plays it even
 *   under automation (the Electron e2e preload writes `'off'`; the intro's own
 *   e2e writes `'on'`);
 * - a reload (F5, a renderer recovered after a crash): never — it greets a
 *   start, not a refresh;
 * - under automation (`navigator.webdriver`): never, unless asked.
 */
export const INTRO_SWITCH_KEY = 'aurora:intro';

export function shouldPlayStartupIntro(
    win: Window,
    rendererReload: boolean
): boolean {
    if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        return false;
    }
    let forced: string | null = null;
    try {
        forced = win.sessionStorage.getItem(INTRO_SWITCH_KEY);
    } catch {
        // Opaque origins have no storage: decide without the switch.
    }
    if (forced === 'off') return false;
    if (forced === 'on') return true;
    if (rendererReload) return false;
    const [navigation] = (win.performance?.getEntriesByType?.('navigation') ??
        []) as PerformanceNavigationTiming[];
    if (navigation?.type === 'reload' || navigation?.type === 'back_forward') {
        return false;
    }
    return !win.navigator.webdriver;
}

/**
 * « Aurora », the splash of index.html, goes at the frame after Angular's
 * first paint. In the PC's app it also waits for the intro to cover the page:
 * the home page, still empty, showed between the two. Under the intro it goes
 * at once, in the frame that shows it: a frame later, the page was drawn
 * again while the intro was getting ready.
 */
export async function dropSplash(
    win: Window,
    intro: Promise<unknown> | undefined
): Promise<void> {
    const drop = () => win.document.getElementById('initial-splash')?.remove();
    if (win.electron) {
        await intro;
        if (win.document.querySelector('.aurora-intro')) return drop();
    }
    win.requestAnimationFrame(drop);
}
