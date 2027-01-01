import { CdkTrapFocus } from '@angular/cdk/a11y';
import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectorRef,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    HostListener,
    inject,
    Injector,
    NgZone,
    signal,
    untracked,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';
// File-level entry: the @iptvnator/ui/playback barrel would put the web players on the first route.
import {
    PlaylistDropOverlayComponent,
    PlaylistDropZoneDirective,
} from '../playlist-drop-overlay';
import { categoryPageAhead } from './category-page-ahead';
import { phoneSearchAhead } from './phone-search-ahead';
import { keptCatalogColumnWidth } from './components/workspace-shell-context-sidebar/catalog-column';
import { WorkspaceShellContextSidebarComponent } from './components/workspace-shell-context-sidebar/workspace-shell-context-sidebar.component';
import { WorkspaceShellHeaderComponent } from './components/workspace-shell-header/workspace-shell-header.component';
import { WorkspaceShellImportOverlayComponent } from './components/workspace-shell-import-overlay/workspace-shell-import-overlay.component';
import { WorkspaceShellBottomBarComponent } from './components/workspace-shell-bottom-bar/workspace-shell-bottom-bar.component';
import { WorkspaceShellRailComponent } from './components/workspace-shell-rail/workspace-shell-rail.component';
import { WorkspaceShellOfflineBannerComponent } from './components/workspace-shell-offline-banner/workspace-shell-offline-banner.component';
import { WorkspacePageRescueComponent } from './components/workspace-page-rescue/workspace-page-rescue.component';
import { LayoutSlideDirective } from './layout-slide.directive';
import { WorkspaceBarService } from './services/workspace-bar.service';
import { touchPhone } from './services/helpers/touch-phone';
import { watchPhonePageScroll } from './services/helpers/phone-page-scroll';
import { markScrollingBoxes } from './services/helpers/scrolling-boxes';
import { WorkspaceShellFacade } from './services/workspace-shell.facade';
import { WorkspaceShellXtreamImportService } from './services/workspace-shell-xtream-import.service';
import { WorkspaceShellHeaderService } from './services/workspace-shell-header.service';
import { ColumnLinesFiles } from '../workspace-context-panel/context-column-lines';
import {
    afterPhoneRests,
    warmBarPages,
    warmPlayerChunk,
    warmPlayerPicture,
    warmPlayerSound,
    warmPosterPaint,
} from './warm-player-chunk';
import { warmSheetSymbols } from './warm-symbol-font';
import { WorkspaceShellRouteStateService } from './services/workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './services/workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './services/workspace-shell-search.service';
import { WorkspaceBackGesturesService } from '../workspace-back-gestures/workspace-back-gestures.service';
import { WorkspaceKeyboardShortcutsService } from '../workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service';
import { WorkspaceLiveCategoriesPopoverService } from '../workspace-live-categories-popover/workspace-live-categories-popover.service';
import {
    WorkspaceBarOverlayService,
    WorkspaceModalCoverService,
    WorkspaceScrollMemoryService,
    WorkspaceShellContextDrawerService,
    STARTUP_INTRO_FINISHED,
} from '@iptvnator/workspace/shell/util';
import {
    CATALOG_LIST_SEARCH,
    CATALOG_SHOWCASE,
    CatalogShowcaseLayoutService,
    LIVE_CATEGORIES_POPOVER,
    SheetUnderBarService,
} from '@iptvnator/portal/shared/util';
import { NetworkStatusService } from '@iptvnator/services';

