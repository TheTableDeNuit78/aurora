import { newListScrollTop, scrollForNewList } from './catalog-new-list-scroll';

/**
 * 4-11 (C123 1): a new list starts under the header held below the bar, and
 * only when the page had gone past it (the old `VirtualGrid.tsx:386-401`).
 */
describe('a new list under the filters (4-11, C123 1)', () => {
    const LEAD = '[data-test-id="catalog-showcase-lead"]';

    /** The grid's box at 100 px, its lead ending `leadBottom` down it. */
    function grid(options: {
        scrollTop: number;
        leadBottom?: number;
        stuckAt?: string;
        /** The header's `position`: held (`sticky`, the wide screen) by default. */
        position?: string;
    }): HTMLElement {
        const box = document.createElement('div');
        Object.defineProperty(box, 'scrollTop', {
            configurable: true,
            value: options.scrollTop,
        });
        box.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
        if (options.leadBottom !== undefined) {
            const lead = document.createElement('div');
            lead.setAttribute('data-test-id', 'catalog-showcase-lead');
            leadEndsAt(lead, options.leadBottom, options.scrollTop);
            box.appendChild(lead);
            const header = document.createElement('div');
            header.className = 'catalog-showcase-header';
            header.style.position = options.position ?? 'sticky';
            header.style.top = options.stuckAt ?? '0px';
            box.appendChild(header);
        }
        document.body.appendChild(box);
        return box;
    }

    /** On screen, the lead's bottom moved up by the scroll. */
    function leadEndsAt(lead: Element, bottom: number, scrollTop: number) {
        lead.getBoundingClientRect = () =>
            ({ bottom: 100 + bottom - scrollTop }) as DOMRect;
    }

    afterEach(() => {
        document.body.innerHTML = '';
    });

    describe('newListScrollTop', () => {
        it('starts the new list right under the held header once past it', () => {
            // The lead (showcase + title) is 620 px tall, the header held
            // 56 px down (the bar's band): the grid's first row shows under it.
            expect(
                newListScrollTop(
                    grid({ scrollTop: 2400, leadBottom: 620, stuckAt: '56px' })
                )
            ).toBe(564);
        });

        it('leaves the page alone while the showcase is still in view', () => {
            expect(
                newListScrollTop(
                    grid({ scrollTop: 300, leadBottom: 620, stuckAt: '56px' })
                )
            ).toBeNull();
            // Exactly there: nothing to move either.
            expect(
                newListScrollTop(
                    grid({ scrollTop: 564, leadBottom: 620, stuckAt: '56px' })
                )
            ).toBeNull();
        });

        it('on the phone, a header that scrolls with the page: right under the lead, its `top` not counted', () => {
            // The phone's header is not held (`static`), in a grid that
            // starts below the bar; its `top` (the bar's band, 90 px) left
            // the showcase's last pixels and the title on screen (the 1,
            // 14 Dec 2026: lead 559, showcase 492, start 469 — 23 px of it).
            const phone = (scrollTop: number) =>
                newListScrollTop(
                    grid({
                        scrollTop,
                        leadBottom: 559,
                        stuckAt: '90px',
                        position: 'static',
                    })
                );
            expect(phone(583)).toBe(559);
            expect(phone(2400)).toBe(559);
            // The showcase gone, the title still partly there: nothing moves.
            expect(phone(520)).toBeNull();
        });

        it('goes to the top without a lead in the grid (no showcase, a filter’s state)', () => {
            expect(newListScrollTop(grid({ scrollTop: 900 }))).toBe(0);
        });

        it('reads a header held at the very top, or at no number, as 0', () => {
            expect(
                newListScrollTop(grid({ scrollTop: 2400, leadBottom: 620 }))
            ).toBe(620);
            expect(
                newListScrollTop(
                    grid({ scrollTop: 2400, leadBottom: 620, stuckAt: 'auto' })
                )
            ).toBe(620);
        });
    });

    describe('scrollForNewList', () => {
        let frames: FrameRequestCallback[];

        beforeEach(() => {
            frames = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback) => {
                    frames.push(callback);
                    return frames.length;
                }
            );
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        function watched(box: HTMLElement) {
            const scrollTo = jest.fn();
            box.scrollTo = scrollTo as typeof box.scrollTo;
            const placed = jest.fn<void, [number | null]>();
            return { scrollTo, placed };
        }

        it('goes to the top at once without a lead, as before', () => {
            const box = grid({ scrollTop: 900 });
            const { scrollTo, placed } = watched(box);

            scrollForNewList(box, placed);

            expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
            expect(placed).toHaveBeenCalledWith(0);
            expect(frames).toHaveLength(0);
        });

        it('measures the lead once the new list is drawn: a search hides the showcase', () => {
            const box = grid({
                scrollTop: 2400,
                leadBottom: 620,
                stuckAt: '56px',
            });
            const { scrollTo, placed } = watched(box);

            scrollForNewList(box, placed);
            expect(scrollTo).not.toHaveBeenCalled();
            // The page can still go before that frame: not placed yet.
            expect(placed).not.toHaveBeenCalled();

            // Drawn: the showcase gone (D558), the title alone is 120 px.
            leadEndsAt(box.querySelector(LEAD) as Element, 120, 2400);
            frames.forEach((frame) => frame(0));

            expect(scrollTo).toHaveBeenCalledWith({ top: 64 });
            expect(placed).toHaveBeenCalledWith(64);
        });

        it('leaves a page still on its showcase where it is', () => {
            const box = grid({
                scrollTop: 300,
                leadBottom: 620,
                stuckAt: '56px',
            });
            const { scrollTo, placed } = watched(box);

            scrollForNewList(box, placed);
            frames.forEach((frame) => frame(0));

            expect(scrollTo).not.toHaveBeenCalled();
            expect(placed).toHaveBeenCalledWith(null);
        });

        it('says the top without a grid', () => {
            const placed = jest.fn<void, [number | null]>();
            scrollForNewList(null, placed);
            expect(placed).toHaveBeenCalledWith(0);
        });
    });
});
