import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
    Component,
    Directive,
    forwardRef,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
    type Provider,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { filter, of, Subject } from 'rxjs';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    NavigationEnd,
    Router,
    RouterOutlet,
    provideRouter,
} from '@angular/router';
import { By } from '@angular/platform-browser';
import {
    WorkspaceBarOverlayService,
    WorkspaceModalCoverService,
    WorkspaceScrollMemoryService,
    WorkspacePortalContext,
    WorkspaceShellContextPanel,
} from '@iptvnator/workspace/shell/util';
import { NetworkStatusService } from '@iptvnator/services';
import {
    CATALOG_SHOWCASE,
    CatalogShowcaseLayoutService,
    SheetUnderBarService,
} from '@iptvnator/portal/shared/util';
import { LayoutSlideDirective } from './layout-slide.directive';
import { WorkspaceShellContextSidebarComponent } from './components/workspace-shell-context-sidebar/workspace-shell-context-sidebar.component';
import { WorkspaceShellComponent } from './workspace-shell.component';
import { WorkspaceBarService } from './services/workspace-bar.service';
import { WorkspaceShellFacade } from './services/workspace-shell.facade';
import { WorkspaceKeyboardShortcutsService } from '../workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service';
import { SHEET_SYMBOL_FACES, SHEET_SYMBOL_GLYPHS } from './warm-symbol-font';