@Component({
    selector: 'app-workspace-shell',
    imports: [
        CdkTrapFocus,
        LayoutSlideDirective,
        TranslatePipe,
        PlaylistDropOverlayComponent,
        PlaylistDropZoneDirective,
        RouterOutlet,
        WorkspaceShellBottomBarComponent,
        WorkspaceShellContextSidebarComponent,
        WorkspaceShellHeaderComponent,
        WorkspaceShellImportOverlayComponent,
        WorkspaceShellOfflineBannerComponent,
        WorkspaceShellRailComponent,
        WorkspacePageRescueComponent,
    ],
    templateUrl: './workspace-shell.component.html',
    styleUrl: './workspace-shell.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        WorkspaceShellFacade,
        WorkspaceShellRouteStateService,
        WorkspaceShellSearchSyncService,
        WorkspaceShellSearchService,
        WorkspaceShellHeaderService,
        WorkspaceBarService,
        WorkspaceShellXtreamImportService,
        WorkspaceKeyboardShortcutsService,
        // Mouse Back, the Back chord and the Electron window gestures; the
        // shortcuts service creates it for the chord.
        WorkspaceBackGesturesService,
        // The live layouts inside the router outlet open the folded categories
        // rail through this token; see `LiveCategoriesPopover`.
        {
            provide: LIVE_CATEGORIES_POPOVER,
            useClass: WorkspaceLiveCategoriesPopoverService,
        },
        // Films' and Series' own field (C61 1 B): the list search the bar
        // ran there before; the bar now searches the whole account.
        {
            provide: CATALOG_LIST_SEARCH,
            useFactory: () => inject(WorkspaceShellSearchService).listSearch,
        },
    ],
})
export class WorkspaceShellComponent {
    readonly facade = inject(WorkspaceShellFacade);
    readonly bar = inject(WorkspaceBarService);
    /** The phone's magnifier: its page's bar, drawn before that page. */
    readonly searchAhead = phoneSearchAhead({
        ask: () => this.facade.onSearchEnter(''),
        isOpen: this.bar.phoneSearchScreen,
        type: (value) => this.facade.onSearchInput(value),
    });
    /** The bar is the search page's: Back and the open field, alone. */
    readonly searchScreen = computed(
        () => this.searchAhead.ahead() || this.bar.phoneSearchScreen()
    );
    /** Created with the shell: it listens to the keyboard by itself. */
    private readonly keyboardShortcuts = inject(
        WorkspaceKeyboardShortcutsService
    );
    readonly contextDrawer = inject(WorkspaceShellContextDrawerService);
    /** A phone held upright: the bottom bar (M0). */
    readonly phone = touchPhone();
    private readonly modalCover = inject(WorkspaceModalCoverService);
    private readonly barOverlay = inject(WorkspaceBarOverlayService);
    private readonly network = inject(NetworkStatusService);
    /** The network's banner heads the page (4-29): nothing runs under the bar. */
    private readonly outageBannerShown = computed(() => !this.network.online());
    /**
     * The home page runs under the bar, as the old Aurora's did (its showcase
     * up to the window's top, `notes/ecrans-ancien/accueil.md`,
     * `.hero.sousLaBarre`): not beside a context panel, nor under an outage
     * banner, which then heads the page.
     */
    readonly contentUnderBar = computed(
        () =>
            this.facade.isDashboardRoute() &&
            !this.facade.showContextPanel() &&
            !this.outageBannerShown()
    );
    private readonly catalogLayout = inject(CatalogShowcaseLayoutService);
    /**
     * Films as the old Aurora's (`notes/ecrans-ancien/films.md` § 2.1): the
     * page runs under the bar, its showcase and title at full width, and the
     * categories column starts below them, then stays under the bar as the
     * page scrolls (`CatalogShowcaseLayoutService`, set by the page).
     */
    readonly catalogShowcase = computed(
        () => this.catalogLayout.active() && this.facade.showContextPanel()
    );
    /**
     * A notice heads the catalogue (no network, or the account's strip): the
     * whole page starts below the bar, its column below the notice. Nothing
     * passes under the bar meanwhile
     * (DEFAUT-FILMS-SANS-VITRINE-PORTAIL-MUET-F7).
     */
    readonly catalogNoticed = computed(
        () => this.catalogShowcase() && this.catalogLayout.noticeAbove()
    );
    /** The room the notices take above the column. */
    readonly catalogNoticeHeight = computed(
        () => `${this.catalogLayout.noticeHeight()}px`
    );
    /** Direct (T12 D3): the page never scrolls, the column never rises. */
    readonly catalogFixedLead = this.catalogLayout.fixedLead.asReadonly();
    /** Direct's categories on a phone, drawn before they slide in. */
    readonly categoryPageAhead = categoryPageAhead(this.catalogShowcase);
    /**
     * Something passes under the bar on a catalogue page: not on Direct,
     * whose page never scrolls (its grid and column scroll in their own
     * boxes; Hugo, 1 Dec 2026 at 14:13: « Direct il y a encore un bloc
     * noir »), nor on Films and Series while the page's top is still clear
     * of the bar — a search, the showcase loading (C276 a). The bar rests
     * there, as on the pages below it (C263 a).
     */
    readonly catalogUnderBar = computed(
        () =>
            this.catalogShowcase() &&
            !this.catalogNoticed() &&
            !this.catalogFixedLead() &&
            !this.catalogLayout.topClear()
    );
    /** Where the column starts: under the page's showcase and title. */
    readonly catalogLeadHeight = computed(
        () => `${this.catalogLayout.leadHeight()}px`
    );
    /**
     * The column's width, which the page's header and cards keep clear. The
     * kept one from the start: the first catalogue page's measure then finds
     * nothing to change. Written there, it restyled the whole app at that
     * page's first picture, or just after it (566 elements, 25 Dec 2026).
     */
    readonly catalogColumnWidth = signal(`${keptCatalogColumnWidth()}px`);
    private readonly sheetLayout = inject(SheetUnderBarService);
    /**
     * C263 a (Hugo, 1 Dec 2026 at 03:31, the band around « Retour »): a
     * sheet runs under the bar and its Back pill, its image up to the
     * window's top (`SheetUnderBarService`, wide windows only). Not beside a
     * context panel, nor under an outage banner or the account's strip,
     * which head the page and would hide behind the bar, nor where the home
     * page already keeps the bar clear.
     */
    readonly sheetUnderBar = computed(
        () =>
            this.sheetLayout.active() &&
            !this.contentUnderBar() &&
            !this.facade.showContextPanel() &&
            !this.outageBannerShown() &&
            !this.catalogLayout.noticeAbove()
    );
    /** The bar loses its background while the showcase is under it. */
    readonly barOverShowcase = computed(
        () =>
            ((this.contentUnderBar() ||
                (this.catalogShowcase() && !this.catalogNoticed())) &&
                this.barOverlay.showcaseUnderBar()) ||
            (this.sheetUnderBar() && this.sheetLayout.imageUnderBar())
    );
    /**
     * A phone held upright (Hugo, 8 Dec 2026 at 01:33 and 01:38, « 1a »):
     * the bar stays clear while the page sits at its top, the app's ground
     * running on behind it, and takes its veil once the page scrolls
     * (`watchPhonePageScroll`). Elsewhere, as before.
     */
    readonly phoneScrolled = signal(false);
    readonly barOverContent = computed(() =>
        this.phone()
            ? this.phoneScrolled()
            : this.contentUnderBar() ||
              this.catalogUnderBar() ||
              this.sheetUnderBar()
    );
    private readonly outageBanner = viewChild('outageBanner', {
        read: ElementRef<HTMLElement>,
    });
    private readonly contextSidebar = viewChild(
        WorkspaceShellContextSidebarComponent,
        { read: ElementRef }
    );
    private readonly header =
        viewChild<WorkspaceShellHeaderShortcutTarget>('workspaceHeader');
    private readonly workspaceContent =
        viewChild<ElementRef<HTMLElement>>('workspaceContent');

