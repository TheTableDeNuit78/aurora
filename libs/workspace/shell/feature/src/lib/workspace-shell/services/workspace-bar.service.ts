import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    PortalRailLink,
    PortalRailSection,
    WorkspaceBackTarget,
    WorkspaceHeaderAction,
    WorkspaceHeaderContextService,
    WorkspacePhoneBarAction,
} from '@iptvnator/portal/shared/util';
import { SourcesViewStateService } from '@iptvnator/playlist/shared/util';
import {
    injectTranslationTick,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    keepStartupBar,
    onceDrawn,
    WorkspaceScrollMemoryService,
} from '@iptvnator/workspace/shell/util';
import {
    buildWorkspaceBarTabs,
    buildWorkspaceMoreTabs,
    resolveActiveBarTab,
    WorkspaceBarTab,
    WorkspaceBarTabKey,
    WorkspaceBarTabsInput,
} from './helpers/workspace-bar-tabs';
import { touchPhone } from './helpers/touch-phone';
import { GUIDE_ACTION_IDS } from './helpers/workspace-shell-constants';
import { BOTTOM_TAB_KEYS } from '../components/workspace-shell-bottom-bar/workspace-shell-bottom-bar.component';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

/** The screens Comptes leads back to Réglages from (`comptes.html`). */
const SETTINGS_CHILD_TABS: ReadonlySet<WorkspaceBarTabKey> = new Set([
    'accounts',
    'm3u',
]);

/**
 * The Settings summary, not one of its sections (`?q=` kept): the app's
 * routes send `/workspace/settings` to `/workspace/settings/overview`.
 */
