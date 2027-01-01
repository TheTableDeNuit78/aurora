/**
 * The custom property the Films and Series scroller reads for its
 * `scroll-padding-top` (`category-showcase.scss`): the sticky header's own
 * height, under the bar.
 */
export const CATALOG_HEADER_BLOCK = '--catalog-header-block';

/** The two pages it heads. */
export type CatalogHeaderPage = 'vod' | 'series';

/** The last header read, on either page: one never opened starts with it. */
let lastHeight = 0;

/**
 * Then each page starts with its own. With the other's, the way back that puts
 * a title at its place (`catalog-top-title-return.ts`) wrote the right one in
 * the frame that opens the page, all it holds restyled a second time
 * (5-FILMS-RETOUR-EN-TETE-D-UNE-AUTRE-PAGE-F3).
 */
const pageHeights = new Map<CatalogHeaderPage, number>();

/** Once this frame is drawn, half a second later at most. Returns its cancel. */
function onceDrawn(run: () => void): () => void {
    if (typeof requestIdleCallback === 'function') {
        const idle = requestIdleCallback(run, { timeout: 500 });
        return () => cancelIdleCallback(idle);
    }
    const timer = setTimeout(run);
    return () => clearTimeout(timer);
}

/** Written only when it changes: each write restyles the whole scroller. */
function writeLine(scroller: HTMLElement, height: number): void {
    lastHeight = height;
    const line = `${height}px`;
    if (scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK) !== line) {
        scroller.style.setProperty(CATALOG_HEADER_BLOCK, line);
    }
}

/**
 * The line read now, for a list put back at its place before the browser's
 * first layout tells the observer below (`catalog-list-back.ts`): with the
 * 72px of an unread header, the title came back that far from its place.
 */
export function readCatalogHeaderLine(page: HTMLElement): void {
    const header = page.querySelector<HTMLElement>('.catalog-showcase-header');
    const height = header?.getBoundingClientRect().height ?? 0;
    if (header?.parentElement && height > 0) {
        writeLine(header.parentElement, height);
    }
}

/**
 * 4-12 (C123 2, Hugo, 24 Nov 2026: « deux oui »): the line the cards scroll
 * under is the sticky header's real bottom. Focus scrolling stops there, and
 * a new cover size brings the title at the top back to it
 * (`grid-top-title.ts`). The header grows a row when its toolbar wraps (the
 * count goes to its own row at 1600px), so its height is read as it changes,
 * never written down: a fixed 72px left the top row's first pixels under it.
 *
 * `lead` is the page's top (the showcase and the title); the header is its
 * sibling, and their parent is the box that scrolls. Returns the cleanup.
 *
 * Nothing drawn reads the line, only what scrolls later. So a height read
 * waits for its frame to be drawn: written at once, it restyled all the
 * scroller holds a second time in the frame that opens Films or Series (505
 * elements, 10 ms, 5-FILMS-SERIES-IMAGE-PLUS-TARD-QU-EN-NOVEMBRE-F5). And the
 * next page starts with it, before its first layout: nothing left to write.
 * `page` says which one: each starts with its own last height.
 */
export function watchCatalogHeaderLine(
    lead: HTMLElement,
    page: CatalogHeaderPage,
    Observer: typeof ResizeObserver | undefined = globalThis.ResizeObserver
): () => void {
    const scroller = lead.parentElement;
    const header = scroller?.querySelector<HTMLElement>(
        ':scope > .catalog-showcase-header'
    );
    if (!scroller || !header || !Observer) {
        return () => undefined;
    }
    // A page drawn ahead of the click (`grid-rehearsal.ts`) is as wide as its
    // box, and its header as tall: no next page may start with that height.
    if (lead.closest('[data-rehearsal]')) {
        return () => undefined;
    }
    const known = pageHeights.get(page) ?? lastHeight;
    // Read on this very page already: that line stands.
    if (known && !scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)) {
        writeLine(scroller, known);
    }
    let cancel: (() => void) | undefined;
    const observer = new Observer(([entry]) => {
        const height =
            entry?.borderBoxSize?.[0]?.blockSize ?? header.offsetHeight;
        // Not laid out (a page kept aside, `KeptTabPages`): its line stands,
        // and the next page starts with it.
        if (height === 0) return;
        cancel?.();
        cancel = onceDrawn(() => {
            pageHeights.set(page, height);
            writeLine(scroller, height);
        });
    });
    observer.observe(header, { box: 'border-box' });
    return () => {
        cancel?.();
        observer.disconnect();
        scroller.style.removeProperty(CATALOG_HEADER_BLOCK);
    };
}
