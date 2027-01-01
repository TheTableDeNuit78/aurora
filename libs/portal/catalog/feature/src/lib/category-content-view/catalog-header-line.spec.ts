import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CATALOG_HEADER_BLOCK } from './catalog-header-line';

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
    let readCatalogHeaderLine: typeof import('./catalog-header-line').readCatalogHeaderLine;
    let watchCatalogHeaderLine: typeof import('./catalog-header-line').watchCatalogHeaderLine;

    beforeEach(async () => {
        // The heights read live as long as the app does: another test's would
        // already be on the page here, whatever order they are played in.
        jest.resetModules();
        ({ readCatalogHeaderLine, watchCatalogHeaderLine } =
            await import('./catalog-header-line'));
        FakeObserver.last = null;
        jest.useFakeTimers();
    });
    afterEach(() => jest.useRealTimers());

    /** The frame is drawn: what waited for it runs. */
    const drawn = () => jest.runOnlyPendingTimers();

    // 5-FILMS-SERIES-IMAGE-PLUS-TARD-QU-EN-NOVEMBRE-F5
    it('gives the next page that line before its first layout, with nothing left to write', () => {
        const first = page();
        watchCatalogHeaderLine(first.lead, 'vod', Observer);
        (FakeObserver.last as FakeObserver).resize(91.25);
        drawn();

        const next = page();
        const written = jest.spyOn(next.scroller.style, 'setProperty');
        watchCatalogHeaderLine(next.lead, 'vod', Observer);
        expect(written.mock.calls).toEqual([[CATALOG_HEADER_BLOCK, '91.25px']]);
        (FakeObserver.last as FakeObserver).resize(91.25);
        drawn();
        expect(written).toHaveBeenCalledTimes(1);

        // A page drawn ahead of the click is as wide as its box, its header as
        // tall: never the line of the next one.
        const ahead = page();
        const box = document.createElement('div');
        box.dataset['rehearsal'] = '';
        box.append(ahead.scroller);
        FakeObserver.last = null;
        expect(() =>
            watchCatalogHeaderLine(ahead.lead, 'vod', Observer)()
        ).not.toThrow();
        expect(FakeObserver.last).toBeNull();
    });

    // 5-FILMS-RETOUR-EN-TETE-D-UNE-AUTRE-PAGE-F3
    it('starts Films and Series each with its own header, whichever was read last', () => {
        const open = (type: 'vod' | 'series', height: number) => {
            const { scroller, lead } = page();
            const written = jest.spyOn(scroller.style, 'setProperty');
            const stop = watchCatalogHeaderLine(lead, type, Observer);
            const start = scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK);
            (FakeObserver.last as FakeObserver).resize(height);
            drawn();
            const writes = written.mock.calls.length;
            stop();
            return { start, writes };
        };
        open('vod', 91.25);
        open('series', 68);

        expect(open('vod', 91.25)).toEqual({ start: '91.25px', writes: 1 });
        expect(open('series', 68)).toEqual({ start: '68px', writes: 1 });
    });

    it('waits for the browser’s idle moment, half a second at most', () => {
        const idle: (() => void)[] = [];
        const scope = globalThis as Record<string, unknown>;
        const request = jest.fn((run: () => void) => idle.push(run));
        const cancelled = jest.fn();
        scope['requestIdleCallback'] = request;
        scope['cancelIdleCallback'] = cancelled;
        try {
            const { scroller, lead } = page();
            const stop = watchCatalogHeaderLine(lead, 'vod', Observer);
            (FakeObserver.last as FakeObserver).resize(83.5);
            expect(request).toHaveBeenCalledWith(expect.any(Function), {
                timeout: 500,
            });
            idle[0]();
            expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe(
                '83.5px'
            );
            (FakeObserver.last as FakeObserver).resize(84.5);
            stop();
            expect(cancelled).toHaveBeenLastCalledWith(2);
        } finally {
            delete scope['requestIdleCallback'];
            delete scope['cancelIdleCallback'];
        }
    });

    it('reads its offset height where the browser gives no box size', () => {
        const { scroller, lead, header } = page();
        Object.defineProperty(header, 'offsetHeight', { value: 84 });
        watchCatalogHeaderLine(lead, 'vod', Observer);

        (FakeObserver.last as FakeObserver).resize();
        drawn();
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
        watchCatalogHeaderLine(lead, 'vod', Observer);
        (FakeObserver.last as FakeObserver).resize(97.5);
        drawn();
        expect(written).toHaveBeenCalledTimes(1);

        header.remove();
        expect(() => readCatalogHeaderLine(host)).not.toThrow();
    });

    it('stops watching when the page leaves, and takes its line back', () => {
        const { scroller, lead } = page();
        const stop = watchCatalogHeaderLine(lead, 'vod', Observer);
        const observer = FakeObserver.last as FakeObserver;
        observer.resize(97.5);
        drawn();
        // Another height on its way as the page leaves: never written.
        observer.resize(68);

        stop();
        drawn();
        expect(observer.disconnected).toBe(true);
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe('');
    });

    // After two tests that read 97.5 too, on purpose: none of it is left here.
    it('writes the header’s border-box height on its scroller once drawn, as it changes', () => {
        const { scroller, lead, header } = page();
        watchCatalogHeaderLine(lead, 'vod', Observer);

        const observer = FakeObserver.last as FakeObserver;
        expect(observer.observed).toEqual([
            { target: header, options: { box: 'border-box' } },
        ]);
        observer.resize(97.5);
        // Not in the frame that opens the page: it would be restyled twice.
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).not.toBe(
            '97.5px'
        );
        drawn();
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe(
            '97.5px'
        );
        // The toolbar back on one row: the line follows, the last height read.
        observer.resize(80);
        observer.resize(68);
        drawn();
        expect(scroller.style.getPropertyValue(CATALOG_HEADER_BLOCK)).toBe(
            '68px'
        );

        // Its page kept out of the document (5-TEL-ONGLETS-LENTS-F5), it has
        // no height: the line stands, there and for the next page.
        observer.resize(0);
        drawn();
        const next = page();
        watchCatalogHeaderLine(next.lead, 'vod', Observer);
        expect(
            [scroller, next.scroller].map(({ style }) =>
                style.getPropertyValue(CATALOG_HEADER_BLOCK)
            )
        ).toEqual(['68px', '68px']);
    });

    it('watches nothing without a header, or without ResizeObserver', () => {
        const { lead } = page(false);
        expect(() =>
            watchCatalogHeaderLine(lead, 'vod', Observer)()
        ).not.toThrow();
        expect(FakeObserver.last).toBeNull();

        const other = page();
        expect(() =>
            watchCatalogHeaderLine(other.lead, 'vod', undefined)()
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