@Component({
    selector: 'app-workspace-shell-offline-banner',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellOfflineBannerComponent {}

/** The single top bar: it carries the header, and nothing else projected. */
@Component({
    selector: 'app-workspace-shell-rail',
    template:
        '<ng-content select="app-workspace-shell-header" /><ng-content />',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellRailComponent {
    readonly overContent = input(false);
    readonly overShowcase = input(false);
    readonly tabs = input<unknown[]>([]);
    readonly activeTab = input<string | null>(null);
    readonly openingTab = input<string | null>(null);
    readonly moreLinks = input<unknown[]>([]);
    readonly downloadsCount = input(0);
    readonly isSettingsRoute = input(false);
    readonly hasPageBack = input(false);
    readonly pageTitled = input(false);
    readonly tabSelected = output<string>();

    closeMore = jest.fn();
}

@Component({
    selector: 'app-workspace-shell-header',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellHeaderComponent {
    readonly backTarget = input<unknown>(null);
    readonly searchQuery = input('');
    readonly canUseSearch = input(false);
    readonly searchPlaceholder = input('');
    readonly searchStatusLabel = input('');
    readonly headerShortcut = input<unknown>(null);
    readonly hasNoPlaylists = input(false);
    readonly isSettingsRoute = input(false);
    readonly searchOwnedByPage = input(false);
    readonly phoneTitle = input<string | null>(null);
    readonly phoneAction = input<unknown>(null);
    readonly searchOpensPage = input(false);
    readonly phoneSearchScreen = input(false);
    readonly showContextDrawerToggle = input(false);
    readonly isContextDrawerOpen = input(false);
    readonly headerSidebarToggle = input<unknown>(null);
    readonly workRing = input<unknown>(null);
    readonly workRingOpened = output<void>();
    readonly backRequested = output<void>();
    readonly searchChanged = output<string>();
    readonly searchSubmitted = output<string>();
    readonly searchPageRequested = output<void>();
    readonly headerShortcutRequested = output<void>();
    readonly headerSidebarToggleRequested = output<void>();
    readonly contextDrawerToggleRequested = output<void>();

    focusSearchInput = jest.fn();
    containsSearchInput = jest.fn(() => false);
    focusContextDrawerToggle = jest.fn(() => true);
}

@Component({
    selector: 'app-workspace-shell-context-sidebar',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
    // Found by the shell's own query, as the real column.
    providers: [
        {
            provide: WorkspaceShellContextSidebarComponent,
            useExisting: forwardRef(
                () => MockWorkspaceShellContextSidebarComponent
            ),
        },
    ],
})
class MockWorkspaceShellContextSidebarComponent {
    readonly variant = input<WorkspaceShellContextPanel>('none');
    readonly context = input<WorkspacePortalContext | null>(null);
    readonly section = input<string | null>(null);
    readonly showcase = input(false);
}

// Tripwire: the real shell no longer renders the MPV/VLC dock. This stand-in
// stays in its imports, so a template that brings the footer back renders it
// and "never shows an MPV/VLC footer" falls.
@Component({
    selector: 'app-external-playback-dock',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockExternalPlaybackDockComponent {
    readonly session = input<unknown>(null);
}

@Component({
    selector: 'app-playlist-drop-overlay',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockPlaylistDropOverlayComponent {
    readonly state = input<unknown>({ kind: 'idle' });
}

@Directive({
    selector: '[appPlaylistDropZone]',
    exportAs: 'playlistDropZone',
    standalone: true,
})
class MockPlaylistDropZoneDirective {
    readonly overlayState = signal({ kind: 'idle' });
}

@Component({
    selector: 'app-workspace-shell-import-overlay',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellImportOverlayComponent {}

/** The phone's bottom bar, laid only when the phone is held upright. */
@Component({
    selector: 'app-workspace-shell-bottom-bar',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellBottomBarComponent {
    readonly tabs = input<unknown[]>([]);
    readonly activeTab = input<string | null>(null);
    readonly openingTab = input<string | null>(null);
    readonly tabSelected = output<string>();
}

class MockWorkspaceBarService {
    readonly tabs = signal([]);
    readonly activeTab = signal(null);
    readonly openingTab = signal<string | null>(null);
    readonly moreLinks = signal([]);
    readonly pageBack = signal<unknown>(null);
    readonly phoneTitle = signal<string | null>(null);
    readonly phoneAction = signal<unknown>(null);
    readonly phoneSearchScreen = signal(false);
    runPhoneParentBack = jest.fn((): boolean => false);
    open = jest.fn();
}

class MockWorkspaceShellFacade {
    goBack = jest.fn();
    readonly currentSection = signal<string | null>(null);
    readonly isSettingsRoute = signal(false);
    readonly isDashboardRoute = signal(false);
    readonly searchQuery = signal('');
    readonly searchCapability = signal<{ advancedRouteTarget: unknown }>({
        advancedRouteTarget: null,
    });
    readonly canUseSearch = signal(true);
    readonly searchPlaceholder = signal(
        'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER'
    );
    readonly searchStatusLabel = signal('');
    readonly headerShortcut = signal(null);
    readonly hasNoPlaylists = signal(false);
    readonly activeDownloadsCount = signal(3);
    readonly headerSidebarToggle = signal(null);
    toggleLiveSidebar = jest.fn();
    readonly showContextPanel = signal(true);
    readonly hasContextPanelContent = signal(true);
    readonly contextPanel = signal<WorkspaceShellContextPanel>('category');
    readonly currentContext = signal<WorkspacePortalContext | null>(null);
    // Tripwires: what the old footer read, set as if MPV played with its
    // footer on. The shell reads neither any more.
    readonly showExternalPlaybackBar = signal(true);
    readonly externalPlaybackSession = signal({ id: 'session-1' });
    readonly showXtreamImportOverlay = signal(false);
    readonly isElectron = true;
    readonly canRefreshPlaylist = signal(true);
    readonly isRefreshingPlaylist = signal(false);
    refreshCurrentPlaylist = jest.fn();
    readonly workRing = signal(null);
    openLoadingScreen = jest.fn();

    onSearchInput = jest.fn();
    onSearchEnter = jest.fn();
    openAddPlaylistDialog = jest.fn();
    runHeaderShortcut = jest.fn();
}

/** 4-29: the device's network, as NetworkStatusService reads it. */
const networkOnline = signal(true);

async function renderShell(
    facade: MockWorkspaceShellFacade,
    bar = new MockWorkspaceBarService(),
    extraProviders: Provider[] = []
): Promise<ComponentFixture<WorkspaceShellComponent>> {
    networkOnline.set(true);
    await TestBed.configureTestingModule({
        imports: [WorkspaceShellComponent],
        providers: [
            ...extraProviders,
            provideRouter([]),
            {
                provide: NetworkStatusService,
                useValue: { online: networkOnline },
            },
            {
                provide: TranslateService,
                useValue: {
                    instant: (key: string) => key,
                    get: (key: string) => of(key),
                    stream: (key: string) => of(key),
                    onLangChange: new Subject(),
                    onTranslationChange: new Subject(),
                    onDefaultLangChange: new Subject(),
                    currentLang: 'en',
                    defaultLang: 'en',
                },
            },
        ],
    })
        .overrideComponent(WorkspaceShellComponent, {
            set: {
                imports: [
                    CdkTrapFocus,
                    RouterOutlet,
                    TranslatePipe,
                    MockExternalPlaybackDockComponent,
                    MockPlaylistDropOverlayComponent,
                    MockPlaylistDropZoneDirective,
                    MockWorkspaceShellContextSidebarComponent,
                    MockWorkspaceShellHeaderComponent,
                    MockWorkspaceShellImportOverlayComponent,
                    MockWorkspaceShellRailComponent,
                    MockWorkspaceShellOfflineBannerComponent,
                    MockWorkspaceShellBottomBarComponent,
                    LayoutSlideDirective,
                ],
                providers: [
                    { provide: WorkspaceShellFacade, useValue: facade },
                    { provide: WorkspaceBarService, useValue: bar },
                    {
                        provide: WorkspaceKeyboardShortcutsService,
                        useValue: {},
                    },
                    // The drawer is root-provided, as in the app: the shell
                    // and `WorkspaceModalCoverService` read the same one.
                ],
            },
        })
        .compileComponents();

    const fixture = TestBed.createComponent(WorkspaceShellComponent);
    fixture.detectChanges();
    return fixture;
}

function child<T>(
    fixture: ComponentFixture<WorkspaceShellComponent>,
    type: new (...args: never[]) => T
): T {
    return fixture.debugElement.query(By.directive(type))
        .componentInstance as T;
}

describe('WorkspaceShellComponent', () => {
    // R1 (18 Nov 2026): Films' showcase came through `import()` after the
    // page's first frame and pushed its title and cards down. The shell loads
    // it once the first page has rendered, like the web players: Films then
    // has it from its first render.
    // Idée 3: the Search page has its own large field, so the bar hides its
    // own there and keeps it everywhere else. Defect #20 (window 5, 20 Nov
    // 2026 at 22:32): Settings has its own field too (mock-up reglages.html,
    // no magnifier in the bar) — the bar's opened beside it with the same
    // text and pushed two tabs out of the bar.
    // R3, C215 a: the global search page left the app; only Settings keeps
    // a field of its own.
    it('leaves the search to the Settings page, which has its own field', async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const header = child(fixture, MockWorkspaceShellHeaderComponent);
        expect(header.searchOwnedByPage()).toBe(false);

        facade.isSettingsRoute.set(true);
        fixture.detectChanges();
        expect(header.searchOwnedByPage()).toBe(true);
    });

    // T-ENTETE, 2nd step (Hugo, 7 Dec 2026 at 19:53, #2170): a phone's titled
    // screen heads the bar with Back and its name; Back leads to its parent
    // when no history is behind it. A drawer keeps its button (Comptes with
    // M3U lists only).
    it("hands a phone's titled screen its name, keeps its drawer's button, and runs its parent Back first", async () => {
        const facade = new MockWorkspaceShellFacade();
        const bar = new MockWorkspaceBarService();
        const fixture = await renderShell(facade, bar);
        const header = child(fixture, MockWorkspaceShellHeaderComponent);
        const rail = child(fixture, MockWorkspaceShellRailComponent);
        expect(header.phoneTitle()).toBeNull();
        // The tab just clicked reaches the bar before its page is open.
        bar.openingTab.set('movies');
        fixture.detectChanges();
        expect(rail.openingTab()).toBe('movies');
        expect(rail.activeTab()).toBeNull();
        expect(rail.pageTitled()).toBe(false);
        expect(header.showContextDrawerToggle()).toBe(true);

        header.backRequested.emit();
        expect(bar.runPhoneParentBack).toHaveBeenCalledTimes(1);
        expect(facade.goBack).toHaveBeenCalledTimes(1);

        bar.phoneTitle.set('Favoris');
        bar.runPhoneParentBack.mockReturnValue(true);
        fixture.detectChanges();
        expect(header.phoneTitle()).toBe('Favoris');
        expect(rail.pageTitled()).toBe(true);
        expect(header.showContextDrawerToggle()).toBe(true);

        header.backRequested.emit();
        expect(bar.runPhoneParentBack).toHaveBeenCalledTimes(2);
        expect(facade.goBack).toHaveBeenCalledTimes(1);
    });

    // 3R-TEL-LOUPE-DROITE: the phone's magnifier opens the account's search
    // page (what Enter opens) when it has one; on that page the bar drops its
    // round buttons for the open field, like a titled screen.
    it("wires the phone's magnifier to the account's search page", async () => {
        const facade = new MockWorkspaceShellFacade();
        const bar = new MockWorkspaceBarService();
        const fixture = await renderShell(facade, bar);
        const header = child(fixture, MockWorkspaceShellHeaderComponent);
        const rail = child(fixture, MockWorkspaceShellRailComponent);
        expect(header.searchOpensPage()).toBe(false);
        expect(header.phoneSearchScreen()).toBe(false);
        expect(rail.pageTitled()).toBe(false);

        facade.searchCapability.set({
            advancedRouteTarget: ['/workspace', 'xtreams', 'p1', 'search'],
        });
        bar.phoneSearchScreen.set(true);
        fixture.detectChanges();
        expect(header.searchOpensPage()).toBe(true);
        expect(header.phoneSearchScreen()).toBe(true);
        expect(rail.pageTitled()).toBe(true);

        header.searchPageRequested.emit();
        expect(facade.onSearchEnter).toHaveBeenCalledTimes(1);
        expect(facade.onSearchEnter).toHaveBeenCalledWith('');
    });

    it("warms Films' showcase once the first page has rendered", async () => {
        const loader = jest.fn(() => Promise.resolve(class {}));
        await renderShell(new MockWorkspaceShellFacade(), undefined, [
            { provide: CATALOG_SHOWCASE, useValue: loader },
        ]);
        expect(loader).not.toHaveBeenCalled();

        await TestBed.inject(Router).navigateByUrl('/');
        await new Promise((resolve) => setTimeout(resolve, 1100));

        expect(loader).toHaveBeenCalledTimes(1);
    });

    // H26 4-6: the sheets' « ★ » is laid out ahead, so the first sheet after
    // a start does not wait for its system font in its first layout.
    // 3O-MELANGE: the shells of the cases that navigate without waiting are
    // gone, but their warm-up still lays the symbol out a second later: run
    // just before this case, theirs landed in its real one-second wait (3
    // instead of 1). This shell's clock is fake from its start, so only it
    // moves, and only when the case moves it; the real timers left behind
    // fire after the case.
    it("lays the sheets' symbol out once the first page has rendered", async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
        const append = jest.spyOn(document.body, 'appendChild');
        const warmed = () =>
            append.mock.calls.filter(
                ([node]) =>
                    node.textContent ===
                    SHEET_SYMBOL_GLYPHS.repeat(SHEET_SYMBOL_FACES.length)
            ).length;
        try {
            await renderShell(new MockWorkspaceShellFacade());
            jest.advanceTimersByTime(1100);
            expect(warmed()).toBe(0);

            await TestBed.inject(Router).navigateByUrl('/');
            expect(warmed()).toBe(0);
            jest.advanceTimersByTime(999);
            expect(warmed()).toBe(0);
            jest.advanceTimersByTime(101);
            expect(warmed()).toBe(1);

            jest.advanceTimersByTime(10_000);
            expect(warmed()).toBe(1);
        } finally {
            append.mockRestore();
            jest.useRealTimers();
        }
    });
    // Back from a detail puts the home page where it was (Hugo, 18 Nov 2026
    // at 02:13): the scroll memory reads the shell's own scroller.
    it('hands its scroller to the scroll memory, once it exists', async () => {
        const attach = jest
            .spyOn(WorkspaceScrollMemoryService.prototype, 'attach')
            .mockImplementation(() => undefined);
        try {
            const fixture = await renderShell(new MockWorkspaceShellFacade());

            expect(attach).toHaveBeenCalledTimes(1);
            const [container] = attach.mock.calls[0];
            expect(container()).toBe(
                fixture.nativeElement.querySelector('main.workspace-content')
            );
        } finally {
            attach.mockRestore();
        }
    });

    // T7a F4: Films' toolbar "Refresh" refreshes the playlist, lent by the
    // shell while it lives (the palette's « Refresh playlist » left with it:
    // 3R-PALETTE-CTRL-K-SUPPRIMER-F1).
    it("lends Films' toolbar the playlist refresh while it lives", async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const layout = TestBed.inject(CatalogShowcaseLayoutService);

        const lent = layout.refresh();
        expect(lent?.enabled).toBe(facade.canRefreshPlaylist);
        expect(lent?.busy).toBe(facade.isRefreshingPlaylist);
        lent?.run();
        expect(facade.refreshCurrentPlaylist).toHaveBeenCalledTimes(1);

        fixture.destroy();
        expect(layout.refresh()).toBeNull();
    });

    it('creates and renders the shell composition with mocked children', async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);

        expect(fixture.componentInstance).toBeTruthy();
        const rail: HTMLElement = fixture.nativeElement.querySelector(
            'app-workspace-shell-rail'
        );
        expect(rail).not.toBeNull();
        // The old Aurora's single bar: the header sits inside it (its search).
        expect(rail.querySelector('app-workspace-shell-header')).not.toBeNull();
        expect(
            child(fixture, MockWorkspaceShellRailComponent).downloadsCount()
        ).toBe(3);
        expect(
            fixture.nativeElement.querySelector(
                'app-workspace-shell-context-sidebar'
            )
        ).not.toBeNull();
    });

    // MPV and VLC are gone from the app: the shell has no now-playing footer
    // any more, even with the old setting on and a session reported (the
    // stand-in facade's tripwires).
    it('never shows an MPV/VLC now-playing footer', async () => {
        const fixture = await renderShell(new MockWorkspaceShellFacade());
        expect(
            fixture.nativeElement.querySelector('footer.workspace-now-playing')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-external-playback-dock')
        ).toBeNull();
    });

    it('opens a bar tab through the bar service', async () => {
        const facade = new MockWorkspaceShellFacade();
        const bar = new MockWorkspaceBarService();
        const fixture = await renderShell(facade, bar);
        const rail = child(fixture, MockWorkspaceShellRailComponent);

        rail.tabSelected.emit('movies');

        expect(bar.open).toHaveBeenCalledWith('movies');
    });

    // Hugo, 29 Nov 2026 at 20:42 (C215 a): the account switcher and
    // « Ajouter une source » left « ⋯ » for good — on every page.
    it.each([false, true])(
        'puts no account switcher in the bar (Settings: %s)',
        async (onSettings) => {
            const facade = new MockWorkspaceShellFacade();
            facade.isSettingsRoute.set(onSettings);
            const fixture = await renderShell(facade);
            const rail: HTMLElement = fixture.nativeElement.querySelector(
                'app-workspace-shell-rail'
            );

            expect(
                fixture.nativeElement.querySelector('app-playlist-switcher')
            ).toBeNull();
            expect(rail.querySelector('[railAccount]')).toBeNull();
            expect(facade.openAddPlaylistDialog).not.toHaveBeenCalled();
        }
    );

    it('leaves room for the Back pill under the bar only while there is one', async () => {
        const facade = new MockWorkspaceShellFacade();
        const bar = new MockWorkspaceBarService();
        const fixture = await renderShell(facade, bar);
        const body = (): HTMLElement =>
            fixture.nativeElement.querySelector('.workspace-body');

        expect(body().classList).not.toContain('has-back');
        bar.pageBack.set({});
        fixture.detectChanges();
        expect(body().classList).toContain('has-back');
    });

    it('runs the home page under the bar, which drops its background over the showcase', async () => {
        const facade = new MockWorkspaceShellFacade();
        facade.showContextPanel.set(false);
        const fixture = await renderShell(facade);
        const shell = (): HTMLElement =>
            fixture.nativeElement.querySelector('.workspace-shell');
        const rail = child(fixture, MockWorkspaceShellRailComponent);
        const overlay = TestBed.inject(WorkspaceBarOverlayService);
        const showcase = {};

        // Another page: nothing runs under the bar.
        overlay.setShowcaseUnderBar(showcase, true);
        fixture.detectChanges();
        expect(shell().classList).not.toContain('content-under-bar');
        expect(rail.overContent()).toBe(false);
        expect(rail.overShowcase()).toBe(false);

        // The home page, its showcase under the bar.
        facade.isDashboardRoute.set(true);
        fixture.detectChanges();
        expect(shell().classList).toContain('content-under-bar');
        expect(rail.overContent()).toBe(true);
        expect(rail.overShowcase()).toBe(true);

        // Scrolled: the rows pass under it, its background comes back.
        overlay.setShowcaseUnderBar(showcase, false);
        fixture.detectChanges();
        expect(rail.overContent()).toBe(true);
        expect(rail.overShowcase()).toBe(false);

        // Beside a context panel, or under the network's offline banner
        // (4-29), the page starts under the bar as elsewhere.
        overlay.setShowcaseUnderBar(showcase, true);
        facade.showContextPanel.set(true);
        fixture.detectChanges();
        expect(shell().classList).not.toContain('content-under-bar');
        expect(rail.overShowcase()).toBe(false);
        facade.showContextPanel.set(false);
        networkOnline.set(false);
        fixture.detectChanges();
        expect(shell().classList).not.toContain('content-under-bar');
        expect(rail.overShowcase()).toBe(false);
        networkOnline.set(true);
        fixture.detectChanges();
        expect(shell().classList).toContain('content-under-bar');
        overlay.setShowcaseUnderBar(showcase, false);
    });

    // C263 a (Hugo, 1 Dec 2026 at 03:31, the band around « Retour »): the
    // sheet asks, the shell runs it under the bar and its Back pill.
    it('runs a sheet under the bar, the bar clear over its image (C263 a)', async () => {
        const facade = new MockWorkspaceShellFacade();
        facade.showContextPanel.set(false);
        const fixture = await renderShell(facade);
        const shell = (): HTMLElement =>
            fixture.nativeElement.querySelector('.workspace-shell');
        const rail = child(fixture, MockWorkspaceShellRailComponent);
        const sheets = TestBed.inject(SheetUnderBarService);
        const saved = {
            matchMedia: window.matchMedia,
            observer: window.IntersectionObserver,
        };
        let report: IntersectionObserverCallback = () => undefined;
        const define = (name: string, value: unknown) =>
            Object.defineProperty(window, name, {
                configurable: true,
                writable: true,
                value,
            });
        define('matchMedia', () => ({
            matches: true,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        }));
        define(
            'IntersectionObserver',
            class {
                constructor(callback: IntersectionObserverCallback) {
                    report = callback;
                }
                observe = () => undefined;
                disconnect = () => undefined;
            }
        );
        const imageLeft = (left: boolean) => {
            report(
                [{ isIntersecting: left }] as IntersectionObserverEntry[],
                {} as IntersectionObserver
            );
            fixture.detectChanges();
        };
        try {
            // No sheet: nothing runs under the bar.
            fixture.detectChanges();
            expect(shell().classList).not.toContain('sheet-under-bar');
            expect(rail.overContent()).toBe(false);

            // A sheet opens: under the bar, its image under it.
            const stop = sheets.watch({}, document.createElement('div'));
            imageLeft(true);
            expect(shell().classList).toContain('sheet-under-bar');
            expect(shell().classList).not.toContain('content-under-bar');
            expect(rail.overContent()).toBe(true);
            expect(rail.overShowcase()).toBe(true);

            // Scrolled past its image: the bar's background comes back.
            imageLeft(false);
            expect(rail.overContent()).toBe(true);
            expect(rail.overShowcase()).toBe(false);
            imageLeft(true);

            // Beside a context panel, under the offline banner, or on the
            // home page (which keeps the bar clear itself): as before.
            facade.showContextPanel.set(true);
            fixture.detectChanges();
            expect(shell().classList).not.toContain('sheet-under-bar');
            expect(rail.overShowcase()).toBe(false);
            facade.showContextPanel.set(false);
            networkOnline.set(false);
            fixture.detectChanges();
            expect(shell().classList).not.toContain('sheet-under-bar');
            networkOnline.set(true);
            // The account's strip heads the sheet too: it hid behind the bar
            // (DEFAUT-FILMS-SANS-VITRINE-PORTAIL-MUET-F7).
            const layout = TestBed.inject(CatalogShowcaseLayoutService);
            const strip = {};
            layout.showNotice(strip, true);
            fixture.detectChanges();
            expect(shell().classList).not.toContain('sheet-under-bar');
            layout.showNotice(strip, false);
            fixture.detectChanges();
            expect(shell().classList).toContain('sheet-under-bar');
            facade.isDashboardRoute.set(true);
            fixture.detectChanges();
            expect(shell().classList).not.toContain('sheet-under-bar');
            expect(shell().classList).toContain('content-under-bar');
            facade.isDashboardRoute.set(false);

            // The sheet leaves: the page below the bar again.
            stop();
            fixture.detectChanges();
            expect(shell().classList).not.toContain('sheet-under-bar');
            expect(rail.overContent()).toBe(false);
            expect(rail.overShowcase()).toBe(false);
        } finally {
            define('matchMedia', saved.matchMedia);
            define('IntersectionObserver', saved.observer);
        }
    });

    // Hugo, 8 Dec 2026 at 01:33 and 01:38 (« 1a »): on a phone held upright
    // the bar is clear while the page sits at its top, veiled once a page
    // scroller leaves it, and clear again on the next page.
    it('veils the bar on a phone only once the page scrolls (« 1a »)', async () => {
        const saved = window.matchMedia;
        const define = (target: object, name: string, value: unknown) =>
            Object.defineProperty(target, name, {
                configurable: true,
                writable: true,
                value,
            });
        define(window, 'matchMedia', () => ({
            matches: true,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        }));
        try {
            const facade = new MockWorkspaceShellFacade();
            facade.isDashboardRoute.set(true);
            facade.showContextPanel.set(false);
            const fixture = await renderShell(facade);
            const rail = child(fixture, MockWorkspaceShellRailComponent);
            // The home page at its top: clear (the PC's bar is veiled there).
            expect(rail.overContent()).toBe(false);

            const scroller = document.createElement('div');
            const content: HTMLElement =
                fixture.nativeElement.querySelector('.workspace-content');
            content.appendChild(scroller);
            define(scroller, 'scrollHeight', 1000);
            define(scroller, 'clientHeight', 500);
            const scrollTo = (top: number) => {
                define(scroller, 'scrollTop', top);
                scroller.dispatchEvent(new Event('scroll'));
                fixture.detectChanges();
            };
            scrollTo(200);
            expect(rail.overContent()).toBe(true);
            scrollTo(0);
            expect(rail.overContent()).toBe(false);

            // The mark a page's box keeps never stays on the shell's own, which
            // the next page gets too: Direct's red dots would no longer beat
            // (5-POINTS-ROUGES-ETEINTS-APRES-UN-DEFILEMENT-F3).
            content.dispatchEvent(new Event('scroll'));
            expect(content.className).toContain('is-scrolling');
            expect(content.className).not.toContain('has-scrolled');
            expect(scroller.className).toContain('has-scrolled');

            // Scrolled, then left: the next page starts clear.
            scrollTo(200);
            await TestBed.inject(Router).navigateByUrl('/');
            fixture.detectChanges();
            expect(rail.overContent()).toBe(false);
        } finally {
            define(window, 'matchMedia', saved);
        }
    });

    // DEFAUT-TELEPHONE-CATEGORIES-PAGE-EN-TROP-F1 (Hugo, 29 Dec 2026 at 16:17:
    // « une page que je m'en fou completement »): on a phone, Films and Series
    // open the box from their pills; the bar's round led to the page too.
    it.each([
        { phone: true, lead: 'Films', fixed: false, drawn: false },
        { phone: true, lead: 'Direct', fixed: true, drawn: true },
        { phone: false, lead: 'Films', fixed: false, drawn: true },
    ])(
        'on $lead, phone $phone: the button to the column drawn, $drawn',
        async ({ phone, fixed, drawn }) => {
            const saved = window.matchMedia;
            const define = (value: unknown) =>
                Object.defineProperty(window, 'matchMedia', {
                    configurable: true,
                    writable: true,
                    value,
                });
            define(() => ({
                matches: phone,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            }));
            const fixture = await renderShell(new MockWorkspaceShellFacade());
            const layout = TestBed.inject(CatalogShowcaseLayoutService);
            try {
                const header = child(
                    fixture,
                    MockWorkspaceShellHeaderComponent
                );
                // A page without the showcase (Stalker): its only way there.
                expect(header.showContextDrawerToggle()).toBe(true);
                layout.fixedLead.set(fixed);
                layout.active.set(true);
                fixture.detectChanges();
                expect(header.showContextDrawerToggle()).toBe(drawn);
            } finally {
                layout.active.set(false);
                layout.fixedLead.set(false);
                define(saved);
            }
        }
    );

    // Hugo, 1 Dec 2026 at 14:13 (« Direct il y a encore un bloc noir »):
    // Direct runs under the bar as Films does, but nothing ever passes under
    // it there — its page never scrolls, only its grid and its column, each
    // in its own box below its header (T12 D3). The bar rests there, as on
    // the pages below it (C263 a); over Films, whose page scrolls under it,
    // it keeps its own background.
    it('rests the bar over Direct, where nothing passes under it, not over Films', async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const shell = (): HTMLElement =>
            fixture.nativeElement.querySelector('.workspace-shell');
        const rail = child(fixture, MockWorkspaceShellRailComponent);
        const layout = TestBed.inject(CatalogShowcaseLayoutService);

        // Direct: laid out under the bar, its column under its header, and
        // the bar at rest — no background of its own in Aurora.
        layout.active.set(true);
        layout.fixedLead.set(true);
        layout.leadHeight.set(180);
        fixture.detectChanges();
        expect(shell().classList).toContain('catalog-showcase');
        expect(shell().classList).toContain('catalog-showcase--fixed');
        expect(rail.overContent()).toBe(false);
        expect(rail.overShowcase()).toBe(false);

        // Films: its page scrolls under the bar, which keeps its background
        // and blur over it, as before.
        layout.fixedLead.set(false);
        fixture.detectChanges();
        expect(shell().classList).not.toContain('catalog-showcase--fixed');
        expect(rail.overContent()).toBe(true);

        // Back on Direct: at rest again; the page left, still at rest.
        layout.fixedLead.set(true);
        fixture.detectChanges();
        expect(rail.overContent()).toBe(false);
        layout.active.set(false);
        layout.fixedLead.set(false);
        fixture.detectChanges();
        expect(shell().classList).not.toContain('catalog-showcase');
        expect(rail.overContent()).toBe(false);
    });

    // C276 a (Hugo, 1 Dec 2026 at 17:49, « 276 A »): Films during a search
    // has no showcase at its top, its title 20px under the bar — the bar
    // rests until the title goes under it, then takes its background back.
    it('rests the bar over Films while its top is clear of it, not once the page scrolls under (C276 a)', async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const rail = child(fixture, MockWorkspaceShellRailComponent);
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const films = {};
        const series = {};

        layout.active.set(true);
        layout.leadHeight.set(120);
        fixture.detectChanges();
        expect(rail.overContent()).toBe(true);

        layout.setTopClear(films, true);
        fixture.detectChanges();
        expect(rail.overContent()).toBe(false);
        expect(rail.overShowcase()).toBe(false);

        // Scrolled: the title under the bar, its background and blur back.
        layout.setTopClear(films, false);
        fixture.detectChanges();
        expect(rail.overContent()).toBe(true);

        // Films left for Series, both reporting a moment: one leaving never
        // darkens the bar over the other.
        layout.setTopClear(films, true);
        layout.setTopClear(series, true);
        layout.setTopClear(films, false);
        fixture.detectChanges();
        expect(rail.overContent()).toBe(false);
        layout.setTopClear(series, false);
        layout.active.set(false);
        fixture.detectChanges();
        expect(rail.overContent()).toBe(false);
    });

    // The old Aurora's Films (Hugo, 17 Nov 2026 at 13:22: "films on garde
    // comme l'ancien avec la vitrine"): the page asks, the shell lays out.
    it('lays Films out as the old Aurora’s while the page asks, its categories below the showcase', async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const shell = (): HTMLElement =>
            fixture.nativeElement.querySelector('.workspace-shell');
        const column = (): HTMLElement =>
            fixture.nativeElement.querySelector(
                'app-workspace-shell-context-sidebar'
            );
        const rail = child(fixture, MockWorkspaceShellRailComponent);
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const overlay = TestBed.inject(WorkspaceBarOverlayService);
        const showcase = {};
        // The categories take the old column's look only on Films (F3).
        const sidebarShowcase = (): boolean =>
            child(
                fixture,
                MockWorkspaceShellContextSidebarComponent
            ).showcase();

        // IPTVnator's catalogue: nothing runs under the bar.
        overlay.setShowcaseUnderBar(showcase, true);
        fixture.detectChanges();
        expect(shell().classList).not.toContain('catalog-showcase');
        expect(rail.overContent()).toBe(false);
        expect(rail.overShowcase()).toBe(false);
        expect(sidebarShowcase()).toBe(false);

        // Films with its showcase under the bar, the title under it.
        layout.active.set(true);
        layout.leadHeight.set(640);
        fixture.detectChanges();
        expect(sidebarShowcase()).toBe(true);
        expect(shell().classList).toContain('catalog-showcase');
        expect(shell().classList).not.toContain('content-under-bar');
        expect(column().style.getPropertyValue('--catalog-lead-height')).toBe(
            '640px'
        );
        expect(rail.overContent()).toBe(true);
        expect(rail.overShowcase()).toBe(true);
        // Films' column rises; Direct's stays under its header (T12 D3).
        expect(shell().classList).not.toContain('catalog-showcase--fixed');
        layout.fixedLead.set(true);
        fixture.detectChanges();
        expect(shell().classList).toContain('catalog-showcase--fixed');
        layout.fixedLead.set(false);
        fixture.detectChanges();

        // Under the offline banner or the account's strip, the page stays
        // ours and starts below the bar, which rests: nothing passes under it
        // (DEFAUT-FILMS-SANS-VITRINE-PORTAIL-MUET-F7).
        const strip = {};
        for (const show of [
            (shown: boolean) => networkOnline.set(!shown),
            (shown: boolean) => layout.showNotice(strip, shown),
        ]) {
            show(true);
            fixture.detectChanges();
            expect(shell().classList).toContain('catalog-showcase');
            expect(shell().classList).toContain('catalog-showcase--noticed');
            expect(sidebarShowcase()).toBe(true);
            expect(rail.overContent()).toBe(false);
            expect(rail.overShowcase()).toBe(false);
            show(false);
            fixture.detectChanges();
            expect(shell().classList).not.toContain(
                'catalog-showcase--noticed'
            );
            expect(rail.overContent()).toBe(true);
            expect(rail.overShowcase()).toBe(true);
        }

        // The page left: the shell is IPTVnator's again.
        layout.active.set(false);
        fixture.detectChanges();
        expect(sidebarShowcase()).toBe(false);
        expect(shell().classList).not.toContain('catalog-showcase');
        expect(column().style.getPropertyValue('--catalog-lead-height')).toBe(
            ''
        );
        overlay.setShowcaseUnderBar(showcase, false);
    });

    // 3R-FILMS-CATEGORIES-SUR-VITRINE-AU-DEMARRAGE-F4: on an app start that
    // reopens Films, the column stood at the top, over the showcase fading
    // in, until the next detection. The shell lends the column: the page's
    // measure moves it at once, in the frame it is taken. On the column alone
    // (5-DIRECT-F5): inherited from the shell's root, the measure restyled
    // every element of the app a second time in the frame that opens Direct.
    it("moves Films' column in the frame of the page's measure, before any detection", async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const shell = (): HTMLElement =>
            fixture.nativeElement.querySelector('.workspace-shell');
        const column = (): HTMLElement =>
            fixture.nativeElement.querySelector(
                'app-workspace-shell-context-sidebar'
            );
        const lead = (element: HTMLElement): string =>
            element.style.getPropertyValue('--catalog-lead-height');
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        // Never resized: the pages' own fallback, there before any page.
        expect(shell().style.getPropertyValue('--catalog-column-width')).toBe(
            '260px'
        );

        layout.active.set(true);
        facade.showContextPanel.set(true);
        fixture.detectChanges();
        expect(shell().classList).toContain('catalog-showcase');
        expect(lead(column())).toBe('0px');

        // No detection between the measure and the read.
        layout.measureLead(500);
        expect(lead(column())).toBe('500px');
        layout.measureLead(386);
        expect(lead(column())).toBe('386px');
        expect(lead(shell())).toBe('');

        // The detection that follows agrees; leaving the layout removes it.
        fixture.detectChanges();
        expect(lead(column())).toBe('386px');
        expect(lead(shell())).toBe('');
        layout.active.set(false);
        fixture.detectChanges();
        expect(lead(column())).toBe('');

        // The shell gone, its column is handed back.
        const element = column();
        fixture.destroy();
        layout.measureLead(320);
        expect(lead(element)).toBe('');
        expect(layout.leadHeight()).toBe(320);
    });

    // 5-DIRECT-F5: the catalogue pages read the column's width from the
    // shell's root, where each change restyles the whole app. Taken away with
    // the page, it was put back a frame after the next one had been drawn.
    it("keeps the column's measured width from one catalogue page to the next, and under an outage, whose banner it goes under", async () => {
        const original = globalThis.ResizeObserver;
        const measures = new Map<Element, (entries: object[]) => void>();
        globalThis.ResizeObserver = class {
            constructor(
                private readonly measured: (entries: object[]) => void
            ) {}
            observe(target: Element) {
                measures.set(target, this.measured);
            }
            unobserve() {
                return undefined;
            }
            disconnect() {
                measures.clear();
            }
        } as unknown as typeof ResizeObserver;
        localStorage.setItem('catalog-categories-width', '900');
        try {
            const facade = new MockWorkspaceShellFacade();
            const fixture = await renderShell(facade);
            const layout = TestBed.inject(CatalogShowcaseLayoutService);
            const column: HTMLElement = fixture.nativeElement.querySelector(
                'app-workspace-shell-context-sidebar'
            );
            const width = (): string =>
                fixture.nativeElement
                    .querySelector('.workspace-shell')
                    .style.getPropertyValue('--catalog-column-width');
            Object.defineProperty(column, 'offsetWidth', { value: 312 });

            // The kept width, within the column's limits, before any page:
            // its first measure restyled the whole app for the same value
            // (5-CATALOGUE-1ER-CLIC-APP-RESTYLEE-F7).
            expect(width()).toBe('640px');

            layout.active.set(true);
            fixture.detectChanges();
            measures.get(column)?.([]);
            fixture.detectChanges();
            expect(width()).toBe('312px');

            // The home page, then a catalogue page again: never taken away.
            layout.active.set(false);
            fixture.detectChanges();
            expect(width()).toBe('312px');
            layout.active.set(true);
            fixture.detectChanges();
            expect(width()).toBe('312px');

            // No network: the page stays ours, its column under the banner
            // in the frame that measures it, before any detection.
            const under = (): string =>
                column.style.getPropertyValue('--catalog-notice-height');
            const banner: HTMLElement = fixture.nativeElement.querySelector(
                'app-workspace-shell-offline-banner'
            );
            networkOnline.set(false);
            fixture.detectChanges();
            expect(width()).toBe('312px');
            measures.get(banner)?.([{ borderBoxSize: [{ blockSize: 40.6 }] }]);
            expect(under()).toBe('40.6px');
            fixture.detectChanges();
            expect(under()).toBe('40.6px');
            networkOnline.set(true);
            fixture.detectChanges();
            expect(under()).toBe('');
        } finally {
            localStorage.removeItem('catalog-categories-width');
            networkOnline.set(true);
            globalThis.ResizeObserver = original;
        }
    });

    // workspace-route-swap.e2e.ts (red since 17 Nov 2026, 2a9c1e6ea): the
    // router puts the home page in at once, but the shell's own layout
    // followed the next change detection, after a frame — the home page drew
    // at Films' top (`catalog-showcase`), then dropped under the bar's band.
    // The route state sets its signals on NavigationEnd; before that task
    // ends, the shell's classes must already be the new page's.
    it("lays out the new page in the navigation's own task, before any frame", async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const shell = (): HTMLElement =>
            fixture.nativeElement.querySelector('.workspace-shell');
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const router = TestBed.inject(Router);

        // Films, its showcase under the bar.
        layout.active.set(true);
        facade.showContextPanel.set(true);
        fixture.detectChanges();
        expect(shell().classList).toContain('catalog-showcase');

        // To the home page: Films is gone and the route state moves on as
        // the navigation ends; the classes are read before the task ends.
        let classes: string[] = [];
        router.events
            .pipe(filter((event) => event instanceof NavigationEnd))
            .subscribe(() => {
                layout.active.set(false);
                facade.showContextPanel.set(false);
                facade.isDashboardRoute.set(true);
                queueMicrotask(() => {
                    classes = [...shell().classList];
                });
            });
        await router.navigateByUrl('/');

        expect(classes).toContain('content-under-bar');
        expect(classes).not.toContain('catalog-showcase');
    });

    it('renders the xtream import overlay child only when the facade flag is true', async () => {
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);

        expect(
            fixture.nativeElement.querySelector(
                'app-workspace-shell-import-overlay'
            )
        ).toBeNull();

        facade.showXtreamImportOverlay.set(true);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                'app-workspace-shell-import-overlay'
            )
        ).not.toBeNull();
    });

    // Hugo, 29 Nov 2026 at 20:42 (C215 a): the global search left for good;
    // Ctrl/Cmd+F puts the cursor in the bar's search box, on the page open.
    it('focuses the bar search on Ctrl/Cmd+F, and leads nowhere', async () => {
        jest.useFakeTimers();
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const header = child(fixture, MockWorkspaceShellHeaderComponent);
        const event = new KeyboardEvent('keydown', {
            key: 'f',
            metaKey: true,
            bubbles: true,
            cancelable: true,
        });

        document.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(header.focusSearchInput).toHaveBeenCalledWith({ select: true });
        jest.runOnlyPendingTimers();

        // On settings the page owns the search (defect #20): the shell
        // leaves find to the page's field — no header field, and the key
        // untouched for the page to take.
        header.focusSearchInput.mockClear();
        facade.isSettingsRoute.set(true);
        const settingsEvent = new KeyboardEvent('keydown', {
            key: 'f',
            metaKey: true,
            bubbles: true,
            cancelable: true,
        });

        document.dispatchEvent(settingsEvent);
        jest.runOnlyPendingTimers();

        expect(settingsEvent.defaultPrevented).toBe(false);
        expect(header.focusSearchInput).not.toHaveBeenCalled();
        jest.useRealTimers();
    });

    // Under the loading screen Ctrl/Cmd+F opened the search, the screen went
    // away and the loading paused (29 Nov 2026, seen in the app): it leaves
    // the covered bar's field alone too.
    it('leaves Ctrl/Cmd+F alone while the loading screen holds the page', async () => {
        jest.useFakeTimers();
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const header = child(fixture, MockWorkspaceShellHeaderComponent);
        const press = () => {
            const event = new KeyboardEvent('keydown', {
                key: 'f',
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
            });
            document.dispatchEvent(event);
            jest.runOnlyPendingTimers();
            return event;
        };
        const release = TestBed.inject(WorkspaceModalCoverService).hold();

        expect(press().defaultPrevented).toBe(false);
        expect(header.focusSearchInput).not.toHaveBeenCalled();

        release();
        expect(press().defaultPrevented).toBe(true);
        expect(header.focusSearchInput).toHaveBeenCalledWith({ select: true });
        jest.useRealTimers();
    });

    it('opens and closes the context drawer via the toggle, backdrop and Escape', async () => {
        jest.useFakeTimers();
        const facade = new MockWorkspaceShellFacade();
        const fixture = await renderShell(facade);
        const sidebar = () =>
            fixture.nativeElement.querySelector(
                'app-workspace-shell-context-sidebar'
            ) as HTMLElement;
        const backdrop = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="context-drawer-backdrop"]'
            ) as HTMLElement | null;

        // Closed by default: no backdrop, no drawer-open class.
        expect(backdrop()).toBeNull();
        expect(sidebar().classList.contains('drawer-open')).toBe(false);

        const header = child(fixture, MockWorkspaceShellHeaderComponent);
        expect(header.showContextDrawerToggle()).toBe(true);

        header.contextDrawerToggleRequested.emit();
        fixture.detectChanges();
        expect(sidebar().classList.contains('drawer-open')).toBe(true);
        expect(header.isContextDrawerOpen()).toBe(true);
        // Assistive technology must hear a named modal surface open —
        // dialog semantics exist only while the drawer is open.
        expect(sidebar().getAttribute('role')).toBe('dialog');
        expect(sidebar().getAttribute('aria-modal')).toBe('true');
        expect(sidebar().getAttribute('aria-label')).toBe(
            'WORKSPACE.SHELL.CONTEXT_DRAWER_CATEGORIES_TOOLTIP'
        );
        // The open drawer is modal: everything behind the backdrop leaves
        // the focus order and the accessibility tree via `inert` — the
        // header with the bar that holds it.
        expect(
            fixture.nativeElement
                .querySelector('.workspace-content')
                .hasAttribute('inert')
        ).toBe(true);
        expect(
            fixture.nativeElement
                .querySelector('app-workspace-shell-rail')
                .hasAttribute('inert')
        ).toBe(true);
        expect(
            fixture.nativeElement
                .querySelector('app-workspace-shell-header')
                .closest('[inert]')
        ).not.toBeNull();

        backdrop()?.click();
        fixture.detectChanges();
        expect(backdrop()).toBeNull();
        expect(sidebar().classList.contains('drawer-open')).toBe(false);
        // Closed again: back to a plain landmark, no dialog semantics.
        expect(sidebar().getAttribute('role')).toBeNull();
        expect(sidebar().getAttribute('aria-modal')).toBeNull();
        expect(
            fixture.nativeElement
                .querySelector('.workspace-content')
                .hasAttribute('inert')
        ).toBe(false);
        // Closing must hand focus back to the toggle: the closed drawer is
        // visibility: hidden, so focus left inside it would drop to <body>.
        // The restore is deferred past the render that un-inerts the header.
        jest.runOnlyPendingTimers();
        expect(header.focusContextDrawerToggle).toHaveBeenCalled();

        header.contextDrawerToggleRequested.emit();
        fixture.detectChanges();
        expect(sidebar().classList.contains('drawer-open')).toBe(true);

        const escapeWhileOpen = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(escapeWhileOpen);
        fixture.detectChanges();
        expect(sidebar().classList.contains('drawer-open')).toBe(false);
        // Consumed, so downstream Escape handlers (inline player close,
        // controls shortcuts) skip it — one keypress must not close both
        // the drawer and the obscured playback surface.
        expect(escapeWhileOpen.defaultPrevented).toBe(true);

        // With the drawer closed the shell must leave Escape alone.
        const escapeWhileClosed = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(escapeWhileClosed);
        expect(escapeWhileClosed.defaultPrevented).toBe(false);

        // Ctrl/Cmd+F must not reach the bar's search while the drawer is
        // modal — it would act on the obscured, inert background.
        header.contextDrawerToggleRequested.emit();
        fixture.detectChanges();
        header.focusSearchInput.mockClear();
        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'f',
                metaKey: true,
                bubbles: true,
                cancelable: true,
            })
        );
        jest.runOnlyPendingTimers();
        expect(header.focusSearchInput).not.toHaveBeenCalled();

        jest.runOnlyPendingTimers();
        jest.useRealTimers();
    });
});

