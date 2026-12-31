import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FocusMonitor } from '@angular/cdk/a11y';
import {
    Component,
    Directive,
    input,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import {
    CatalogShowcaseLayoutService,
    LiveLayoutSidebarStateService,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { WorkspaceShellContextSidebarComponent } from './workspace-shell-context-sidebar.component';
import {
    TOUCH_PHONE_MEDIA,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';

@Directive({
    selector: '[appResizable]',
    standalone: true,
})
class MockResizableDirective {
    readonly minWidth = input<number | null>(null);
    readonly maxWidth = input<number | null>(null);
    readonly defaultWidth = input<number | null>(null);
    readonly storageKey = input<string | null>(null);
    readonly resetOnDoubleClick = input(false);
    readonly handleTitle = input('');
}

@Component({
    selector: 'app-workspace-context-panel',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceContextPanelComponent {
    readonly context = input.required<unknown>();
    readonly section = input.required<string>();
    readonly showcase = input(false);
    readonly focusTarget = jest.fn<HTMLElement | null, []>(() => null);
    readonly openManageCategories = jest.fn(() => Promise.resolve());
    readonly canManageXtreamCategories = signal(true);
    readonly xtreamShownCategoryCount = signal<number | null>(null);
    readonly xtreamCategoryPills = signal<
        readonly { readonly id: string; readonly label: string }[]
    >([
        { id: '3', label: 'Sports' },
        { id: '7', label: 'News' },
        { id: '12', label: 'Kids' },
    ]);
    readonly xtreamSelectedCategoryId = signal<number | null>(3);
    readonly onXtreamCategoryClicked = jest.fn();
    readonly showAllCategories = jest.fn();
}

/** The column's word on its French categories (its own spec tries it). */
@Component({
    selector: 'app-french-notice-stub',
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class FrenchNoticeStubComponent {}

/** The shell's phone query, its answer turned by the test, as a phone turns. */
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

describe('WorkspaceShellContextSidebarComponent', () => {
    let fixture: ComponentFixture<WorkspaceShellContextSidebarComponent>;
    let liveSidebarService: LiveLayoutSidebarStateService;
    const drawerOpen = signal(false);
    const xtreamBlocked = signal(false);

    beforeEach(async () => {
        localStorage.removeItem('live-sidebar-state:portal');
        drawerOpen.set(false);
        xtreamBlocked.set(false);

        await TestBed.configureTestingModule({
            imports: [WorkspaceShellContextSidebarComponent],
            providers: [
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: {
                        close: jest.fn(),
                        open: jest.fn(),
                        isOpen: drawerOpen,
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        isContentBlocked: xtreamBlocked,
                    },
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
                set: {
                    imports: [
                        MatIcon,
                        MockResizableDirective,
                        MockWorkspaceContextPanelComponent,
                        TranslatePipe,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(
            WorkspaceShellContextSidebarComponent
        );
        liveSidebarService = TestBed.inject(LiveLayoutSidebarStateService);
        liveSidebarService.setState('portal', 'expanded');
    });

    it('closes the phone drawer from its always-available close button', () => {
        fixture.componentRef.setInput('variant', 'none');
        fixture.detectChanges();

        const button: HTMLButtonElement = fixture.nativeElement.querySelector(
            '[data-test-id="context-drawer-close"]'
        );
        expect(button).not.toBeNull();
        expect(button.getAttribute('aria-label')).toBe('CLOSE');

        button.click();

        const drawer = TestBed.inject(
            WorkspaceShellContextDrawerService
        ) as unknown as { close: jest.Mock };
        expect(drawer.close).toHaveBeenCalledTimes(1);
    });

    // C508 A (Hugo, 11 Dec 2026 at 15:51: « 508 A »): since the settings
    // mock-up of 17 Nov (a summary and pills, no column), no route asks for a
    // settings column; IPTVnator's panel was loaded at each opening and never
    // shown. It is gone, and nothing in the column names it any more.
    it('keeps no settings column: the panel IPTVnator left is gone', () => {
        const source = ['html', 'ts']
            .map((ext) =>
                readFileSync(
                    join(
                        __dirname,
                        `workspace-shell-context-sidebar.component.${ext}`
                    ),
                    'utf8'
                )
            )
            .join('\n');

        expect(source).not.toMatch(/settings-context-panel|'settings'/i);
        expect(
            existsSync(
                join(
                    __dirname,
                    '../../../workspace-context-panel/workspace-settings-context-panel.component.ts'
                )
            )
        ).toBe(false);
    });

    it('renders the route context panel for category routes', () => {
        fixture.componentRef.setInput('variant', 'category');
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'pl-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('app-workspace-context-panel')
        ).not.toBeNull();
    });

    // T7a F3: the old Films column (films.md § 2.4) is 260px by default,
    // 180 to 640, and keeps its own width: the other columns' shared one
    // does not move.
    it('gives the Films showcase column its own width', () => {
        fixture.componentRef.setInput('variant', 'category');
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'pl-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();

        const showcase = fixture.debugElement.query(
            By.css('aside.context-panel--showcase')
        );
        expect(showcase).not.toBeNull();
        const resizable = showcase.injector.get(MockResizableDirective);
        expect(resizable.storageKey()).toBe('catalog-categories-width');
        expect([
            resizable.minWidth(),
            resizable.defaultWidth(),
            resizable.maxWidth(),
        ]).toEqual([180, 260, 640]);
        const panel = (): MockWorkspaceContextPanelComponent =>
            fixture.debugElement.query(
                By.directive(MockWorkspaceContextPanelComponent)
            ).componentInstance;
        expect(panel().showcase()).toBe(true);

        fixture.componentRef.setInput('showcase', false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.context-panel--showcase')
        ).toBeNull();
        const route = fixture.debugElement.query(
            By.css('aside.context-panel--route')
        );
        expect(route.injector.get(MockResizableDirective).storageKey()).toBe(
            'sidebar-width'
        );
        expect(panel().showcase()).toBe(false);
    });

    // 1.5 (série 1, Hugo's « go » of 24 Nov 2026 at 20:23): Direct's column
    // is the old one in every state — 260px, 180 to 640, the width Films and
    // Series share (`xh:catWidth`, direct.md:414-415) — not only beside the
    // tiles: a channel playing, the list loading or an account's notice no
    // longer swap it for IPTVnator's 300px. Off the showcase its least width
    // stays IPTVnator's 240, for its header. Stalker's live TV keeps
    // IPTVnator's, as every other route.
    it("keeps Direct's column at the old width when the tiles give way", () => {
        const widths = () => {
            const resizable = fixture.debugElement
                .query(By.css('aside.context-panel--route'))
                .injector.get(MockResizableDirective);
            return [
                resizable.storageKey(),
                resizable.minWidth(),
                resizable.defaultWidth(),
                resizable.maxWidth(),
            ];
        };
        fixture.componentRef.setInput('variant', 'category');
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'pl-1',
        });
        fixture.componentRef.setInput('section', 'live');
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        expect(widths()).toEqual(['catalog-categories-width', 180, 260, 640]);

        fixture.componentRef.setInput('showcase', false);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.context-panel--showcase')
        ).toBeNull();
        expect(widths()).toEqual(['catalog-categories-width', 240, 260, 640]);

        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'pl-2',
        });
        fixture.componentRef.setInput('section', 'itv');
        fixture.detectChanges();
        expect(widths()).toEqual(['sidebar-width', 240, 300, 560]);
    });

    // C110 1 (Hugo, 24 Nov 2026 at 13:47): the categories column's handle,
    // and only its, takes the column back to its first width on a
    // double-click, and says so (the old CatalogBrowser.tsx:1446-1455).
    it('lets a double-click reset the categories column alone', () => {
        const handleOf = (selector: string) => {
            const aside = fixture.debugElement.query(By.css(selector));
            const resizable = aside.injector.get(MockResizableDirective);
            return [resizable.resetOnDoubleClick(), resizable.handleTitle()];
        };
        const hint = 'WORKSPACE.CATEGORIES_RESIZE_HINT';
        fixture.componentRef.setInput('variant', 'category');
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'pl-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        expect(handleOf('aside.context-panel--route')).toEqual([true, hint]);

        fixture.componentRef.setInput('showcase', false);
        fixture.detectChanges();
        expect(handleOf('aside.context-panel--route')).toEqual([true, hint]);
    });

    // V (18 Nov 2026): Home → Films, opening a film and coming back each
    // switched the column's mode — and rebuilt it whole, its category list
    // with it. The same column now changes mode in place.
    it('keeps the same column, list and all, as the showcase comes and goes', () => {
        fixture.componentRef.setInput('variant', 'category');
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'pl-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        fixture.detectChanges();
        const aside = () =>
            fixture.nativeElement.querySelector('aside.context-panel--route');
        const panel = () =>
            fixture.debugElement.query(
                By.directive(MockWorkspaceContextPanelComponent)
            ).componentInstance;
        const first = { aside: aside(), panel: panel() };

        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        expect(aside()).toBe(first.aside);
        expect(aside().classList).toContain('context-panel--showcase');
        expect(panel()).toBe(first.panel);
        expect(panel().showcase()).toBe(true);

        fixture.componentRef.setInput('showcase', false);
        fixture.detectChanges();
        expect(aside()).toBe(first.aside);
        expect(aside().classList).not.toContain('context-panel--showcase');
        expect(panel()).toBe(first.panel);
    });

    // T7a F4: Films' toolbar has the old "Categories" button; it opens this
    // column's "Manage categories", lent while the showcase shows.
    it("lends Films' toolbar its column's manage dialog while the showcase shows", () => {
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        fixture.componentRef.setInput('variant', 'category');
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'pl-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        fixture.detectChanges();
        expect(layout.manageCategories()).toBeNull();

        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        const panel: MockWorkspaceContextPanelComponent =
            fixture.debugElement.query(
                By.directive(MockWorkspaceContextPanelComponent)
            ).componentInstance;
        const lent = layout.manageCategories();
        expect(lent?.enabled()).toBe(true);
        panel.canManageXtreamCategories.set(false);
        expect(lent?.enabled()).toBe(false);
        lent?.run();
        expect(panel.openManageCategories).toHaveBeenCalledTimes(1);
        // C69 A: « Catégories (N) », the column's shown count while some
        // categories are masked.
        expect(lent?.count?.()).toBeNull();
        panel.xtreamShownCategoryCount.set(12);
        expect(lent?.count?.()).toBe(12);

        // Back to IPTVnator's column: the panel keeps its own icon.
        fixture.componentRef.setInput('showcase', false);
        fixture.detectChanges();
        expect(layout.manageCategories()).toBeNull();

        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        expect(layout.manageCategories()).not.toBeNull();
        fixture.destroy();
        expect(layout.manageCategories()).toBeNull();
    });

    // T-CATEGORIES-PASTILLES (Hugo, 7 Dec 2026 at 21:10, #2184: « termine
    // aussi toute la maquette du téléphone »): on a phone held upright, Films'
    // page heads its tools with the column's categories as pills; on the PC,
    // the column stands beside the grid and nothing is lent.
    describe("Films' category pills, on a phone held upright only", () => {
        const realMatchMedia = Object.getOwnPropertyDescriptor(
            globalThis,
            'matchMedia'
        );
        let phoneQuery: FakeMediaQueryList;
        let layout: CatalogShowcaseLayoutService;
        const loadNotice = jest.fn(async () => FrenchNoticeStubComponent);

        /** Builds the sidebar again: it reads the phone query once built. */
        function hold(upright: boolean): void {
            phoneQuery = new FakeMediaQueryList(TOUCH_PHONE_MEDIA, upright);
            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                writable: true,
                value: (media: string) =>
                    media === TOUCH_PHONE_MEDIA
                        ? phoneQuery
                        : new FakeMediaQueryList(media, false),
            });
            fixture.destroy();
            fixture = TestBed.createComponent(
                WorkspaceShellContextSidebarComponent
            );
            loadNotice.mockClear();
            fixture.componentInstance.loadFrenchNotice = loadNotice;
            layout = TestBed.inject(CatalogShowcaseLayoutService);
        }

        function openFilms(): MockWorkspaceContextPanelComponent {
            fixture.componentRef.setInput('variant', 'category');
            fixture.componentRef.setInput('context', {
                provider: 'xtreams',
                playlistId: 'pl-1',
            });
            fixture.componentRef.setInput('section', 'vod');
            fixture.componentRef.setInput('showcase', true);
            fixture.detectChanges();
            return fixture.debugElement.query(
                By.directive(MockWorkspaceContextPanelComponent)
            ).componentInstance;
        }

        afterEach(() => {
            if (realMatchMedia) {
                Object.defineProperty(globalThis, 'matchMedia', realMatchMedia);
            } else {
                Reflect.deleteProperty(globalThis, 'matchMedia');
            }
        });

        it('lends nothing on the PC, the showcase showing', () => {
            hold(false);
            openFilms();
            expect(layout.manageCategories()).not.toBeNull();
            expect(layout.categories()).toBeNull();
        });

        it("lends the column's categories, in its order, and the chosen one", () => {
            hold(true);
            const panel = openFilms();
            expect(
                layout
                    .categories()
                    ?.items()
                    .map((c) => c.id)
            ).toEqual(['3', '7', '12']);
            expect(layout.categories()?.count()).toBe(3);
            expect(layout.categories()?.chosenId()).toBe('3');

            panel.xtreamSelectedCategoryId.set(null);
            expect(layout.categories()?.chosenId()).toBeNull();
            panel.xtreamCategoryPills.set([]);
            expect(layout.categories()?.items()).toEqual([]);
            expect(layout.categories()?.count()).toBe(0);
        });

        it('chooses as the column does, never un-choosing the chosen one', () => {
            hold(true);
            const panel = openFilms();

            layout.categories()?.choose('7');
            expect(panel.onXtreamCategoryClicked).toHaveBeenCalledTimes(1);
            expect(panel.onXtreamCategoryClicked).toHaveBeenCalledWith({
                category_id: '7',
            });

            // Touching the chosen one in the column un-chooses it: its pill
            // leaves it chosen.
            panel.onXtreamCategoryClicked.mockClear();
            layout.categories()?.choose('3');
            expect(panel.onXtreamCategoryClicked).not.toHaveBeenCalled();

            // « Tout »: the column's own way back to every title.
            layout.categories()?.choose(null);
            expect(panel.showAllCategories).toHaveBeenCalledTimes(1);
            expect(panel.onXtreamCategoryClicked).not.toHaveBeenCalled();
        });

        // DEFAUT-TELEPHONE-CATEGORIES-PAGE-EN-TROP-F1 (Hugo, 29 Dec 2026 at
        // 16:17: « quand je fais categorie il me donne pas direct les trucs a
        // enleve il me met une page que je m'en fou completement »).
        it('lends the phone the box to check, never the column in its drawer', () => {
            hold(true);
            const panel = openFilms();
            const drawer = TestBed.inject(
                WorkspaceShellContextDrawerService
            ) as unknown as { open: jest.Mock };

            layout.manageCategories()?.run();
            expect(panel.openManageCategories).toHaveBeenCalledTimes(1);
            expect(drawer.open).not.toHaveBeenCalled();

            // Its counts not there yet, the box would not open: said.
            expect(layout.manageCategories()?.enabled()).toBe(true);
            panel.canManageXtreamCategories.set(false);
            expect(layout.manageCategories()?.enabled()).toBe(false);
        });

        // 4.64: the column says it at its top, which this phone does not show.
        it('lends the word on its French categories, all hidden: loaded once, never on the PC', async () => {
            hold(false);
            openFilms();
            expect(loadNotice).not.toHaveBeenCalled();

            hold(true);
            openFilms();
            // The pills do not wait for it.
            expect(layout.categories()?.items()).toHaveLength(3);
            expect(layout.categories()?.notice?.()).toBeNull();
            await new Promise((resolve) => setTimeout(resolve));
            const lent = {
                component: FrenchNoticeStubComponent,
                inputs: {
                    provider: 'xtreams',
                    playlistId: 'pl-1',
                    section: 'vod',
                    page: true,
                },
            };
            expect(layout.categories()?.notice?.()).toEqual(lent);

            // Turned and back, there at once: the page does not jump.
            phoneQuery.turn(false);
            fixture.detectChanges();
            phoneQuery.turn(true);
            fixture.detectChanges();
            expect(layout.categories()?.notice?.()).toEqual(lent);
            expect(loadNotice).toHaveBeenCalledTimes(1);
        });

        it('takes them back as the phone turns, the showcase leaves or the page goes', () => {
            hold(true);
            openFilms();
            expect(layout.categories()).not.toBeNull();

            // Turned to landscape, then upright again.
            phoneQuery.turn(false);
            fixture.detectChanges();
            expect(layout.categories()).toBeNull();
            phoneQuery.turn(true);
            fixture.detectChanges();
            expect(layout.categories()).not.toBeNull();

            fixture.componentRef.setInput('showcase', false);
            fixture.detectChanges();
            expect(layout.categories()).toBeNull();
            fixture.componentRef.setInput('showcase', true);
            fixture.detectChanges();
            expect(layout.categories()).not.toBeNull();

            fixture.destroy();
            expect(layout.categories()).toBeNull();
        });
    });

    // C527 A (Hugo, 12 Dec 2026 at 13:35: « 527A »): since C225 a (86d2401ab,
    // 30 Nov 2026) the downloads page has no column on the left and no route
    // asks for IPTVnator's « filter by type » panel; it was loaded at each
    // opening (~24.8 kB of the workspace chunk) and never shown. It is gone,
    // and nothing in the column names it any more.
    it('keeps no downloads column: the « filter by type » panel IPTVnator left is gone', () => {
        const source = ['html', 'ts']
            .map((ext) =>
                readFileSync(
                    join(
                        __dirname,
                        `workspace-shell-context-sidebar.component.${ext}`
                    ),
                    'utf8'
                )
            )
            .join('\n');

        expect(source).not.toMatch(/collection-context-panel|'collection'/i);
        expect(
            existsSync(
                join(
                    __dirname,
                    '../../../workspace-context-panel/workspace-collection-context-panel.component.ts'
                )
            )
        ).toBe(false);
    });

    describe('live sidebar collapse', () => {
        function setupLiveCategory(section: 'live' | 'itv' | 'vod'): void {
            fixture.componentRef.setInput('variant', 'category');
            fixture.componentRef.setInput('context', {
                provider: 'xtreams',
                playlistId: 'pl-1',
            });
            fixture.componentRef.setInput('section', section);
            fixture.detectChanges();
        }

        it('collapses the categories rail when the shared service is collapsed on a live route', () => {
            setupLiveCategory('live');

            liveSidebarService.setState('portal', 'collapsed');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );
        });

        it('folds the categories rail on the first level already (categories-hidden), on the live root too, since the all-items view carries the way back', () => {
            setupLiveCategory('live');

            liveSidebarService.setState('portal', 'categories-hidden');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );

            liveSidebarService.setState('portal', 'expanded');
            fixture.detectChanges();
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );
        });

        it('keeps the rail visible while the Xtream content gate blocks the live layout, which would carry the way back', () => {
            setupLiveCategory('live');
            liveSidebarService.setState('portal', 'categories-hidden');
            xtreamBlocked.set(true);
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );

            xtreamBlocked.set(false);
            fixture.detectChanges();
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );
        });

        it('takes the folded rail out of the focus order with inert, except inside the open phone drawer', () => {
            setupLiveCategory('live');
            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );

            liveSidebarService.setState('portal', 'categories-hidden');
            fixture.detectChanges();
            expect(aside.hasAttribute('inert')).toBe(true);

            drawerOpen.set(true);
            fixture.detectChanges();
            expect(aside.hasAttribute('inert')).toBe(false);

            drawerOpen.set(false);
            liveSidebarService.setState('portal', 'expanded');
            fixture.detectChanges();
            expect(aside.hasAttribute('inert')).toBe(false);
        });

        it('hands focus to the panel whenever the rail actually unfolds, including from player-only on the live root', async () => {
            liveSidebarService.setState('portal', 'expanded');
            setupLiveCategory('live');
            const panel = fixture.debugElement.query(
                By.directive(MockWorkspaceContextPanelComponent)
            ).componentInstance as MockWorkspaceContextPanelComponent;

            (document.activeElement as HTMLElement | null)?.blur();

            liveSidebarService.collapse('portal');
            fixture.detectChanges();
            liveSidebarService.expand('portal');
            fixture.detectChanges();
            await new Promise<void>((resolve) =>
                queueMicrotask(() => resolve())
            );

            // The panel offered no control (categories not loaded), so the
            // rail itself takes focus.
            expect(panel.focusTarget).toHaveBeenCalledTimes(1);
            expect(document.activeElement).toBe(
                fixture.nativeElement.querySelector(
                    'aside.context-panel--route'
                )
            );

            const control = document.createElement('button');
            fixture.nativeElement.appendChild(control);
            const origins: unknown[] = [];
            TestBed.inject(FocusMonitor)
                .monitor(control)
                .subscribe((origin) => origins.push(origin));
            panel.focusTarget.mockReturnValue(control);
            (document.activeElement as HTMLElement | null)?.blur();
            liveSidebarService.setState('portal', 'categories-hidden');
            fixture.detectChanges();
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'b',
                    ctrlKey: true,
                    bubbles: true,
                })
            );
            liveSidebarService.showCategories('portal');
            fixture.detectChanges();
            await new Promise<void>((resolve) =>
                queueMicrotask(() => resolve())
            );

            expect(document.activeElement).toBe(control);
            // The app moved it, no key did: no tooltip over the sliding rail.
            expect(origins).toEqual(['program']);
        });

        it('also collapses on the Stalker itv section', () => {
            setupLiveCategory('itv');

            liveSidebarService.setState('portal', 'collapsed');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );
        });

        it('does not collapse the categories rail on non-live sections', () => {
            setupLiveCategory('vod');

            liveSidebarService.setState('portal', 'collapsed');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );
        });

        it('keeps the categories rail expanded when the service is expanded', () => {
            setupLiveCategory('live');

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );
        });
    });
});
