import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { fingerPhone, touchPhone } from '../touch-phone';
import { SETTINGS_SEARCH_ENTRIES } from './settings-search-entries';
import { rankSearchMatch, tokenizeSearchQuery } from './settings-search-rank';
import {
    meetsSettingsRequirements,
    SETTINGS_SECTION_DEFINITIONS,
    settingsSectionLabelKey,
} from './settings-search-sections';
import {
    SettingsRevealRequest,
    SettingsSearchCapabilities,
    SettingsSearchEntry,
    SettingsSearchResult,
    SettingsSectionDefinition,
} from './settings-search.types';

/**
 * Searchable index of the settings page, read by the settings page search.
 * Also owns "reveal": navigating to a row's section page and asking
 * the page to scroll to and highlight it.
 */
@Injectable({ providedIn: 'root' })
export class SettingsSearchService {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly vodSourceDiscovery = inject(VodSourceDiscoveryService);
    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    /** A phone held upright, followed when it turns (`TOUCH_PHONE_MEDIA`). */
    private readonly phone = touchPhone();
    /** That phone without a stylus nor a mouse (`FINGER_PHONE_MEDIA`). */
    private readonly fingerPhone = fingerPhone();

    private readonly revealRequest = signal<SettingsRevealRequest | null>(null);
    private revealNonce = 0;
    private readonly revealListeners = new Set<() => void>();

    /** Row the settings page should scroll to and highlight next. */
    readonly pendingReveal = this.revealRequest.asReadonly();

    capabilities(): SettingsSearchCapabilities {
        const runtime = this.runtime;
        const epgSources =
            runtime.supportsEpgImport && runtime.supportsEpgDataManagement;
        return {
            desktop: runtime.isElectron,
            'browser-page': !runtime.isElectron,
            epg: epgSources,
            // Same rule as SettingsFormFacade.supportsEpgDisplay.
            'epg-display':
                epgSources ||
                runtime.supportsEpg ||
                runtime.supportsProviderEpg,
            'startup-window-mode': runtime.supportsStartupWindowMode,
            'portal-connectivity-guard':
                runtime.supportsPortalConnectivityGuard,
            'wait-during-games': runtime.supportsWaitDuringGames,
            'vod-multi-source': this.vodSourceDiscovery.isAvailable,
            'pc-layout': !this.phone(),
            'backup-page': !this.phone() || phoneApp() !== null,
            'hover-pointer': !this.fingerPhone(),
            'phone-app': phoneApp() !== null,
            'pc-link': phoneApp() === null,
        };
    }

    /**
     * Runs `listener` synchronously before every reveal navigation, so the
     * shell can drop a search keystroke still waiting for its debounce: if
     * it applied later, its `q` navigation would supersede the reveal.
     */
    onReveal(listener: () => void): () => void {
        this.revealListeners.add(listener);
        return () => this.revealListeners.delete(listener);
    }

    visibleSections(): SettingsSectionDefinition[] {
        const capabilities = this.capabilities();
        return SETTINGS_SECTION_DEFINITIONS.filter((section) =>
            meetsSettingsRequirements(section.requires, capabilities)
        );
    }

    /** Entries whose section and row render on this runtime. */
    visibleEntries(): SettingsSearchEntry[] {
        const capabilities = this.capabilities();
        const sectionIds = new Set(
            this.visibleSections().map((section) => section.id)
        );
        return SETTINGS_SEARCH_ENTRIES.filter(
            (entry) =>
                sectionIds.has(entry.section) &&
                meetsSettingsRequirements(entry.requires, capabilities)
        );
    }

    /**
     * A row's name where it is shown: the phone's when it has one. The page
     * search reads it (C395 c).
     */
    entryLabelKey(entry: SettingsSearchEntry): string {
        return this.phone()
            ? (entry.phoneLabelKey ?? entry.labelKey)
            : entry.labelKey;
    }

    /** A row's description where it is shown, as `entryLabelKey`. */
    private entryDescriptionKey(
        entry: SettingsSearchEntry
    ): string | undefined {
        return this.phone()
            ? (entry.phoneDescriptionKey ?? entry.descriptionKey)
            : entry.descriptionKey;
    }

    /** A section's name where it is shown (« Connexion au PC » on a phone). */
    sectionLabelKey(
        section: Pick<
            SettingsSectionDefinition,
            'navLabelKey' | 'phoneNavLabelKey'
        >
    ): string {
        return settingsSectionLabelKey(section, !this.phone());
    }

    /**
     * Ranked matches for `query` in the current UI language; best first,
     * ties in settings page order. Empty for a blank query.
     */
    search(query: string, limit = Infinity): SettingsSearchResult[] {
        const tokens = tokenizeSearchQuery(query);
        if (tokens.length === 0) {
            return [];
        }

        const sections = new Map(
            SETTINGS_SECTION_DEFINITIONS.map((section) => [section.id, section])
        );
        const results: SettingsSearchResult[] = [];

        for (const entry of this.visibleEntries()) {
            const section = sections.get(entry.section);
            if (!section) {
                continue;
            }

            // The texts the page shows here: the phone's where they differ.
            const label = this.translate.instant(this.entryLabelKey(entry));
            const descriptionKey = this.entryDescriptionKey(entry);
            const description = descriptionKey
                ? this.translate.instant(descriptionKey)
                : '';
            const sectionLabel = this.translate.instant(
                this.sectionLabelKey(section)
            );
            const score = rankSearchMatch(tokens, {
                label,
                keywords: entry.keywords,
                context: [description, sectionLabel],
            });

            if (score > 0) {
                results.push({
                    entry,
                    section,
                    label,
                    description,
                    sectionLabel,
                    score,
                });
            }
        }

        // Array#sort is stable, so equal scores keep settings page order.
        return results.sort((a, b) => b.score - a.score).slice(0, limit);
    }

    /** Opens the row's section page and asks it to highlight the row. */
    reveal(entry: SettingsSearchEntry): void {
        this.revealListeners.forEach((listener) => listener());
        this.revealNonce += 1;
        this.revealRequest.set({
            id: entry.id,
            section: entry.section,
            fallbackId: entry.fallbackId,
            nonce: this.revealNonce,
        });
        void this.router.navigate(['/workspace/settings', entry.section]);
    }

    /** Called by the settings page once it has handled `request`. */
    completeReveal(request: SettingsRevealRequest): void {
        if (this.revealRequest()?.nonce === request.nonce) {
            this.revealRequest.set(null);
        }
    }
}