function isSettingsOverview(url: string): boolean {
    const path = url.split(/[?#]/)[0].replace(/\/+$/, '');
    return (
        path === '/workspace/settings' ||
        path === '/workspace/settings/overview'
    );
}

/** A tab lit before its page is there. */
interface TabLight {
    readonly key: WorkspaceBarTabKey;
    /** Its frame is on the screen. */
    drawn: boolean;
    /** Opens its page; null until the click. */
    open: (() => void) | null;
    readonly callOff: () => void;
}

/** Account sections a bar tab already opens; the others go under "More". */
const SECTIONS_IN_BAR: ReadonlySet<PortalRailSection> = new Set([
    'vod',
    'series',
    'live',
    'itv',
    'all',
    'downloads',
]);

/**
 * The single top bar of the old Aurora (Hugo, 17 Nov 2026 at 13:46: "the
 * visual alone, at 100 %"): its twelve screens, the one open, and the
 * account pages it has no tab for, which its "More" panel lists.
 */
@Injectable()
export class WorkspaceBarService {
    private readonly router = inject(Router);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly header = inject(WorkspaceShellHeaderService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly sourcesView = inject(SourcesViewStateService);
    private readonly translate = inject(TranslateService);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    private readonly scrollMemory = inject(WorkspaceScrollMemoryService);
    private readonly languageTick = injectTranslationTick();

    /**
     * Every screen the bar leads to, for the rail to place: the bar's own,
     * then the ones « ⋯ » always lists (`moreOnly`, « Playlists M3U »).
     */
    readonly tabs = computed<WorkspaceBarTab[]>(() => {
        this.languageTick();
        const input: WorkspaceBarTabsInput = {
            showDashboard: this.routeState.showDashboard(),
            context: this.routeState.railContext(),
            supportsDownloads: this.runtime.supportsDownloads,
            noAccount: this.routeState.noAccount(),
            order: this.routeState.barOrder(),
            translate: (key, params) => this.translate.instant(key, params),
        };
        return [
            ...buildWorkspaceBarTabs(input),
            ...buildWorkspaceMoreTabs(input),
        ];
    });

    constructor() {
        inject(DestroyRef).onDestroy(() => this.light?.callOff());
        // The next start draws this bar before the settings are read (C588 B,
        // `app-startup-status`); it leaves out what only « ⋯ » lists.
        effect(() =>
            keepStartupBar(
                this.tabs().map((tab) => tab.key),
                this.routeState.restoresLastView()
            )
        );
    }

    private readonly guide = computed<WorkspaceHeaderAction | null>(() => {
        const action = this.header.headerShortcut();
        return action && GUIDE_ACTION_IDS.has(action.id) ? action : null;
    });

    readonly activeTab = computed<WorkspaceBarTabKey | null>(() => {
        const route = this.routeState.currentRoute();
        return resolveActiveBarTab({
            kind: route.kind,
            section: route.section,
            sourcesType: this.sourcesView.type(),
        });
    });

    /**
     * The tab just clicked, until its page is there: the bars light it at
     * once. Its page takes up to 100 ms to build, in one go, and the tab lit
     * with it, in the same frame: the click seemed unheard all that time
     * (5-ONGLET-S-ALLUME-AU-CLIC-F1). For the eye alone: `aria-current` and
     * the bar's own rules follow `activeTab`, the page really open.
     */
    readonly openingTab = signal<WorkspaceBarTabKey | null>(null);
    private light: TabLight | null = null;

    /**
     * The "Back" pill under the bar: a page's own Back always; the generic
     * history one only off the bar's screens, as the old Aurora showed it
     * "only off the first-level pages" (barre.md § 2.1). A bar screen's own
     * step (S2-3a, a channel playing in Direct) hides there too: the mouse
     * and Alt+← run it.
     */
    readonly pageBack = computed<WorkspaceBackTarget | null>(() => {
        const back = this.backNavigation.target();
        // The phone's titled screens always draw Back (below).
        if (this.phoneTitle() !== null) {
            return back ?? this.phoneParentBack;
        }
        if (
            !back ||
            ((back.fromHistory || back.gesturesOnly) &&
                this.activeTab() !== null)
        ) {
            return null;
        }
        return back;
    });

    private readonly phone = touchPhone();

    /**
     * An account's search page on a phone held upright (3R-TEL-LOUPE-DROITE,
     * `recherche.html`): the bar's magnifier opens it, and there the bar holds
     * Back and the field, open, alone — the page takes its query from that
     * field (it has none of its own) and names itself under it (« Rechercher »).
     */
    readonly phoneSearchScreen = computed(() => {
        const route = this.routeState.currentRoute();
        return (
            this.phone() &&
            route.kind === 'portal' &&
            route.section === 'search'
        );
    });

    /**
     * T-ENTETE, 2nd step (Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres
     * ecrans de telephone » ; 21:10, #2184): on a phone held upright, a
     * screen off the bottom bar heads the bar with Back and its name — « ‹
     * Favoris », « ‹ Historique », « ‹ Réglages », « ‹ Comptes » — as the
     * phone's mock-ups draw it (`favoris.html`, `historique.html`,
     * `reglages.html`, `comptes.html`). Null on the PC, on the bottom bar's
     * screens, on a Settings section, and while a page stacked on the
     * screen has its own Back (a sheet has its own head).
     */
    readonly phoneTitle = computed<string | null>(() => {
        if (!this.phone()) {
            return null;
        }
        // The Settings register their own Back (`settings-navigation.facade.ts`):
        // from the summary it leaves the Settings, which is the screen's Back.
        if (this.routeState.currentRoute().kind === 'settings') {
            this.languageTick();
            return isSettingsOverview(this.routeState.currentUrl())
                ? this.translate.instant('WORKSPACE.SHELL.RAIL_SETTINGS')
                : null;
        }
        const back = this.backNavigation.target();
        if (back && !back.fromHistory) {
            return null;
        }
        const key = this.activeTab();
        if (key === null || BOTTOM_TAB_KEYS.includes(key)) {
            return null;
        }
        return this.tabs().find((tab) => tab.key === key)?.label ?? null;
    });

    private readonly headerContext = inject(WorkspaceHeaderContextService);

    /**
     * The titled screen's own button at the bar's right (« Tout vider »,
     * `historique.html:51`), only while the bar names the screen.
     */
    readonly phoneAction = computed<WorkspacePhoneBarAction | null>(() =>
        this.phoneTitle() === null ? null : this.headerContext.phoneAction()
    );

    /**
     * Back on a titled phone screen opened first (a reload, a link): the
     * screen's parent, as the mock-ups lead it — Accueil, or Réglages from
     * Comptes. It replaces the entry, as the pages' own parents do, so the
     * history Back never returns to the screen just left. It keeps the drawer
     * button beside it (Comptes with several accounts): the phone held
     * upright draws both, Back first.
     */
    private readonly phoneParentBack: WorkspaceBackTarget = {
        label: signal(null),
        escapeShortcut: signal(false),
        phoneDrawerToggle: 'yield',
        run: () => {
            const key = this.activeTab();
            void this.router.navigateByUrl(
                key !== null && SETTINGS_CHILD_TABS.has(key)
                    ? '/workspace/settings'
                    : '/workspace/dashboard',
                { replaceUrl: true }
            );
        },
    };

    /**
     * Runs the titled screen's parent Back when it is the one shown, and
     * says so; any other Back is the history's or a page's, which the
     * shell's own Back runs.
     */
    runPhoneParentBack(): boolean {
        if (this.pageBack() !== this.phoneParentBack) {
            return false;
        }
        this.phoneParentBack.run();
        return true;
    }

    /**
     * The account's pages without a tab (an M3U playlist's groups). The
     * global search left « ⋯ » for good (Hugo, 29 Nov 2026 at 19:47 and
     * 20:42, C206 a, C215 a): the search box at the top replaces it.
     */
    readonly moreLinks = computed<PortalRailLink[]>(() =>
        [
            ...this.routeState.primaryContextLinks(),
            ...this.routeState.secondaryContextLinks(),
        ].filter((link) => !link.section || !SECTIONS_IN_BAR.has(link.section))
    );

    /**
     * Opens a tab's screen. On the live page the live tab takes away a guide
     * docked there (by the page's own header button) rather than reloading
     * the page, which would stop the channel playing; the two Sources tabs
     * set the page's type filter. Anywhere else, the tab of the page already
     * on show brings it back to its top (idea 106).
     */
    open(key: WorkspaceBarTabKey): void {
        const tab = this.tabs().find((candidate) => candidate.key === key);
        // A greyed tab (no account yet) leads nowhere.
        if (!tab || tab.disabled === true) {
            return;
        }

        const guide = this.guide();
        if (guide && key === 'live' && this.activeTab() === 'live') {
            if (guide.active?.() && !guide.disabled?.()) {
                guide.run();
            }
            return;
        }

        if (key === 'm3u') {
            this.sourcesView.setType('m3u');
        } else if (key === 'accounts') {
            this.sourcesView.setType('all');
        }

        if (key !== 'live' && this.showsPageOf(tab)) {
            this.scrollMemory.toTop();
        }

        this.lightThenGo(key, () =>
            this.router.navigate([...tab.path], {
                queryParams: tab.queryParams,
            })
        );
    }

    /**
     * The mouse goes down on a tab: lit then, some 80 ms before its click, it
     * is on the screen when the click comes and the page leaves at once
     * (5-ONGLET-ALLUME-DES-L-APPUI-F3). Let go elsewhere, or dragged, the
     * light goes back to the page on show: the button comes up, then the
     * click, in one task; the task after it knows whether one came.
     */
    press(key: WorkspaceBarTabKey): void {
        if (this.activeTab() === key) {
            return;
        }
        const light = this.lightTab(key);
        const ends = new AbortController();
        const letGo = () => {
            ends.abort();
            window.setTimeout(() => {
                if (this.light === light && !light.open) {
                    this.putOut();
                }
            });
        };
        for (const end of ['pointerup', 'pointercancel']) {
            window.addEventListener(end, letGo, { signal: ends.signal });
        }
    }

    /**
     * Lights the tab, lets that be drawn, then opens its page. The tab of the
     * screen already open goes at once: nothing to light; so does one lit as
     * the mouse went down on it, once drawn. The last click wins over one
     * whose page has not started yet; a page that never comes (a refused
     * leave, a failure) gives the light back to the one on show.
     */
    private lightThenGo(
        key: WorkspaceBarTabKey,
        go: () => Promise<boolean>
    ): void {
        if (this.activeTab() === key) {
            this.putOut();
            void go();
            return;
        }
        const pressed = this.light;
        const light =
            pressed?.key === key && !pressed.open
                ? pressed
                : this.lightTab(key);
        light.open = () =>
            void go().finally(() => {
                // Another tab clicked meanwhile has the light.
                if (this.light === light) {
                    this.putOut();
                }
            });
        if (light.drawn) {
            light.open();
        }
    }

    private lightTab(key: WorkspaceBarTabKey): TabLight {
        this.light?.callOff();
        const light: TabLight = {
            key,
            drawn: false,
            open: null,
            callOff: onceDrawn(window, () => {
                light.drawn = true;
                light.open?.();
            }),
        };
        this.light = light;
        this.openingTab.set(key);
        return light;
    }

    private putOut(): void {
        this.light?.callOff();
        this.light = null;
        this.openingTab.set(null);
    }

    /**
     * Whether the page on show is the tab's own. A category or a typed word
     * has its own address: the click leads out of it, as before. A title
     * opened in place of Favoris or Historique keeps theirs, with a Back of
     * its own: the click gives that list back where it was left
     * (`setupListOnSameTab`).
     */
    private showsPageOf(tab: WorkspaceBarTab): boolean {
        const back = this.backNavigation.target();
        if (back && !back.fromHistory) {
            return false;
        }
        const address = this.router.createUrlTree([...tab.path], {
            queryParams: tab.queryParams,
        });
        return (
            this.router.serializeUrl(address) === this.routeState.currentUrl()
        );
    }
}
