import {
    COMPACT_LAYOUT_MAX_WIDTH,
    ControlsLayout,
    PHONE_SHELL_SELECTOR,
    PHONE_TURNED_CHIPS_MIN_WIDTH,
    PHONE_TURNED_QUERY,
    ROOMY_LAYOUT_MIN_WIDTH,
} from './controls-layout';

type ResizeCallback = (entries: ResizeObserverEntry[]) => void;

describe('ControlsLayout', () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    let callbacks: ResizeCallback[];
    let observed: Element[];
    let disconnected: number;

    function entry(width: number): ResizeObserverEntry {
        return {
            borderBoxSize: [{ inlineSize: width, blockSize: 100 }],
            contentRect: { width } as DOMRectReadOnly,
        } as unknown as ResizeObserverEntry;
    }

    beforeEach(() => {
        callbacks = [];
        observed = [];
        disconnected = 0;
        class FakeResizeObserver {
            constructor(callback: ResizeCallback) {
                callbacks.push(callback);
            }
            observe(target: Element): void {
                observed.push(target);
            }
            disconnect(): void {
                disconnected += 1;
            }
            unobserve(): void {
                /* noop */
            }
        }
        globalThis.ResizeObserver =
            FakeResizeObserver as unknown as typeof ResizeObserver;
    });

    afterEach(() => {
        globalThis.ResizeObserver = originalResizeObserver;
    });

    it('starts wide and observes the host', () => {
        const layout = new ControlsLayout();
        const host = document.createElement('div');
        layout.attach(host);

        expect(layout.mode()).toBe('wide');
        expect(observed).toEqual([host]);
    });

    it('switches to compact at the breakpoint and back above it', () => {
        const layout = new ControlsLayout();
        layout.attach(document.createElement('div'));

        callbacks[0]([entry(COMPACT_LAYOUT_MAX_WIDTH)]);
        expect(layout.mode()).toBe('compact');

        callbacks[0]([entry(COMPACT_LAYOUT_MAX_WIDTH + 1)]);
        expect(layout.mode()).toBe('wide');
    });

    it('reports room for chips and the side panel only from the roomy width', () => {
        const layout = new ControlsLayout();
        layout.attach(document.createElement('div'));
        expect(layout.roomy()).toBe(true);

        callbacks[0]([entry(ROOMY_LAYOUT_MIN_WIDTH - 1)]);
        expect(layout.mode()).toBe('wide');
        expect(layout.roomy()).toBe(false);
        expect(layout.chips()).toBe(false);

        callbacks[0]([entry(ROOMY_LAYOUT_MIN_WIDTH)]);
        expect(layout.roomy()).toBe(true);
        expect(layout.chips()).toBe(true);

        callbacks[0]([entry(400)]);
        expect(layout.mode()).toBe('compact');
        expect(layout.roomy()).toBe(false);
        expect(layout.chips()).toBe(false);
    });

    it('uses the last entry of a batch and ignores zero widths', () => {
        const layout = new ControlsLayout();
        layout.attach(document.createElement('div'));

        callbacks[0]([entry(1200), entry(400)]);
        expect(layout.mode()).toBe('compact');

        callbacks[0]([entry(0)]);
        expect(layout.mode()).toBe('compact');
    });

    it('falls back to the content rect when border box sizes are missing', () => {
        const layout = new ControlsLayout();
        layout.attach(document.createElement('div'));

        callbacks[0]([
            {
                contentRect: { width: 300 } as DOMRectReadOnly,
            } as unknown as ResizeObserverEntry,
        ]);
        expect(layout.mode()).toBe('compact');
    });

    it('disconnects on dispose and on re-attach', () => {
        const layout = new ControlsLayout();
        layout.attach(document.createElement('div'));
        layout.attach(document.createElement('div'));
        expect(disconnected).toBe(1);

        layout.dispose();
        expect(disconnected).toBe(2);
    });

    it('stays wide without ResizeObserver support', () => {
        globalThis.ResizeObserver =
            undefined as unknown as typeof ResizeObserver;
        const layout = new ControlsLayout();
        const host = document.createElement('div');
        host.getBoundingClientRect = () =>
            ({ width: COMPACT_LAYOUT_MAX_WIDTH }) as DOMRect;
        layout.attach(host);
        // Asked again at the first render: compact, it could never go back.
        layout.measure();

        expect(layout.mode()).toBe('wide');
        expect(callbacks).toHaveLength(0);
    });

    // 3R-TEL-LECTEUR-PASTILLES-PAYSAGE-F5 (the mock-up lecteur.html,
    // « Paysage », 844 × 390): the turned phone shows the PC's row, the
    // subtitle and speed chips with it; the PC keeps its 960 px.
    describe('the chips beside tune', () => {
        const originalMatchMedia = window.matchMedia;
        let turned: boolean;
        let queries: MediaQueryList[];

        /** A `window.matchMedia` whose turned-phone query follows `turned`. */
        function fakeMatchMedia(query: string): MediaQueryList {
            const list: MediaQueryList = {
                get matches() {
                    return turned && query === PHONE_TURNED_QUERY;
                },
                media: query,
                onchange: null,
                addListener: jest.fn(),
                removeListener: jest.fn(),
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
                dispatchEvent: jest.fn(() => false),
            };
            queries.push(list);
            return list;
        }

        function setMatchMedia(
            value: typeof window.matchMedia | undefined
        ): void {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                writable: true,
                value,
            });
        }

        /** The controls inside the fiches' player on a phone. */
        function phoneHost(): HTMLElement {
            const shell = document.createElement('section');
            shell.className = PHONE_SHELL_SELECTOR.slice(1);
            const host = document.createElement('div');
            shell.appendChild(host);
            return host;
        }

        /** The query flips and tells its listeners, the dock not resized yet. */
        function turn(to: boolean): void {
            turned = to;
            for (const list of queries) {
                const add = list.addEventListener as jest.Mock;
                for (const [type, listener] of add.mock.calls) {
                    if (type === 'change') listener();
                }
            }
        }

        beforeEach(() => {
            turned = false;
            queries = [];
            setMatchMedia(fakeMatchMedia);
        });

        afterEach(() => {
            setMatchMedia(originalMatchMedia);
        });

        it('off the phone, shows them only from the roomy width', () => {
            const layout = new ControlsLayout();
            layout.attach(phoneHost());

            callbacks[0]([entry(900)]);
            expect(layout.chips()).toBe(false);
            callbacks[0]([entry(ROOMY_LAYOUT_MIN_WIDTH - 1)]);
            expect(layout.chips()).toBe(false);
            callbacks[0]([entry(ROOMY_LAYOUT_MIN_WIDTH)]);
            expect(layout.chips()).toBe(true);
        });

        it('on a turned phone, shows them from its own width and keeps the bottom sheet', () => {
            turned = true;
            const layout = new ControlsLayout();
            layout.attach(phoneHost());

            callbacks[0]([entry(PHONE_TURNED_CHIPS_MIN_WIDTH)]);
            expect(layout.chips()).toBe(true);
            // `roomy` also puts the settings panel beside the video: the
            // phone keeps its bottom sheet.
            expect(layout.roomy()).toBe(false);
            expect(layout.mode()).toBe('wide');

            // A smaller phone turned keeps them folded in tune.
            callbacks[0]([entry(PHONE_TURNED_CHIPS_MIN_WIDTH - 1)]);
            expect(layout.chips()).toBe(false);
            callbacks[0]([entry(667)]);
            expect(layout.chips()).toBe(false);

            callbacks[0]([entry(915)]);
            expect(layout.chips()).toBe(true);
            expect(layout.roomy()).toBe(false);
        });

        it('comes and goes with the orientation, without closing the player', () => {
            const layout = new ControlsLayout();
            layout.attach(phoneHost());
            callbacks[0]([entry(390)]);
            expect(layout.chips()).toBe(false);

            turn(true);
            callbacks[0]([entry(844)]);
            expect(layout.chips()).toBe(true);

            // Upright again: the query alone hides them, before the resize.
            turn(false);
            expect(layout.chips()).toBe(false);
            callbacks[0]([entry(390)]);
            expect(layout.chips()).toBe(false);

            turn(true);
            callbacks[0]([entry(844)]);
            expect(layout.chips()).toBe(true);
        });

        it('follows the query when the dock keeps its width', () => {
            const layout = new ControlsLayout();
            layout.attach(phoneHost());
            // 844 wide but taller than a turned phone: no chips.
            callbacks[0]([entry(844)]);
            expect(layout.chips()).toBe(false);

            turn(true);
            expect(layout.chips()).toBe(true);
            expect(layout.roomy()).toBe(false);
        });

        it('leaves the other players of the phone and the PC as they were', () => {
            turned = true;
            const other = new ControlsLayout();
            other.attach(document.createElement('div'));
            callbacks[0]([entry(PHONE_TURNED_CHIPS_MIN_WIDTH)]);
            expect(other.chips()).toBe(false);

            // The PC never matches the turned phone's query.
            turned = false;
            const pc = new ControlsLayout();
            pc.attach(phoneHost());
            callbacks[1]([entry(900)]);
            expect(pc.chips()).toBe(false);
        });

        it('asks only the turned phone query, and stops listening on dispose', () => {
            const layout = new ControlsLayout();
            layout.attach(phoneHost());
            expect(queries.map((list) => list.media)).toEqual([
                PHONE_TURNED_QUERY,
            ]);
            const add = queries[0].addEventListener as jest.Mock;
            const listener = add.mock.calls[0][1];

            layout.dispose();
            expect(queries[0].removeEventListener).toHaveBeenCalledWith(
                'change',
                listener
            );
        });

        it('falls back to the roomy width without matchMedia', () => {
            setMatchMedia(undefined);
            const layout = new ControlsLayout();
            layout.attach(phoneHost());

            callbacks[0]([entry(PHONE_TURNED_CHIPS_MIN_WIDTH)]);
            expect(layout.chips()).toBe(false);
            callbacks[0]([entry(ROOMY_LAYOUT_MIN_WIDTH)]);
            expect(layout.chips()).toBe(true);
        });
    });
});
