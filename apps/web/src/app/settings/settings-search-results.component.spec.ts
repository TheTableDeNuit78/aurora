import { TestBed } from '@angular/core/testing';
import {
    SETTINGS_SEARCH_ENTRIES,
    SETTINGS_SECTION_DEFINITIONS,
    SettingsSearchEntry,
    SettingsSearchResult,
} from '@iptvnator/workspace/shell/util/settings-search';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsSearchResultsComponent } from './settings-search-results.component';

/**
 * The results of the settings search, drawn as the settings themselves
 * (3R-ECRAN-REGLAGES-RECHERCHE-RESULTATS-F1; Hugo #1133, 19 Dec 2026 at
 * 01:12: « Poir tout les écrans que IPTVnator a soit fait les supprimer, ou
 * e les refaire ect »): no more IPTVnator's one panel of lines with a
 * section chip on each, but the section pages' cards (reglages.html, frame
 * 2, `.i3-carte`) under their section's title (`.titre-rangee`).
 */
describe('SettingsSearchResultsComponent', () => {
    const entry = (id: string): SettingsSearchEntry => {
        const found = SETTINGS_SEARCH_ENTRIES.find((item) => item.id === id);
        if (!found) {
            throw new Error(`unknown settings entry ${id}`);
        }
        return found;
    };

    const result = (
        id: string,
        sectionLabel: string,
        score: number
    ): SettingsSearchResult => {
        const found = entry(id);
        const section = SETTINGS_SECTION_DEFINITIONS.find(
            (item) => item.id === found.section
        );
        if (!section) {
            throw new Error(`unknown settings section ${found.section}`);
        }
        return {
            entry: found,
            section,
            label: `label ${id}`,
            description: `description ${id}`,
            sectionLabel,
            score,
        };
    };

    async function render(results: readonly SettingsSearchResult[]) {
        await TestBed.configureTestingModule({
            imports: [
                SettingsSearchResultsComponent,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(SettingsSearchResultsComponent);
        fixture.componentRef.setInput('query', 'poster');
        fixture.componentRef.setInput('results', results);
        fixture.detectChanges();
        return fixture;
    }

    const ids = (root: ParentNode): string[] =>
        Array.from(
            root.querySelectorAll<HTMLElement>(
                '[data-test-id^="settings-search-result-"]'
            )
        ).map((button) =>
            (button.dataset['testId'] ?? '').replace(
                'settings-search-result-',
                ''
            )
        );

    it('groups the results under their section title, the best match first', async () => {
        // Ranked as the service gives them: Appearance holds the best and
        // the third match, Metadata the second.
        const fixture = await render([
            result('cover-size', 'Appearance', 9),
            result('tmdb-enable', 'Metadata', 8),
            result('cover-titles', 'Appearance', 7),
        ]);
        const host = fixture.nativeElement as HTMLElement;

        const groups = Array.from(
            host.querySelectorAll<HTMLElement>(
                '[data-test-id^="settings-search-group-"]'
            )
        );
        expect(groups.map((group) => group.dataset['testId'])).toEqual([
            'settings-search-group-appearance',
            'settings-search-group-tmdb',
        ]);
        // Each group says its section once, as a page's row title does.
        expect(
            groups.map((group) =>
                group
                    .querySelector('.settings-section__header h3')
                    ?.textContent?.trim()
            )
        ).toEqual(['Appearance', 'Metadata']);
        expect(groups[0].getAttribute('aria-labelledby')).toBe(
            groups[0].querySelector('h3')?.id
        );
        expect(ids(groups[0])).toEqual(['cover-size', 'cover-titles']);
        expect(ids(groups[1])).toEqual(['tmdb-enable']);
        // Enter opens the best match (settings-page-head): it stays the
        // first card on the screen.
        expect(ids(host)[0]).toBe('cover-size');
        // A card: its title, its sentence, the way in — no section chip
        // nor section icon on each line any more.
        const card = host.querySelector(
            '[data-test-id="settings-search-result-cover-size"]'
        ) as HTMLElement;
        expect(
            card.querySelector('.settings-search-result__label')?.textContent
        ).toBe('label cover-size');
        expect(
            card.querySelector('.settings-search-result__description')
                ?.textContent
        ).toBe('description cover-size');
        expect(
            card.querySelector('.settings-search-result__section')
        ).toBeNull();
        expect(card.querySelectorAll('mat-icon')).toHaveLength(1);
    });

    it('opens the chosen setting', async () => {
        const fixture = await render([
            result('cover-size', 'Appearance', 9),
            result('tmdb-enable', 'Metadata', 8),
        ]);
        const chosen: SettingsSearchEntry[] = [];
        fixture.componentInstance.selected.subscribe((picked) =>
            chosen.push(picked)
        );

        (
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="settings-search-result-tmdb-enable"]'
            ) as HTMLButtonElement
        ).click();

        expect(chosen).toEqual([entry('tmdb-enable')]);
    });

    it('says nothing matched, with no group', async () => {
        const fixture = await render([]);
        const host = fixture.nativeElement as HTMLElement;

        expect(
            host.querySelector('[data-test-id="settings-search-empty"]')
        ).not.toBeNull();
        expect(
            host.querySelectorAll('[data-test-id^="settings-search-group-"]')
        ).toHaveLength(0);
    });
});
