import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
    registerWorkspaceBack,
    WORKSPACE_HISTORY_NAVIGATION,
    WorkspaceBackNavigationService,
} from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    touchPhone,
    WorkspaceStartupPreferencesService,
} from '@iptvnator/workspace/shell/util';
import { map } from 'rxjs';
import { SettingsFormFacade } from './settings-form.facade';
import { buildSettingsSectionNavItems } from './settings-options';
import { SettingsSearchFacade } from './settings-search.facade';
import {
    SETTINGS_DEFAULT_SECTION,
    SETTINGS_OVERVIEW_SECTION,
    SettingsSection,
} from './settings.models';

/** The summary's address, its search (`?q=`) or not. */
const SUMMARY_URL = /\/workspace\/settings\/overview(?:[?#]|$)/;

/** The page's own search field: the cursor waits in it on the summary. */
const PAGE_SEARCH_FIELD = 'input[data-test-id="settings-page-search"]';

/**
 * Which settings page is on screen and how to move between them: the
 * summary the settings open on (mock-up reglages.html, frame 1), a section
 * page with every section as pills (frame 2), the header's Back and Escape.
 *
 * Routed as `/workspace/settings/:section`, `overview` being the summary.
 * Provided by `SettingsComponent`, so it lives and dies with the page.
 */
@Injectable()
export class SettingsNavigationFacade {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly search = inject(SettingsSearchFacade);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    private readonly history = inject(WORKSPACE_HISTORY_NAVIGATION);
    private readonly startupPreferences = inject(
        WorkspaceStartupPreferencesService
    );

    /**
     * Read once, when the settings open: a phone held upright has no Backup
     * and names « Serveur » « Connexion au PC » (C395 c).
     */
    readonly sectionNavItems: SettingsSection[] = buildSettingsSectionNavItems({
        supportsEpg: inject(SettingsFormFacade).supportsEpgDisplay,
        supportsPcLayout: !touchPhone()(),
    });

    get sectionNav(): SettingsSection[] {
        return this.sectionNavItems.filter((section) => section.visible);
    }

    private readonly sectionParam = toSignal(
        this.route.paramMap.pipe(map((params) => params.get('section'))),
        { initialValue: null }
    );

    /**
     * Page currently rendered. Unknown or capability-gated params fall back
     * to the default section while the redirect effect below rewrites the
     * URL to match.
     */
    readonly activeSection = computed(() => {
        const section = this.sectionParam();
        return section && this.isNavigableSection(section)
            ? section
            : SETTINGS_DEFAULT_SECTION;
    });

    /** The summary the settings open on, instead of a section page. */
    readonly isOverview = computed(
        () => this.activeSection() === SETTINGS_OVERVIEW_SECTION
    );

    constructor() {
        // The settings have no side panel any more: the page offers the
        // header's Back itself.
        registerWorkspaceBack({
            escapeShortcut: signal(true),
            run: () => this.goBack(),
        });

        // A stale or hand-typed URL (`/settings/epg` in a runtime without
        // EPG support, `/settings/nonsense`) must not leave the address bar
        // lying about what is on screen.
        effect(() => {
            const section = this.sectionParam();
            if (section && !this.isNavigableSection(section)) {
                void this.router.navigate(
                    ['/workspace/settings', SETTINGS_DEFAULT_SECTION],
                    { replaceUrl: true }
                );
            }
        });
    }

    /**
     * A section opened from the summary is a step of its own: a phone's back
     * shows the summary again, never the page before the settings (Hugo,
     * 29 Dec 2026, #3217). One section takes another's place, and leading
     * back takes that same step: the summary is never there twice.
     */
    openSection(sectionId: string): void {
        const section = ['/workspace/settings', sectionId];
        if (sectionId === SETTINGS_OVERVIEW_SECTION && this.isSummaryUnder()) {
            this.backNavigation.back(() => section);
            return;
        }
        void this.router.navigate(section, {
            // Without the Navigation API, nothing tells what is under a page.
            replaceUrl: !this.history || !this.isOverview(),
        });
    }

    /** The previous history entry is the summary this section came from. */
    private isSummaryUnder(): boolean {
        const under = (this.history?.currentEntry?.index ?? 0) - 1;
        return SUMMARY_URL.test(this.history?.entries()[under]?.url ?? '');
    }

    /**
     * On the summary, or on the way back to it: that step changes the
     * address first, the page a moment later. A second Back in between
     * leaves the settings, as it does on the summary.
     */
    private isAtSummary(): boolean {
        return (
            this.isOverview() ||
            SUMMARY_URL.test(this.history?.currentEntry?.url ?? '')
        );
    }

    /**
     * Back from a section page is the summary; from the summary it leaves
     * the settings — to the previous page, or to the first workspace view
     * (the dashboard, or the sources when it is hidden) when the settings
     * opened the session.
     */
    goBack(): void {
        if (!this.isAtSummary()) {
            this.openSection(SETTINGS_OVERVIEW_SECTION);
            return;
        }
        this.backNavigation.back(() =>
            this.startupPreferences.resolveDashboardPath()
        );
    }

    /**
     * Esc runs Back unless something closer owns it: a modifier chord, an
     * already handled key (the shell closes the phone drawer first), an open
     * overlay (select panel, menu, dialog), text being edited, or browser
     * fullscreen. The page's own search field first empties, then is Back.
     */
    onEscape(keyboard: KeyboardEvent, document: Document): void {
        if (
            keyboard.defaultPrevented ||
            keyboard.repeat ||
            keyboard.altKey ||
            keyboard.ctrlKey ||
            keyboard.metaKey ||
            keyboard.shiftKey ||
            document.fullscreenElement ||
            document.querySelector('.cdk-overlay-backdrop')
        ) {
            return;
        }
        const target = keyboard.target as HTMLElement | null;
        if (target?.matches?.(PAGE_SEARCH_FIELD)) {
            keyboard.preventDefault();
            const field = target as HTMLInputElement;
            if (field.value) {
                field.value = '';
                this.search.setQuery('');
            } else {
                this.goBack();
            }
            return;
        }
        if (
            target?.isContentEditable ||
            target?.closest?.(
                'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
            )
        ) {
            return;
        }
        keyboard.preventDefault();
        this.goBack();
    }

    private isNavigableSection(sectionId: string): boolean {
        return (
            sectionId === SETTINGS_OVERVIEW_SECTION ||
            this.sectionNav.some((section) => section.id === sectionId)
        );
    }
}