    constructor() {
        // The web players are not on the first route: load them once it has
        // rendered, so the first list or portal opens without waiting for them.
        const router = inject(Router);
        warmPlayerChunk(router, undefined, afterPhoneRests);
        // The sheets' « ★ » the same way: the first sheet's first layout no
        // longer waits for its system font (H26 4-6).
        warmSheetSymbols(router, inject(DOCUMENT));
        warmPlayerSound(router, inject(DOCUMENT));
        warmPlayerPicture(
            router,
            inject(DOCUMENT),
            inject(STARTUP_INTRO_FINISHED, { optional: true })
        );
        warmPosterPaint(
            router,
            inject(DOCUMENT),
            inject(STARTUP_INTRO_FINISHED, { optional: true }),
            inject(NgZone)
        );

        // A route swap lands in one task (workspace-route-swap.e2e.ts): the
        // router puts the new page in at once, but this shell's own layout —
        // under the bar for the home page, Films' showcase and its context
        // panel — followed the next change detection, after a frame: the home
        // page drew at Films' top, then dropped under the bar's band, a layout
        // shift (17 Nov 2026). Rendered as soon as every NavigationEnd
        // listener (the route state first) has set its signals, before the
        // task ends. Only once the shell has been drawn: the first navigation
        // has no layout to shift yet, and rendering the shell then, ahead of
        // the app's first tick, lost Favourites' restored scope on a reload
        // (navigation-context.e2e.ts).
        const changeDetector = inject(ChangeDetectorRef);
        let drawn = false;
        let destroyed = false;
        afterNextRender(() => (drawn = true));
        inject(DestroyRef).onDestroy(() => (destroyed = true));
        router.events
            .pipe(
                filter((event) => event instanceof NavigationEnd),
                takeUntilDestroyed()
            )
            .subscribe(() => {
                // A new page starts at its top: the bar clear again.
                this.phoneScrolled.set(false);
                queueMicrotask(() => {
                    if (drawn && !destroyed) {
                        changeDetector.detectChanges();
                    }
                });
            });
        // Films' showcase the same way (`CATALOG_SHOWCASE`, kept once
        // loaded): Films then shows it from its first render, instead of
        // pushing its title and cards down when it lands (R1, 18 Nov 2026).
        const showcase = inject(CATALOG_SHOWCASE);
        if (showcase) {
            warmPlayerChunk(router, showcase);
        }
        // The lines of its column too: there from the list's first image.
        const columnLines = inject(ColumnLinesFiles);
        const loadColumnLines = () => columnLines.load();
        warmPlayerChunk(router, loadColumnLines);
        warmBarPages(router, inject(Injector));

        // The pages scroll in this shell's scroller, which stays from one page
        // to the next: a Back to a page that asks for it puts it where it was
        // left (Hugo, 18 Nov 2026 at 02:13, the home page after a detail).
        inject(WorkspaceScrollMemoryService).attach(
            () => this.workspaceContent()?.nativeElement ?? null,
            inject(DestroyRef)
        );
        const scrolls = {
            host: inject<ElementRef<HTMLElement>>(ElementRef).nativeElement,
            page: () => this.workspaceContent()?.nativeElement,
            zone: inject(NgZone),
            destroyRef: inject(DestroyRef),
        };
        watchPhonePageScroll({
            ...scrolls,
            phone: this.phone,
            scrolled: this.phoneScrolled,
        });
        markScrollingBoxes(scrolls);

        // Films' and Direct's measure of what runs above the column lands on
        // the column in the frame it is taken (`measureLead`): it no longer
        // waits for the next detection under a showcase already drawn
        // (3R-FILMS-CATEGORIES-SUR-VITRINE-AU-DEMARRAGE-F4).
        effect((onCleanup) => {
            const column = this.contextSidebar()?.nativeElement as
                HTMLElement | undefined;
            if (column) {
                onCleanup(
                    untracked(() => this.catalogLayout.attachColumn(column))
                );
            }
        });

        // The offline banner heads the catalogue as the account's strip does.
        effect((onCleanup) => {
            const shown = this.outageBannerShown();
            const banner = this.outageBanner()?.nativeElement;
            untracked(() => this.catalogLayout.showNotice(this, shown));
            if (shown && banner) {
                onCleanup(
                    untracked(() =>
                        this.catalogLayout.watchNotice(this, banner)
                    )
                );
            }
        });
        inject(DestroyRef).onDestroy(() =>
            this.catalogLayout.showNotice(this, false)
        );

        // Films' toolbar (T7a F4, films.md § 2.2): its "Refresh" refreshes
        // the account, spinning while it runs — its only door since the
        // command palette left (3R-PALETTE-CTRL-K-SUPPRIMER-F1).
        inject(DestroyRef).onDestroy(
            this.catalogLayout.lend('refresh', {
                run: () => this.facade.refreshCurrentPlaylist(),
                enabled: this.facade.canRefreshPlaylist,
                busy: this.facade.isRefreshingPlaylist,
            })
        );

        // The column's width is the user's (its resize handle): measured, and
        // kept once the page is left. Only the catalogue pages read it, but
        // from the shell's root, where each change restyles the whole app:
        // taken away and put back, it did so on every way in (5-DIRECT-F5).
        effect((onCleanup) => {
            const column = this.catalogShowcase()
                ? (this.contextSidebar()?.nativeElement as
                      HTMLElement | undefined)
                : undefined;
            if (!column || typeof ResizeObserver === 'undefined') {
                return;
            }
            const observer = new ResizeObserver(() =>
                this.catalogColumnWidth.set(`${column.offsetWidth}px`)
            );
            observer.observe(column);
            onCleanup(() => observer.disconnect());
        });

        // Focus restoration is the closing half of the drawer's focus
        // contract: CdkTrapFocus captures focus into the drawer on open, but
        // deactivating a trap does not restore focus, and the closed drawer
        // is visibility: hidden — whatever was focused inside it silently
        // drops to <body>. Returning it to the toggle keeps keyboard users
        // where they acted.
        let wasOpen = false;
        effect(() => {
            const open = this.contextDrawer.isOpen();
            if (wasOpen && !open) {
                // Deferred: the header is inert while the drawer is open,
                // and focus() on a still-inert element is silently ignored.
                // The timeout runs after the render that removes `inert`.
                setTimeout(() => {
                    if (this.header()?.focusContextDrawerToggle()) {
                        return;
                    }
                    // The toggle is gone — a drawer selection navigated to
                    // a route without a context panel. Focus lands on the
                    // route content instead of silently dropping to <body>.
                    this.workspaceContent()?.nativeElement.focus();
                });
            }
            wasOpen = open;
        });
    }

