import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    CATALOG_HEADER_BLOCK,
    readCatalogHeaderLine,
    watchCatalogHeaderLine,
} from './catalog-header-line';

type Callback = (entries: Partial<ResizeObserverEntry>[]) => void;

/** A ResizeObserver the test drives by hand. */
class FakeObserver {
    static last: FakeObserver | null = null;
    observed: { target: Element; options?: ResizeObserverOptions }[] = [];
    disconnected = false;

    constructor(readonly callback: Callback) {
        FakeObserver.last = this;
    }

    observe(target: Element, options?: ResizeObserverOptions): void {
        this.observed.push({ target, options });
    }

    disconnect(): void {
        this.disconnected = true;
    }

    unobserve(): void {
        // Not used.
    }

    resize(blockSize?: number): void {
        this.callback([
            blockSize === undefined
                ? {}
                : { borderBoxSize: [{ blockSize, inlineSize: 1000 }] },
        ]);
    }
}

const Observer = FakeObserver as unknown as typeof ResizeObserver;

/** The page's scroller: its top (showcase and title), then the header. */
function page(withHeader = true) {
    const scroller = document.createElement('div');
    const lead = document.createElement('div');
    lead.className = 'catalog-showcase-lead';
    scroller.append(lead);
    const header = document.createElement('div');
    if (withHeader) {
        header.className = 'catalog-showcase-header';
        scroller.append(header);
    }
    return { scroller, lead, header };
}

describe('the line the cards scroll under: the header’s real bottom (4-12)', () => {
    beforeEach(() => (FakeObserver.last = null));

    it('writes the header’s border-box height on its scroller, as it changes', () => {
        const { scroller, lead, header } = page();
        watchCatalogHeaderLine(lead, Observer);

        const observer = FakeObserver.last as FakeObserver;
        expect(observer.observed).toEqual([
            { target: header, options: { box: 'border-box' } },
        ]);
        observer.resize(97.5);
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe(
            '97.5px'
        );
        // The toolbar back on one row: the line follows.
        observer.resize(68);
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe(
            '68px'
        );
    });

    it('reads its offset height where the browser gives no box size', () => {
        const { scroller, lead, header } = page();
        Object.defineProperty(header, 'offsetHeight', { value: 84 });
        watchCatalogHeaderLine(lead, Observer);

        (FakeObserver.last as FakeObserver).resize();
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe(
            '84px'
        );
    });

    // 5-FICHE-QUITTEE-LISTE-REVIENT-F3: the list is put back at its place
    // before the first layout: the line is read then, and written once.
    it('reads it at once when asked, and writes it again only when it changed', () => {
        const { scroller, lead, header } = page();
        const host = document.createElement('div');
        host.append(scroller);
        let height = 0;
        header.getBoundingClientRect = () => ({ height }) as DOMRect;
        const written = jest.spyOn(scroller.style, 'setProperty');
        const line = () =>
            scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK);

        // Not laid out yet (a hidden page): the 72px stand.
        readCatalogHeaderLine(host);
        expect(line()).toBe('');
        height = 97.5;
        readCatalogHeaderLine(host);
        expect(line()).toBe('97.5px');
        readCatalogHeaderLine(host);
        watchCatalogHeaderLine(lead, Observer);
        (FakeObserver.last as FakeObserver).resize(97.5);
        expect(written).toHaveBeenCalledTimes(1);

        header.remove();
        expect(() => readCatalogHeaderLine(host)).not.toThrow();
    });

    it('stops watching when the page leaves, and takes its line back', () => {
        const { scroller, lead } = page();
        const stop = watchCatalogHeaderLine(lead, Observer);
        const observer = FakeObserver.last as FakeObserver;
        observer.resize(97.5);

        stop();
        expect(observer.disconnected).toBe(true);
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe('');
    });

    it('watches nothing without a header, or without ResizeObserver', () => {
        const { lead } = page(false);
        expect(() => watchCatalogHeaderLine(lead, Observer)()).not.toThrow();
        expect(FakeObserver.last).toBeNull();

        const other = page();
        expect(() =>
            watchCatalogHeaderLine(other.lead, undefined)()
        ).not.toThrow();
        expect(
            other.scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)
        ).toBe('');
    });

    it('stops a focused card under that line, 72px only until it is read', () => {
        // One line, whatever the formatter's line breaks.
        const styles = readFileSync(
            resolve(__dirname, 'category-showcase.scss'),
            'utf8'
        )
            .replace(/\s+/g, ' ')
            .replace(/\( /g, '(')
            .replace(/ \)/g, ')');
        expect(styles).toContain(
            `--grid-list-card-scroll-margin: var(${CATALOG_HEADER_BLOCK}, 72px);`
        );
        // 4-FILMS-TAB-EN-TETE-SAUTE-F4: the scroller pads the bar alone — the
        // header inside it padded out too made Tab jump 421px to its buttons.
        expect(styles).toContain(
            'scroll-padding-top: var(--workspace-bar-band, 0px);'
        );
        expect(styles).not.toMatch(
            /scroll-padding-top: calc\(var\(--workspace-bar-band/
        );
        // The cards are the grid's: a selector of this encapsulated sheet
        // would never reach them (the custom property above does).
        expect(styles).not.toContain('mat-card');
    });

    it('stops a filter state’s buttons under that line too, without the grid (4-FILMS-TAB-EN-TETE-SAUTE-F4)', () => {
        // Without the grid the page scrolls under the same sticky header; its
        // padding is the bar's alone, so the state's buttons keep the
        // header's height as their own margin.
        const styles = readFileSync(
            resolve(__dirname, 'category-showcase.scss'),
            'utf8'
        )
            .replace(/\s+/g, ' ')
            .replace(/\( /g, '(')
            .replace(/ \)/g, ')');
        expect(styles).toContain(
            `.category-content-layout--showcase > .watch-filter-state button { scroll-margin-top: var(${CATALOG_HEADER_BLOCK}, 72px); }`
        );
    });
});
