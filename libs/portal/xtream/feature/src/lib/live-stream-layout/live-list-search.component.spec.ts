import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { CATALOG_LIST_SEARCH } from '@iptvnator/portal/shared/util';
import { LiveListSearchComponent } from './live-list-search.component';

/**
 * C70 A: Direct's « Rechercher dans cette liste… » runs the list search the
 * shell lends; outside the shell (no list search) it shows nothing.
 */
describe('LiveListSearchComponent', () => {
    function render(listSearch: unknown) {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), LiveListSearchComponent],
            providers: [{ provide: CATALOG_LIST_SEARCH, useValue: listSearch }],
        });
        const fixture = TestBed.createComponent(LiveListSearchComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('shows nothing outside the shell', () => {
        expect(render(null).querySelector('input')).toBeNull();
    });

    it("shows the list's term and sends each keystroke, Escape's clearing too", () => {
        const listSearch = { query: signal('bein'), input: jest.fn() };
        const field = render(listSearch).querySelector<HTMLInputElement>(
            'input[type="search"][data-test-id="catalog-list-search"]'
        );

        expect(field?.value).toBe('bein');
        if (field) {
            field.value = 'canal';
            field.dispatchEvent(new Event('input'));
            field.value = '';
            field.dispatchEvent(new Event('search'));
        }
        expect(listSearch.input.mock.calls).toEqual([['canal'], ['']]);
    });
});
