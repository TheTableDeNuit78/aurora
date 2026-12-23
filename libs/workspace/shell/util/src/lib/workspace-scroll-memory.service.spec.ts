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
        TestBed.inject(WorkspaceScrollMemoryService).attach(() => container, {
            onDestroy: (callback: () => void) => callbacks.push(callback),
        } as unknown as DestroyRef);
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
        // Its lock (5-LANCEMENT-PAGE-MISE-EN-FORME-POUR-RIEN-F4): the shell
        // hears only the end of the navigation that renders it, and leaves its
        // new scroller alone.
        const set = jest.spyOn(container, 'scrollTop', 'set');
        leafData = home;
        events.next(new NavigationEnd(nextId++, '/page', '/page'));
        expect(set).not.toHaveBeenCalled();

        navigate({});
        container.scrollTop = 1200;
        navigate(home);
        expect(container.scrollTop).toBe(0);
        frames(5);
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

    it('stops listening once the shell is gone', () => {
        leaveHomeForDetail();
        destroy();
        page.content = 3000;
        navigate(home, 1);
        frames(5);
        expect(container.scrollTop).toBe(0);
    });
});
