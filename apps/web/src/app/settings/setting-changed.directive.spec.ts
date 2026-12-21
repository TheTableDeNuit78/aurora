import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    SETTINGS_CHANGED_ROWS,
    SettingChangedDirective,
} from './setting-changed.directive';

@Component({
    imports: [SettingChangedDirective],
    template: `
        <div class="setting-item" data-setting-id="cover-size">
            <div class="setting-item__meta">
                <h3>Taille des jaquettes</h3>
                <p>Donc le nombre de colonnes.</p>
            </div>
        </div>
        <div class="setting-item" data-setting-id="epg-sources">
            <ul>
                <li>source</li>
            </ul>
        </div>
        <div class="settings-card" data-setting-id="import-export-data">
            <div class="setting-item" data-setting-id="tmdb-enable">
                <div class="setting-item__meta"><h4>TMDB</h4></div>
            </div>
        </div>
    `,
})
class RowsHostComponent {}

describe('SettingChangedDirective (T20 R2c)', () => {
    const rows = signal<ReadonlySet<string>>(new Set());
    const label = signal('changé');

    function render(withPage = true) {
        TestBed.configureTestingModule({
            imports: [RowsHostComponent],
            providers: withPage
                ? [
                      {
                          provide: SETTINGS_CHANGED_ROWS,
                          useValue: { rows, label },
                      },
                  ]
                : [],
        });
        const fixture = TestBed.createComponent(RowsHostComponent);
        fixture.detectChanges();
        return fixture;
    }

    const chips = (root: HTMLElement) =>
        [...root.querySelectorAll('.setting-change')].map((chip) => [
            chip.closest('[data-setting-id]')?.getAttribute('data-setting-id'),
            chip.parentElement?.tagName,
            chip.textContent,
        ]);

    beforeEach(() => {
        rows.set(new Set());
        label.set('changé');
    });

    it('puts « changé » after the title of a changed row, and takes it away', () => {
        const fixture = render();
        const root = fixture.nativeElement as HTMLElement;
        expect(chips(root)).toEqual([]);

        rows.set(new Set(['cover-size', 'tmdb-enable']));
        fixture.detectChanges();
        expect(chips(root)).toEqual([
            ['cover-size', 'H3', 'changé'],
            ['tmdb-enable', 'H4', 'changé'],
        ]);
        expect(
            root
                .querySelector('[data-setting-id="cover-size"]')
                ?.classList.contains('setting-item--changed')
        ).toBe(true);
        // The title still reads first, the chip after it.
        expect(
            root.querySelector('[data-setting-id="cover-size"] h3')?.textContent
        ).toBe('Taille des jaquettes changé');

        rows.set(new Set(['tmdb-enable']));
        fixture.detectChanges();
        expect(chips(root)).toEqual([['tmdb-enable', 'H4', 'changé']]);
        expect(
            root
                .querySelector('[data-setting-id="cover-size"]')
                ?.classList.contains('setting-item--changed')
        ).toBe(false);
    });

    it('follows the language, and never doubles the chip', () => {
        const fixture = render();
        const root = fixture.nativeElement as HTMLElement;
        rows.set(new Set(['cover-size']));
        fixture.detectChanges();
        label.set('changed');
        fixture.detectChanges();
        rows.set(new Set(['cover-size', 'tmdb-enable']));
        fixture.detectChanges();

        expect(chips(root)).toEqual([
            ['cover-size', 'H3', 'changed'],
            ['tmdb-enable', 'H4', 'changed'],
        ]);
    });

    it('marks no title for a row without one, nor the nested row’s for its card', () => {
        const fixture = render();
        const root = fixture.nativeElement as HTMLElement;
        rows.set(new Set(['epg-sources', 'import-export-data']));
        fixture.detectChanges();

        expect(chips(root)).toEqual([]);
    });

    it('does nothing for a section rendered without the settings page', () => {
        const fixture = render(false);
        const root = fixture.nativeElement as HTMLElement;

        expect(chips(root)).toEqual([]);
        expect(root.querySelectorAll('.setting-item--changed')).toHaveLength(0);
    });
});
