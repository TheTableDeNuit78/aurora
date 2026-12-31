import { inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { M3uPlaylistsShownService } from '@iptvnator/m3u-state';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { SettingsRevealService } from '../settings-reveal.service';
import { fingerPhone, touchPhone } from '../touch-phone';
import { SETTINGS_SEARCH_ENTRIES } from './settings-search-entries';
import { rankSearchMatch, tokenizeSearchQuery } from './settings-search-rank';
import {
    meetsSettingsRequirements,
    SETTINGS_SECTION_DEFINITIONS,
    settingsSectionLabelKey,
} from './settings-search-sections';
import { frenchSettingWords } from './settings-search-words-fr';
import {
    SettingsRevealRequest,
    SettingsSearchCapabilities,
    SettingsSearchEntry,
    SettingsSearchResult,
    SettingsSectionDefinition,
} from './settings-search.types';

/**
 * Searchable index of the settings page, read by the settings page search.
 * "Reveal" — navigating to a row's section page and asking the page to scroll
 * to and highlight it — is `SettingsRevealService`'s, which the shell reads
 * without this list.
 */
@Injectable({ providedIn: 'root' })
export class SettingsSearchService {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly vodSourceDiscovery = inject(VodSourceDiscoveryService);
    private readonly m3uShown = inject(M3uPlaylistsShownService).shown;
    private readonly revealer = inject(SettingsRevealService);
    private readonly translate = inject(TranslateService);
    /** A phone held upright, followed when it turns (`TOUCH_PHONE_MEDIA`). */
    private readonly phone = touchPhone();
    /** That phone without a stylus nor a mouse (`FINGER_PHONE_MEDIA`). */
    private readonly fingerPhone = fingerPhone();

    /** Row the settings page should scroll to and highlight next. */
    readonly pendingReveal = this.revealer.pending;

    constructor() {
        this.revealer.searchWith((query) => this.search(query, 1)[0]?.entry);
    }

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
            'wait-during-games': runtime.supportsWaitDuringGames,
            'vod-multi-source': this.vodSourceDiscovery.isAvailable,
            'm3u-playlists': this.m3uShown(),
            'pc-layout': !this.phone(),
            'backup-page': !this.phone() || phoneApp() !== null,
            'hover-pointer': !this.fingerPhone(),
            'phone-app': phoneApp() !== null,
            // Same rule as SettingsComponent.supportsXtreamUpdatePeriod.
            'update-period': runtime.isElectron || phoneApp() !== null,
            'pc-link': phoneApp() === null,
        };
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
     * ties in settings page order. A query that finds nothing is read again
     * with a typo or two forgiven. Empty for a blank query.
     */
    search(query: string, limit = Infinity): SettingsSearchResult[] {
        const tokens = tokenizeSearchQuery(query);
        if (tokens.length === 0) {
            return [];
        }
        const exact = this.matches(tokens, false);
        const results = exact.length > 0 ? exact : this.matches(tokens, true);
        // Array#sort is stable, so equal scores keep settings page order.
        return results.sort((a, b) => b.score - a.score).slice(0, limit);
    }

    /** Opens the row's section page and asks it to highlight the row. */
    reveal(entry: SettingsSearchEntry): void {
        this.revealer.reveal(entry);
    }

    /** Called by the settings page once it has handled `request`. */
    completeReveal(request: SettingsRevealRequest): void {
        this.revealer.complete(request);
    }

    private matches(
        tokens: readonly string[],
        typos: boolean
    ): SettingsSearchResult[] {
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
            const score = rankSearchMatch(
                tokens,
                {
                    label,
                    keywords: [
                        ...(entry.keywords ?? []),
                        ...frenchSettingWords(entry.id),
                    ],
                    context: [description, sectionLabel],
                },
                typos
            );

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
        return results;
    }
}
