import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    Signal,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import {
    CONTEXT_DRAWER_MEDIA,
    DRAWER_LAYOUT_LAG_FRAMES,
    drawerLayoutFollowedLate,
} from './drawer-layout';
import { WorkspaceShellContextSidebarComponent } from './workspace-shell-context-sidebar.component';

// 3R-COLONNE-CACHEE-REVIENT-EN-ELARGISSANT-F5 (the 5, 16 Dec 2026, seen in
// the trace of the 2's rejeu of stalker-live-overview.e2e.ts at 04:55): back
// on a wide window from the phone's, the folded column showed again, then
// slid away — its width transition played the drawer's whole width back to
// 0, the grid moving about 200 px; narrowing, the drawer's own slide carried
// the column out over the page. The breakpoint, followed two frames late,
// holds both off at a crossing only. The real transitions are the e2e's
// (aurora-colonne-limite-telephone.e2e.ts): jsdom has no media queries.

/** The drawer's query, its answer turned by the test, as a window resized. */
class FakeMediaQueryList extends EventTarget {
    constructor(
        readonly media: string,
        public matches: boolean
    ) {
        super();
    }

    turn(matches: boolean): void {
        this.matches = matches;
        this.dispatchEvent(new Event('change'));
    }
}

const realMatchMedia = Object.getOwnPropertyDescriptor(
    globalThis,
    'matchMedia'
);
let drawerQuery: FakeMediaQueryList;

function windowAt(drawer: boolean): void {
    drawerQuery = new FakeMediaQueryList(CONTEXT_DRAWER_MEDIA, drawer);
    Object.defineProperty(globalThis, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (media: string) =>
            media === CONTEXT_DRAWER_MEDIA
                ? drawerQuery
                : new FakeMediaQueryList(media, false),
    });
}

function frames(count: number): void {
    for (let i = 0; i < count; i++) {
        jest.advanceTimersToNextFrame();
    }
}

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
    if (realMatchMedia) {
        Object.defineProperty(globalThis, 'matchMedia', realMatchMedia);
    } else {
        Reflect.deleteProperty(globalThis, 'matchMedia');
    }
});

describe('drawerLayoutFollowedLate', () => {
    let owner: EnvironmentInjector;

    function follow(): Signal<boolean> {
        owner = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        return runInInjectionContext(owner, () => drawerLayoutFollowedLate());
    }

    it('answers the breakpoint at once when made', () => {
        windowAt(true);
        expect(follow()()).toBe(true);
        windowAt(false);
        expect(follow()()).toBe(false);
    });

    it('is the PC without matchMedia', () => {
        Reflect.deleteProperty(globalThis, 'matchMedia');
        expect(follow()()).toBe(false);
    });

    it('follows a crossing two frames late, either way', () => {
        expect(DRAWER_LAYOUT_LAG_FRAMES).toBe(2);
        windowAt(false);
        const drawer = follow();

        // Narrowing: the first style of the drawer is computed while the
        // answer still says PC.
        drawerQuery.turn(true);
        expect(drawer()).toBe(false);
        frames(1);
        expect(drawer()).toBe(false);
        frames(1);
        expect(drawer()).toBe(true);

        // Widening: the first style of the PC, while it still says drawer.
        drawerQuery.turn(false);
        expect(drawer()).toBe(true);
        frames(1);
        expect(drawer()).toBe(true);
        frames(1);
        expect(drawer()).toBe(false);
    });

    it('goes straight to where the query ends after a crossing back', () => {
        windowAt(false);
        const drawer = follow();

        drawerQuery.turn(true);
        frames(1);
        drawerQuery.turn(false);
        const seen: boolean[] = [];
        for (let i = 0; i < 4; i++) {
            frames(1);
            seen.push(drawer());
        }
        expect(seen).toEqual([false, false, false, false]);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('stops following once its owner is destroyed', () => {
        windowAt(false);
        const drawer = follow();

        drawerQuery.turn(true);
        owner.destroy();
        expect(jest.getTimerCount()).toBe(0);
        frames(3);
        expect(drawer()).toBe(false);

        drawerQuery.turn(true);
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe("the column's stylesheet at the phone's breakpoint", () => {
    const style = readFileSync(
        join(__dirname, 'workspace-shell-context-sidebar.component.scss'),
        'utf8'
    ).replace(/\r\n/g, '\n');
    const phoneStart = style.indexOf('@media (max-width: 640px)');
    const pc = style.slice(0, phoneStart);
    const phone = style.slice(phoneStart);

    it('finds one phone block', () => {
        expect(phoneStart).toBeGreaterThan(0);
        expect(phone.indexOf('@media', 1)).toBe(-1);
    });

    it("keeps IPTVnator's fold slide on the PC", () => {
        expect(pc).toMatch(
            /\n\.context-panel \{[^}]*transition:\s*width 180ms ease,\s*padding 180ms ease;/
        );
    });

    it('holds it off on the PC while the late answer still says drawer', () => {
        expect(pc).toMatch(
            /\n:host\(\.drawer-layout\) \.context-panel \{\s*transition: none;\s*\}/
        );
    });

    it("holds the drawer's slide off while it still says PC, and the column's in the drawer", () => {
        expect(phone).toMatch(
            /\n {4}:host\(:not\(\.drawer-layout\)\) \{\s*transition: none;\s*\}/
        );
        expect(phone).toMatch(
            /\n {4}\.context-panel \{[^}]*width: 100% !important;[^}]*transition: none;/
        );
        // The drawer opened or closed by the user still slides.
        expect(phone).toMatch(
            /\n {4}:host\(\.drawer-open\) \{[^}]*transition:\s*transform 200ms ease,/
        );
    });
});

describe('WorkspaceShellContextSidebarComponent and the late breakpoint', () => {
    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellContextSidebarComponent],
            providers: [
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: {
                        close: jest.fn(),
                        open: jest.fn(),
                        isOpen: signal(false),
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: { isContentBlocked: signal(false) },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellContextSidebarComponent, {
                set: { imports: [MatIcon, TranslatePipe] },
            })
            .compileComponents();
    });

    it('carries the late answer as its drawer-layout class', () => {
        windowAt(false);
        const fixture = TestBed.createComponent(
            WorkspaceShellContextSidebarComponent
        );
        fixture.componentRef.setInput('variant', 'none');
        fixture.detectChanges();
        const host: HTMLElement = fixture.nativeElement;
        expect(host.classList).not.toContain('drawer-layout');

        drawerQuery.turn(true);
        fixture.detectChanges();
        expect(host.classList).not.toContain('drawer-layout');
        frames(2);
        fixture.detectChanges();
        expect(host.classList).toContain('drawer-layout');

        drawerQuery.turn(false);
        fixture.detectChanges();
        expect(host.classList).toContain('drawer-layout');
        frames(2);
        fixture.detectChanges();
        expect(host.classList).not.toContain('drawer-layout');
        fixture.destroy();
    });
});
