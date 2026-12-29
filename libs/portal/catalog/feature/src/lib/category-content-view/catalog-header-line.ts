/**
 * The custom property the Films and Series scroller reads for its
 * `scroll-padding-top` (`category-showcase.scss`): the sticky header's own
 * height, under the bar.
 */
export const CATALOG_HEADER_BLOCK = '--catalog-header-block';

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
 */
export function watchCatalogHeaderLine(
    lead: HTMLElement,
    Observer: typeof ResizeObserver | undefined = globalThis.ResizeObserver
): () => void {
    const scroller = lead.parentElement;
    const header = scroller?.querySelector<HTMLElement>(
        ':scope > .catalog-showcase-header'
    );
    if (!scroller || !header || !Observer) {
        return () => undefined;
    }
    const observer = new Observer(([entry]) => {
        const height =
            entry?.borderBoxSize?.[0]?.blockSize ?? header.offsetHeight;
        scroller.style.setProperty(CATALOG_HEADER_BLOCK, `${height}px`);
    });
    observer.observe(header, { box: 'border-box' });
    return () => {
        observer.disconnect();
        scroller.style.removeProperty(CATALOG_HEADER_BLOCK);
    };
}