// The old Aurora's `.content` under its fixed `.topbar` (barre.md § 1.5).
describe('WorkspaceShellComponent — the home page under the bar', () => {
    const scss = readFileSync(
        resolve(__dirname, 'workspace-shell.component.scss'),
        'utf8'
    );
    const under =
        /\.workspace-shell\.content-under-bar \{([\s\S]*?)\n\}/.exec(
            scss
        )?.[1] ?? '';

    it('starts the body at the top and keeps the bar band clear', () => {
        expect(under).toMatch(/\.workspace-body \{\s*grid-row: 1 \/ 3;/);
        expect(under).toMatch(
            /--workspace-under-bar: var\(--workspace-bar-band\);\s*padding-top: var\(--workspace-bar-band\);\s*scroll-padding-top: var\(--workspace-bar-band\);/
        );
        expect(under).toMatch(
            /\.workspace-content-frame \{\s*--workspace-content-radius: 0px;/
        );
    });

    // The old Films page (films.md § 2.1): its categories start below the
    // showcase and the title, then rise with the page up to the bar.
    it('lays the categories over Films, rising with its grid’s scroll', () => {
        const films =
            /@media \(min-width: 641px\) \{\s*\.workspace-shell\.catalog-showcase \{([\s\S]*?)\n\}/.exec(
                scss
            )?.[1] ?? '';

        expect(films).toMatch(
            /\.workspace-body \{\s*grid-row: 1 \/ 3;[\s\S]*?overflow: clip;\s*timeline-scope: --catalog-scroll;/
        );
        // Its start is its own: never inherited, by the shell's elements nor
        // by its own categories (5-DIRECT-F5), and never typed, which would
        // make it run a transition.
        for (const measure of ['lead-height', 'lift', 'notice-height']) {
            expect(scss).toMatch(
                new RegExp(
                    `@property --catalog-${measure} \\{\\s*syntax: '\\*';\\s*inherits: false;\\s*\\}`
                )
            );
        }
        expect(films).toMatch(
            /app-workspace-shell-context-sidebar \{\s*--catalog-lift: max\(\s*0px,\s*calc\(\s*var\(--catalog-lead-height, 0px\) - var\(--workspace-bar-band\)\s*\)\s*\);/
        );
        // At its start (below the lead) until the grid scrolls it up; where
        // the grid cannot scroll, it stays there.
        expect(films).toMatch(
            /app-workspace-shell-context-sidebar \{[\s\S]*?margin: calc\(\s*var\(--workspace-bar-band\) \+\s*var\(--catalog-notice-height, 0px\)\s*\)\s*0 0 var\(--catalog-gutter\);\s*translate: 0 var\(--catalog-lift\);\s*animation: catalog-column-rise linear both;\s*animation-timeline: --catalog-scroll;\s*animation-range: 0px var\(--catalog-lift\);/
        );
        expect(scss).toMatch(
            /@keyframes catalog-column-rise \{\s*from \{\s*translate: 0 var\(--catalog-lift\);\s*\}\s*to \{\s*translate: 0 0;/
        );
        // Under a notice, the whole page from below the bar, Back's band
        // kept: no bar band left for the page nor for the column.
        expect(scss).toMatch(
            /\.workspace-shell\.catalog-showcase\.catalog-showcase--noticed\s+\.workspace-body \{\s*--workspace-bar-band: 0px;\s*grid-row: 2;\s*&\.has-back \{\s*padding-top: var\(--workspace-back-band\);/
        );
    });

    // C263 a: a sheet from the window's top on wide windows, the bar and its
    // Back pill kept clear by the sheet itself (`--workspace-sheet-top`).
    it('runs a sheet from the window’s top, the bar and the Back pill left to it', () => {
        // A wide window or a phone held upright (`SHEET_UNDER_BAR_MEDIA`,
        // 3R-TEL-ENTETE-2-F5), never a narrow window with a mouse.
        const sheet =
            /@media \(min-width: 641px\),\s*\(hover: none\) and \(pointer: coarse\) and \(max-width: 699px\) \{\s*\.workspace-shell\.sheet-under-bar \{([\s\S]*?)\n\}/.exec(
                scss
            )?.[1] ?? '';

        expect(sheet).toMatch(
            /\.workspace-body \{\s*grid-row: 1 \/ 3;\s*&\.has-back \{\s*padding-top: 0;/
        );
        expect(sheet).toMatch(
            /\.workspace-content-frame \{\s*--workspace-content-radius: 0px;/
        );
        expect(sheet).toMatch(
            /\.workspace-content \{\s*--workspace-sheet-top: var\(--workspace-bar-band\);/
        );
        expect(sheet).toMatch(
            /\.workspace-body\.has-back \.workspace-content \{\s*--workspace-sheet-top: calc\(\s*var\(--workspace-bar-band\) \+ var\(--workspace-back-band\)\s*\);/
        );
        // One measure for the pill's band, where it pushes the page down too.
        expect(scss).toMatch(/--workspace-back-band: 38px;/);
        expect(scss).toMatch(
            /&\.has-back \{\s*padding-top: var\(--workspace-back-band\);/
        );
    });

    // 3R-TEL-ENTETE-2-F5: on a phone held upright, the sheet keeps the
    // phone's one-line bar clear — its own height, Back inside it.
    it('keeps the phone’s bar clear on a sheet, the bar’s own height, no Back band', () => {
        const phone =
            /@media \(hover: none\) and \(pointer: coarse\) and \(max-width: 699px\) \{\s*\.workspace-shell\.sheet-under-bar \.workspace-content,\s*\.workspace-shell\.sheet-under-bar\s+\.workspace-body\.has-back\s+\.workspace-content \{\s*--workspace-sheet-top: (calc\([^;]+\));\s*\}/.exec(
                scss
            );
        // Its line, and the phone's time above it (the mobile app, 6.7).
        expect(phone?.[1]).toBe('calc(56px + env(safe-area-inset-top, 0px))');
        // After the wide windows' block, which it overrides on a phone.
        expect(scss.indexOf(phone?.[0] ?? '-')).toBeGreaterThan(
            scss.indexOf('.workspace-shell.sheet-under-bar {')
        );
        // The bar's own height on that phone (its rail's phone block).
        const rail = readFileSync(
            resolve(
                __dirname,
                'components/workspace-shell-rail/workspace-shell-rail.component.scss'
            ),
            'utf8'
        );
        const railPhone =
            /@media \(hover: none\) and \(pointer: coarse\) and \(max-width: 699px\) \{\s*\.app-rail \{[^}]*?height: (calc\([^;]+\));/.exec(
                rail
            );
        expect(railPhone?.[1]).toBe(phone?.[1]);
    });

    // The mobile app, 6.7: on a phone held upright, Films and Series run
    // under the bar as the home page, their band the time's room taller.
    // Not Direct, nor under a notice: they stand below the bar, whose own row
    // holds the time.
    it('runs Films and Series under the phone’s bar, as the home page', () => {
        const films =
            '\\.workspace-shell\\.catalog-showcase:not\\(\\s*\\.catalog-showcase--fixed,\\s*\\.catalog-showcase--noticed\\s*\\)';
        expect(scss).toMatch(
            new RegExp(
                `@media \\(hover: none\\) and \\(pointer: coarse\\) and \\(max-width: 699px\\) \\{[^@]*?\\.workspace-shell\\.content-under-bar,\\s*${films} \\{\\s*--workspace-bar-band: calc\\(90px \\+ env\\(safe-area-inset-top, 0px\\)\\);\\s*\\}[^{}]*?${films}\\s+\\.workspace-body \\{\\s*grid-row: 1 / 3;`
            )
        );
    });

    // The old Direct (T12 D3, direct.md « Fixe / défile »): the page never
    // scrolls, so the column stays under the header, as tall as what remains.
    it('keeps the categories under Direct’s header, never rising', () => {
        expect(scss).toMatch(
            /\.workspace-shell\.catalog-showcase\.catalog-showcase--fixed\s+app-workspace-shell-context-sidebar \{\s*height: calc\(\s*100% - var\(--workspace-bar-band\) -\s*var\(\s*--catalog-notice-height,\s*0px\s*\)\s*-\s*var\(--catalog-lift\)\s*\);\s*animation: none;/
        );
    });
});
