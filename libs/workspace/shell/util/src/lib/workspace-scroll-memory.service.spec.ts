import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    Event as RouterEvent,
    NavigationEnd,
    NavigationStart,
    Router,
} from '@angular/router';
import { Subject } from 'rxjs';
import {
    WORKSPACE_KEEP_SCROLL_ON_BACK,
    WORKSPACE_SCROLL_HOLD_MS,
    WORKSPACE_SCROLL_KEY_ATTRIBUTE,
    WORKSPACE_SCROLL_REOPEN_MS,
    WORKSPACE_SCROLL_RESTORE_MS,
    WorkspaceScrollMemoryService,
} from './workspace-scroll-memory.service';

/** A scroller as a browser keeps one: its place never passes what its content allows. */
type Size = { content: number; view: number };

function scrollable(
    element: HTMLElement,
    axis: 'top' | 'left',
    size: Size
): void {
    let place = 0;
    const max = () => Math.max(0, size.content - size.view);
    const [scroll, content, view] =
        axis === 'top'
            ? ['scrollTop', 'scrollHeight', 'clientHeight']
            : ['scrollLeft', 'scrollWidth', 'clientWidth'];
    Object.defineProperty(element, scroll, {
        configurable: true,
        get: () => (place = Math.min(place, max())),
        set: (value: number) => (place = Math.max(0, Math.min(value, max()))),
    });
    Object.defineProperty(element, content, {
        configurable: true,
        get: () => size.content,
    });
    Object.defineProperty(element, view, {
        configurable: true,
        get: () => size.view,
    });
}

