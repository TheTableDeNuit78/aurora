import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    HIDDEN_TITLES_STORAGE_KEY,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import {
    HIDDEN_TITLES_SHOWN,
    SettingsHiddenTitlesComponent,
} from './settings-hidden-titles.component';

/**
 * Réglages ▸ Général ▸ « Titres masqués » (C73 B 3/3, Hugo, 18 Nov 2026 at
 * 20:05: « la liste dans les Réglages »): the titles hidden one by one, each
 * with its screen and « Réafficher », as the old app listed its hidden
 * categories (reglages-1.md § 7: 12 rows, then « Voir les N autres »).
 */
describe('SettingsHiddenTitlesComponent', () => {
    function render() {
        TestBed.configureTestingModule({
            imports: [SettingsHiddenTitlesComponent, TranslateModule.forRoot()],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: { MOVIES: 'Films', SERIES: 'Séries' },
            WORKSPACE: { DASHBOARD: { TYPE_LIVE: 'Direct' } },
            SETTINGS: {
                HIDDEN_TITLES_EMPTY: 'Aucun titre n’est masqué.',
                HIDDEN_TITLES_COUNT: '{{count}} titre(s) masqué(s)',
                HIDDEN_TITLES_SHOW: 'Réafficher',
                HIDDEN_TITLES_SHOW_ONE: 'Réafficher {{name}}',
                HIDDEN_TITLES_MORE: 'Voir les {{count}} autres',
            },
        });
        translate.use('fr');
        const hidden = TestBed.inject(XtreamHiddenTitlesService);
        const fixture = TestBed.createComponent(SettingsHiddenTitlesComponent);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const text = (id: string) =>
            host.querySelector(`[data-test-id="${id}"]`)?.textContent?.trim();
        const rows = () =>
            [
                ...host.querySelectorAll<HTMLElement>(
                    '[data-test-id="hidden-title-row"]'
                ),
            ].map((row) =>
                [...row.children].map((cell) => cell.textContent?.trim())
            );
        return { fixture, hidden, host, text, rows };
    }

    beforeEach(() => localStorage.removeItem(HIDDEN_TITLES_STORAGE_KEY));

    it('says that nothing is hidden, with no list', () => {
        const { text, rows } = render();

        expect(text('hidden-titles-empty')).toBe('Aucun titre n’est masqué.');
        expect(text('hidden-titles-count')).toBeUndefined();
        expect(rows()).toEqual([]);
    });

    it('lists the hidden titles, the latest first, and shows one again', () => {
        const { fixture, hidden, host, text, rows } = render();
        hidden.hide('vod', 'Dune');
        hidden.hide('series', 'Severance');
        // C704 A: one row for every version of the channel.
        hidden.hide('live', 'FR - FRANCE 2 FHD ◉');
        hidden.hide('live', 'FR - FRANCE 2 HD');
        fixture.detectChanges();

        expect(text('hidden-titles-empty')).toBeUndefined();
        expect(text('hidden-titles-count')).toBe('3 titre(s) masqué(s)');
        expect(rows()).toEqual([
            ['Direct', 'FR - FRANCE 2', 'Réafficher'],
            ['Séries', 'Severance', 'Réafficher'],
            ['Films', 'Dune', 'Réafficher'],
        ]);
        const show = host.querySelectorAll<HTMLButtonElement>(
            '[data-test-id="hidden-title-show"]'
        );
        expect(show[2].getAttribute('aria-label')).toBe('Réafficher Dune');
        expect(
            host.querySelector('.hidden-titles__name')?.getAttribute('title')
        ).toBe('FR - FRANCE 2');

        show[2].click();
        show[0].click();
        fixture.detectChanges();

        expect(hidden.titles()).toEqual([
            { type: 'series', name: 'Severance' },
        ]);
        expect(rows()).toEqual([['Séries', 'Severance', 'Réafficher']]);
    });

    it('shows the first twelve, then « Voir les N autres » shows the rest', () => {
        const { fixture, hidden, host, text, rows } = render();
        for (let n = 1; n <= HIDDEN_TITLES_SHOWN + 1; n++) {
            hidden.hide('vod', `Film ${n}`);
        }
        fixture.detectChanges();

        expect(HIDDEN_TITLES_SHOWN).toBe(12);
        expect(rows()).toHaveLength(12);
        expect(rows()[0][1]).toBe('Film 13');
        expect(text('hidden-titles-more')).toBe('Voir les 1 autres');

        host.querySelector<HTMLButtonElement>(
            '[data-test-id="hidden-titles-more"]'
        )?.click();
        fixture.detectChanges();

        expect(rows()).toHaveLength(13);
        expect(rows()[12][1]).toBe('Film 1');
        expect(text('hidden-titles-more')).toBeUndefined();
    });
});
