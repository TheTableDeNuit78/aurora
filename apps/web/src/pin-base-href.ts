/**
 * Pins `<base href>` to the absolute URL it resolves to when the page loads
 * (3R-ELECTRON-FR-JSON-ADRESSE-RELATIVE-F1).
 *
 * The packaged renderer is built with `<base href="./">` and Angular uses PATH
 * routing over `file://`, so every navigation changes the document URL to
 * `file:///…/web/workspace/…`. Chromium resolves a relative base against the
 * CURRENT document URL, so `document.baseURI` followed the route: a language
 * picked in Settings asked for `…/web/workspace/settings/assets/i18n/fr.json`
 * (no file there — the page stayed in English), and every relative asset of a
 * template (`./assets/images/default-poster.png`, the loading screen's icon)
 * broke the same way once the user had moved.
 *
 * Read before anything navigates — the router, or `main.ts` restoring a
 * reloaded route with `history.replaceState` — the base resolves against
 * `index.html`, the renderer's own directory; written back absolute, it no
 * longer moves. Angular reads the same base for its routes
 * (`PathLocationStrategy`): the path it derives is unchanged. The web builds'
 * `<base href="/">` is already absolute in effect: written back as the
 * origin's root, nothing changes there.
 */
export function pinBaseHref(
    doc: Pick<Document, 'URL' | 'querySelector'>
): void {
    const base = doc.querySelector('base');
    const href = base?.getAttribute('href');
    if (!base || href === null || href === undefined) return;
    let absolute: string;
    try {
        absolute = new URL(href, doc.URL).href;
    } catch {
        return; // an unreadable base stays as it is
    }
    if (absolute !== href) base.setAttribute('href', absolute);
}
