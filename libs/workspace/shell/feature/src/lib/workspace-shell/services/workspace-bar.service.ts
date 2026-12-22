import { computed, inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    PortalRailLink,
    PortalRailSection,
    WorkspaceBackTarget,
    WorkspaceHeaderAction,
} from '@iptvnator/portal/shared/util';
import { SourcesViewStateService } from '@iptvnator/playlist/shared/util';
import {
    injectTranslationTick,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    buildWorkspaceBarTabs,
    resolveActiveBarTab,
    WorkspaceBarTab,
    WorkspaceBarTabKey,
} from './helpers/workspace-bar-tabs';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

/** The live guides that dock on a live page (Xtream's, the M3U player's). */
const GUIDE_ACTION_IDS: ReadonlySet<string> = new Set([
    'xtream-epg-guide',
    'm3u-epg-guide',
]);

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
    private readonly languageTick = injectTranslationTick();

    readonly tabs = computed<WorkspaceBarTab[]>(() => {
        this.languageTick();
        return buildWorkspaceBarTabs({
            showDashboard: this.routeState.showDashboard(),
            context: this.routeState.railContext(),
            supportsDownloads: this.runtime.supportsDownloads,
            translate: (key, params) => this.translate.instant(key, params),
        });
    });

    private readonly guide = computed<WorkspaceHeaderAction | null>(() => {
        const action = this.header.headerShortcut();
        return action && GUIDE_ACTION_IDS.has(action.id) ? action : null;
    });

    readonly activeTab = computed<WorkspaceBarTabKey | null>(() => {
        const route = this.routeState.currentRoute();
        const query = this.router.parseUrl(
            this.routeState.currentUrl()
        ).queryParamMap;
        return resolveActiveBarTab({
            kind: route.kind,
            section: route.section,
            downloadsFilter: query.get('filter'),
            sourcesType: this.sourcesView.filter().type,
        });
    });

    /**
     * The "Back" pill under the bar: a page's own Back always; the generic
     * history one only off the bar's screens, as the old Aurora showed it
     * "only off the first-level pages" (barre.md § 2.1). A bar screen's own
     * step (S2-3a, a channel playing in Direct) hides there too: the mouse
     * and Alt+← run it.
     */
    readonly pageBack = computed<WorkspaceBackTarget | null>(() => {
        const back = this.backNavigation.target();
        if (
            !back ||
            ((back.fromHistory || back.gesturesOnly) &&
                this.activeTab() !== null)
        ) {
            return null;
        }
        return back;
    });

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
     * set the page's type filter.
     */
    open(key: WorkspaceBarTabKey): void {
        const tab = this.tabs().find((candidate) => candidate.key === key);
        if (!tab) {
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
        } else if (
            key === 'accounts' &&
            this.sourcesView.filter().type === 'm3u'
        ) {
            this.sourcesView.setType('all');
        }

        void this.router.navigate([...tab.path], {
            queryParams: tab.queryParams,
        });
    }
}