    // Typed Event, not KeyboardEvent: Angular types a key-filtered host
    // listener's $event as Event, and only preventDefault is needed here.
    @HostListener('document:keydown.escape', ['$event'])
    onEscapePressed(event: Event): void {
        if (event.defaultPrevented || !this.contextDrawer.isOpen()) {
            return;
        }

        // Consume the event: this listener registers before any routed
        // content's, and downstream Escape consumers (the portal detail
        // shell's inline player, the shared controls shortcuts) check
        // defaultPrevented — without this, one keypress would close both
        // the drawer and the obscured playback surface behind it.
        event.preventDefault();
        this.contextDrawer.close();
    }

    @HostListener('document:keydown', ['$event'])
    onDocumentKeydown(event: KeyboardEvent): void {
        if (
            event.defaultPrevented ||
            !this.facade.isElectron ||
            !isFindShortcut(event) ||
            // The open drawer is modal: the search input Ctrl/Cmd+F focuses
            // is inside the inert header, so the shortcut would act on
            // obscured UI. So is the loading screen (`WorkspaceModalCoverService`).
            this.modalCover.covered() ||
            // Settings owns its search (defect #20, mock-up reglages.html:
            // no field in the bar): find is left to the page's own field.
            this.facade.isSettingsRoute()
        ) {
            return;
        }

        const header = this.header();
        const target = event.target;
        if (isEditableTarget(target) && !header?.containsSearchInput(target)) {
            return;
        }

        // Hugo, 29 Nov 2026 at 20:42 (C215 a): the global search left for
        // good, Ctrl/Cmd+F puts the cursor in the bar's search box, on the
        // page open — it no longer leads anywhere.
        event.preventDefault();
        header?.focusSearchInput({ select: true });
    }
}

function isFindShortcut(event: KeyboardEvent): boolean {
    return (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f';
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }

    if (target.isContentEditable) {
        return true;
    }

    const tagName = target.tagName.toLowerCase();
    return (
        tagName === 'input' || tagName === 'textarea' || tagName === 'select'
    );
}

interface WorkspaceShellHeaderShortcutTarget {
    containsSearchInput(target: EventTarget | null): boolean;
    focusSearchInput(options?: { select?: boolean }): void;
    focusContextDrawerToggle(): boolean;
}
