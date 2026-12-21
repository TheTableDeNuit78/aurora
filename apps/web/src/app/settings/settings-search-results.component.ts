import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    SettingsSearchEntry,
    SettingsSearchResult,
    SettingsSectionDefinition,
} from '@iptvnator/workspace/shell/util/settings-search';

/** The matches of one section, under its title. */
export interface SettingsSearchResultGroup {
    readonly section: SettingsSectionDefinition;
    readonly label: string;
    readonly results: readonly SettingsSearchResult[];
}

/**
 * The ranked matches grouped by section: a section comes where its best
 * match ranks, its matches in their own order, so the best match of all —
 * the one Enter opens — stays the first card.
 */
export function groupSettingsSearchResults(
    results: readonly SettingsSearchResult[]
): SettingsSearchResultGroup[] {
    const groups = new Map<
        string,
        {
            section: SettingsSectionDefinition;
            label: string;
            results: SettingsSearchResult[];
        }
    >();
    for (const result of results) {
        const group = groups.get(result.section.id);
        if (group) {
            group.results.push(result);
        } else {
            groups.set(result.section.id, {
                section: result.section,
                label: result.sectionLabel,
                results: [result],
            });
        }
    }
    return Array.from(groups.values());
}

/**
 * Ranked settings matches for the page's search term, shown in place of the
 * section page while a term is active. Drawn as the settings themselves
 * (3R-ECRAN-REGLAGES-RECHERCHE-RESULTATS-F1): the section pages' cards
 * (reglages.html, frame 2, `.i3-carte`) under their section's title
 * (`.titre-rangee`); on a phone held upright, the lines of its mock-up.
 */
@Component({
    selector: 'app-settings-search-results',
    imports: [MatIconModule, TranslatePipe],
    templateUrl: './settings-search-results.component.html',
    styleUrl: './settings-search-results.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsSearchResultsComponent {
    readonly query = input.required<string>();
    readonly results = input.required<readonly SettingsSearchResult[]>();
    readonly selected = output<SettingsSearchEntry>();

    readonly groups = computed(() =>
        groupSettingsSearchResults(this.results())
    );
}