describe('WorkspaceScrollMemoryService', () => {
    let events: Subject<RouterEvent>;
    let leafData: Record<string, unknown>;
    let destroy: () => void;
    let container: HTMLElement;
    let page: Size;
    let row: Size;
    let nextId: number;
    /** The shell's scroller, not drawn yet while null. */
    let shown: HTMLElement | null;
    let attach: () => void;

    const home = { [WORKSPACE_KEEP_SCROLL_ON_BACK]: true };

    function addRow(): HTMLElement {
        const track = document.createElement('div');
        track.setAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE, 'recently-added');
        scrollable(track, 'left', row);
        container.appendChild(track);
        return track;
    }

    function navigate(
        data: Record<string, unknown>,
        restoredId: number | null = null
    ): void {
        const id = nextId++;
        events.next(
            new NavigationStart(
                id,
                '/page',
                restoredId === null ? 'imperative' : 'popstate',
                restoredId === null ? null : { navigationId: restoredId }
            )
        );
        leafData = data;
        events.next(new NavigationEnd(id, '/page', '/page'));
    }

    function frames(count: number): void {
        for (let i = 0; i < count; i++) jest.advanceTimersByTime(16);
    }

    beforeEach(() => {
        jest.useFakeTimers();
        events = new Subject<RouterEvent>();
        leafData = {};
        nextId = 1;
        page = { content: 3000, view: 800 };
        row = { content: 2400, view: 1000 };
        container = document.createElement('main');
        scrollable(container, 'top', page);
        document.body.appendChild(container);
        shown = container;
        const callbacks: (() => void)[] = [];
        destroy = () => callbacks.forEach((callback) => callback());
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Router,
                    useValue: {
                        events,
                        get routerState() {
                            return {
                                snapshot: {
                                    root: {
                                        firstChild: {
                                            data: leafData,
                                            firstChild: null,
                                        },
                                    },
                                },
                            };
                        },
                    },
                },
            ],
        });
        attach = () =>
            TestBed.inject(WorkspaceScrollMemoryService).attach(() => shown, {
                onDestroy: (callback: () => void) => callbacks.push(callback),
            } as unknown as DestroyRef);
        attach();
    });

    afterEach(() => {
        destroy();
        container.remove();
        jest.useRealTimers();
    });

    /** Home (id 1), scrolled and its rail pushed, then a detail page (id 2) that brings the scroller to 0. */
    function leaveHomeForDetail(): void {
        navigate(home);
        const track = addRow();
        container.scrollTop = 1200;
        track.scrollLeft = 450;
        navigate({});
        container.replaceChildren();
        page.content = 800;
        expect(container.scrollTop).toBe(0);
    }

    // 5-LANCEMENT-MISES-EN-PAGE-FORCEES-F4: any write to `scrollTop`, even 0
    // on a page already at its top, lays the page out on the spot.
    it('leaves a scroller made during the navigation alone, and still brings a page that was there to its top', () => {
        const written = jest.spyOn(container, 'scrollTop', 'set');
        shown = null;
        events.next(new NavigationStart(nextId, '/page', 'imperative', null));
        shown = container;
        leafData = home;
        events.next(new NavigationEnd(nextId++, '/page', '/page'));
        expect(written).not.toHaveBeenCalled();

        container.scrollTop = 700;
        navigate(home);
        expect(container.scrollTop).toBe(0);
    });

    it('puts home back where it was on a Back, once the page has grown tall and wide enough', () => {
        leaveHomeForDetail();

        // Back to home: the page and its rail come back empty, then load.
        page.content = 900;
        row.content = 1000;
        navigate(home, 1);
        frames(2);
        expect(container.scrollTop).toBe(100);
        const track = addRow();
        frames(1);
        expect(track.scrollLeft).toBe(0);

        page.content = 3000;
        row.content = 2400;
        frames(1);
        expect(container.scrollTop).toBe(1200);
        expect(track.scrollLeft).toBe(450);

        // Held 1 s after the last correction, then nothing runs: a later
        // scroll stays.
        jest.advanceTimersByTime(WORKSPACE_SCROLL_HOLD_MS + 50);
        container.scrollTop = 300;
        frames(10);
        expect(container.scrollTop).toBe(300);
    });

    it('puts a rail back when the page brings it to its start just after', () => {
        leaveHomeForDetail();
        page.content = 3000;
        navigate(home, 1);
        const track = addRow();
        frames(1);
        expect(track.scrollLeft).toBe(450);

        // A scroll of the rail's own, while the page still fills up.
        frames(1);
        track.scrollLeft = 0;
        frames(1);
        expect(track.scrollLeft).toBe(450);
        expect(container.scrollTop).toBe(1200);
    });

    // DEFAUT-RECHERCHE-PLACE: a page that scrolls in a box of its own (the
    // search's results) opened at its top on every Back.
    it('puts the box a page scrolls in back where it was, each entry its own, whatever empties it on the way', () => {
        const size = { content: 9000, view: 800 };
        const addBox = (): HTMLElement => {
            const box = document.createElement('div');
            box.setAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE, 'search-results');
            scrollable(box, 'top', size);
            container.replaceChildren(box);
            return box;
        };
        navigate(home);
        addBox().scrollTop = 5000;
        navigate({});
        container.replaceChildren();

        // Back: the box is born at its top, then its list is read again.
        navigate(home, 1);
        const box = addBox();
        expect(box.scrollTop).toBe(0);
        frames(1);
        expect(box.scrollTop).toBe(5000);
        size.content = 800;
        frames(2);
        expect(box.scrollTop).toBe(0);
        size.content = 9000;
        frames(1);
        expect(box.scrollTop).toBe(5000);

        // Left at its top, it opens there.
        jest.advanceTimersByTime(WORKSPACE_SCROLL_HOLD_MS + 50);
        box.scrollTop = 0;
        navigate({});
        navigate(home, 3);
        const top = addBox();
        frames(5);
        expect(top.scrollTop).toBe(0);
    });

    // A rail whose cards changed went to its start, shown there for a frame
    // before the next one put it back: it asks first.
    it('holds a rail at its place while the Back lasts, a second more each time its cards change', () => {
        const memory = TestBed.inject(WorkspaceScrollMemoryService);
        leaveHomeForDetail();
        expect(memory.holdsRail('recently-added')).toBe(false);

        page.content = 3000;
        navigate(home, 1);
        const track = addRow();
        frames(1);
        expect(memory.holdsRail('continue-watching')).toBe(false);
        expect(memory.holdsRail(null)).toBe(false);

        jest.advanceTimersByTime(WORKSPACE_SCROLL_HOLD_MS - 100);
        expect(memory.holdsRail('recently-added')).toBe(true);
        jest.advanceTimersByTime(WORKSPACE_SCROLL_HOLD_MS - 100);
        track.scrollLeft = 0;
        frames(1);
        expect(track.scrollLeft).toBe(450);

        window.dispatchEvent(new Event('wheel'));
        expect(memory.holdsRail('recently-added')).toBe(false);
    });

    // 5-ACCUEIL-RANGEES-SOUS-L-ECRAN-F4: home builds first what its window
    // will show, so it asks before anything is laid out.
    it('tells from the start of a navigation how far down the page will open', () => {
        const memory = TestBed.inject(WorkspaceScrollMemoryService);
        const start = (restoredId: number | null) =>
            events.next(
                new NavigationStart(
                    nextId++,
                    '/home',
                    restoredId === null ? 'imperative' : 'popstate',
                    restoredId === null ? null : { navigationId: restoredId }
                )
            );
        container.scrollTop = 300;
        leaveHomeForDetail();
        expect(memory.openingTop()).toBe(0);

        start(1);
        expect(memory.openingTop()).toBe(1200);
        // An entry whose place is no longer kept, then a new visit.
        start(99);
        expect(memory.openingTop()).toBe(0);
        start(null);
        expect(memory.openingTop()).toBe(0);
    });

    it('opens home at the top on a new visit, wherever another page left the scroller', () => {
        navigate({});
        container.scrollTop = 1200;
        navigate(home);
        expect(container.scrollTop).toBe(0);
        frames(5);
        expect(container.scrollTop).toBe(0);
    });

    // 5-PAGE-DEJA-EN-HAUT-SANS-RECALCUL-F5: to write the place, a browser
    // lays the whole page out.
    it('never writes the place of a scroller already at its top', () => {
        navigate({});
        const place = jest.spyOn(container, 'scrollTop', 'set');
        navigate(home);
        expect(place).not.toHaveBeenCalled();
    });

    it('opens home at the top even when the page moved while it was on its way', () => {
        navigate({});
        events.next(new NavigationStart(nextId, '/page', 'imperative', null));
        container.scrollTop = 300;
        container.dispatchEvent(new Event('scroll'));
        leafData = home;
        events.next(new NavigationEnd(nextId++, '/page', '/page'));
        expect(container.scrollTop).toBe(0);
    });

    it('leaves a new visit to a page without the flag where it is', () => {
        navigate(home);
        container.scrollTop = 1200;
        navigate({});
        frames(5);
        expect(container.scrollTop).toBe(1200);
    });

    it('leaves a Back to a page without the flag where it is', () => {
        navigate({});
        container.scrollTop = 1200;
        navigate(home);
        page.content = 800;
        expect(container.scrollTop).toBe(0);
        page.content = 3000;
        navigate({}, 1);
        frames(5);
        expect(container.scrollTop).toBe(0);
    });

    it('stops as soon as the user moves the page', () => {
        leaveHomeForDetail();
        page.content = 900;
        navigate(home, 1);
        frames(1);
        expect(container.scrollTop).toBe(100);
        window.dispatchEvent(new Event('wheel'));
        page.content = 3000;
        frames(5);
        expect(container.scrollTop).toBe(100);
    });

    it('gives up after 5 s when the page never grows tall enough, as close as it allowed', () => {
        leaveHomeForDetail();
        page.content = 1500;
        navigate(home, 1);
        frames(1);
        expect(container.scrollTop).toBe(700);
        jest.advanceTimersByTime(WORKSPACE_SCROLL_RESTORE_MS + 100);
        page.content = 3000;
        frames(5);
        expect(container.scrollTop).toBe(700);
    });

    it('keeps each history entry its own place, a Back after a Back included', () => {
        // Home (1) at 1200, a detail (2) at 0, Back to home (3): 1200.
        leaveHomeForDetail();
        page.content = 3000;
        navigate(home, 1);
        frames(1);
        expect(container.scrollTop).toBe(1200);
        // Scrolled again, then a detail (4), then Back (5): the new place.
        container.scrollTop = 1700;
        navigate({});
        page.content = 800;
        expect(container.scrollTop).toBe(0);
        page.content = 3000;
        navigate(home, 3);
        frames(1);
        expect(container.scrollTop).toBe(1700);
    });

    // Idea 106: the tab of the screen already open, clicked again.
    it('brings the page to its top, the box it scrolls in too, its rails left where they are', () => {
        const memory = TestBed.inject(WorkspaceScrollMemoryService);
        navigate(home);
        const track = addRow();
        const grid = document.createElement('div');
        scrollable(grid, 'top', { content: 9000, view: 800 });
        track.appendChild(grid);
        container.scrollTop = 1200;
        grid.scrollTop = 5000;
        track.scrollLeft = 450;

        memory.toTop();
        expect(container.scrollTop).toBe(0);
        expect(grid.scrollTop).toBe(0);
        expect(track.scrollLeft).toBe(450);
    });

    it('brings the page to its top for good while a Back still holds it', () => {
        leaveHomeForDetail();
        page.content = 3000;
        navigate(home, 1);
        addRow();
        frames(1);
        expect(container.scrollTop).toBe(1200);

        TestBed.inject(WorkspaceScrollMemoryService).toTop();
        frames(5);
        expect(container.scrollTop).toBe(0);
    });

    describe('in the phone app, whose page can be closed at any time', () => {
        const phone = globalThis as { AuroraPhone?: unknown };

        /** A scroll of the user's, ended. */
        function scrollHome(top: number, left: number): void {
            const track = container.firstElementChild ?? addRow();
            container.scrollTop = top;
            track.scrollLeft = left;
            track.dispatchEvent(new Event('scrollend'));
        }

        /** A Back, or the entries Android hands back: the state is the entry's. */
        function backTo(state: Record<string, unknown>): void {
            const id = nextId++;
            history.replaceState(state, '');
            events.next(
                new NavigationStart(id, '/page', 'popstate', {
                    navigationId: 1,
                    ...state,
                })
            );
            leafData = home;
            events.next(new NavigationEnd(id, '/page', '/page'));
        }

        beforeEach(() => {
            destroy();
            phone.AuroraPhone = { tell: jest.fn() };
            history.replaceState({ navigationId: 1 }, '');
            attach();
        });

        afterEach(() => {
            delete phone.AuroraPhone;
            history.replaceState(null, '');
        });

        it('keeps the place with the entry each time a scroll ends, home only', () => {
            navigate(home);
            scrollHome(1200, 450);
            expect(history.state).toEqual({
                navigationId: 1,
                auroraPlace: {
                    shell: {
                        top: 1200,
                        sideways: { 'recently-added': 450 },
                        down: {},
                    },
                },
            });

            const kept = history.state;
            navigate({});
            scrollHome(300, 0);
            expect(history.state).toEqual(kept);
        });

        it('keeps it as home is left too, a scroll still going', () => {
            navigate(home);
            container.scrollTop = 700;
            navigate({});
            expect(history.state.auroraPlace.shell.top).toBe(700);
        });

        it('goes by the entry on a Back, never by a navigation id of another page', () => {
            // This page's own navigation 1 was at 1200; the entry's, at 500.
            leaveHomeForDetail();
            page.content = 3000;
            backTo({ auroraPlace: { shell: { top: 500, sideways: {} } } });
            frames(1);
            expect(container.scrollTop).toBe(500);
        });

        it('puts a page opened again where it was, as slow as the shell is to come', () => {
            destroy();
            const place = { shell: { top: 1200, sideways: {} } };
            history.replaceState({ navigationId: 7, auroraPlace: place }, '');
            shown = null;
            attach();
            leafData = home;
            events.next(new NavigationEnd(nextId++, '/page', '/page'));
            jest.advanceTimersByTime(WORKSPACE_SCROLL_RESTORE_MS + 1000);
            shown = container;
            page.content = 900;
            frames(1);
            // Its own scrolls on the way are not where the user was.
            container.dispatchEvent(new Event('scrollend'));
            expect(history.state.auroraPlace).toEqual(place);
            page.content = 3000;
            frames(2);
            expect(container.scrollTop).toBe(1200);

            // The next page is not that one.
            jest.advanceTimersByTime(WORKSPACE_SCROLL_REOPEN_MS);
            navigate(home);
            frames(2);
            expect(container.scrollTop).toBe(0);
        });
    });

    it('stops listening once the shell is gone', () => {
        leaveHomeForDetail();
        destroy();
        page.content = 3000;
        navigate(home, 1);
        frames(5);
        expect(container.scrollTop).toBe(0);

        container.scrollTop = 300;
        TestBed.inject(WorkspaceScrollMemoryService).toTop();
        expect(container.scrollTop).toBe(300);
    });
});
