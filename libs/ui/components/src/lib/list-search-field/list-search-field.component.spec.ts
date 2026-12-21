import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ListSearchFieldComponent } from './list-search-field.component';

/**
 * C200 b (Hugo, 29 Nov 2026 at 18:05: « Q2, oui »): the field of Downloads,
 * Favourites, History and Accounts — Films' « Rechercher dans cette liste… ».
 */
describe('ListSearchFieldComponent', () => {
    let fixture: ComponentFixture<ListSearchFieldComponent>;
    let typed: string[];

    function field(): HTMLInputElement {
        return fixture.nativeElement.querySelector(
            '[data-test-id="page-list-search"]'
        );
    }

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                ListSearchFieldComponent,
                MatIconTestingModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            WORKSPACE: {
                SHOWCASE_TOOLBAR: {
                    SEARCH_LIST: 'Rechercher dans cette liste…',
                },
            },
        });
        translate.use('fr');

        fixture = TestBed.createComponent(ListSearchFieldComponent);
        typed = [];
        fixture.componentInstance.valueInput.subscribe((value) =>
            typed.push(value)
        );
        fixture.componentRef.setInput('value', 'dune');
        fixture.detectChanges();
    });

    it('shows the list term, with Films’ text and look', () => {
        const input = field();

        expect(input.value).toBe('dune');
        expect(input.type).toBe('search');
        expect(input.placeholder).toBe('Rechercher dans cette liste…');
        expect(input.getAttribute('aria-label')).toBe(
            'Rechercher dans cette liste…'
        );
        expect(input.closest('label.catalog-list-search')).not.toBeNull();
    });

    it('says each keystroke, and the clearing of the field', () => {
        const input = field();

        input.value = 'dun';
        input.dispatchEvent(new Event('input'));
        input.value = '';
        input.dispatchEvent(new Event('search'));

        expect(typed).toEqual(['dun', '']);
    });

    it('follows the term it is given', () => {
        fixture.componentRef.setInput('value', 'alien');
        fixture.detectChanges();

        expect(field().value).toBe('alien');
    });
});
