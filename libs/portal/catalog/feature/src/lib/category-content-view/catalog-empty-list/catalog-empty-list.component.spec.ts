import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockComponent, MockPipe } from 'ng-mocks';
import { Subject } from 'rxjs';
import {
    CATALOG_LIST_SEARCH,
    PORTAL_CATALOG_FACADE,
    type PortalCatalogSearchElsewhere,
} from '@iptvnator/portal/shared/util';
import { CatalogEmptyListComponent } from './catalog-empty-list.component';

const PREFIX = 'WORKSPACE.CATALOG_EMPTY.';

// Films' and Series' empty list as the old one (films.md § 8; `Empty`, and
// `VideAilleurs` for a search in a category, D635).
describe('CatalogEmptyListComponent', () => {
    let fixture: ComponentFixture<CatalogEmptyListComponent>;
    const elsewhere = signal<readonly PortalCatalogSearchElsewhere[] | null>(
        null
    );
    const contentType = signal('vod');
    const chosen = signal<{ key: string; label: string } | null>(null);
    const choose = jest.fn();
    const navigate = jest.fn();
    const input = jest.fn();
    /** The texts' answer; one test reads the counts they are given. */
    let instant = (key: string, _params?: Record<string, unknown>) => key;
    const translate = {
        currentLang: 'fr',
        defaultLang: 'en',
        onLangChange: new Subject<unknown>(),
        onDefaultLangChange: new Subject<unknown>(),
        onTranslationChange: new Subject<unknown>(),
        instant: (key: string, params?: Record<string, unknown>) =>
            instant(key, params),
    };
    const at = (id: string) =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
            `[data-test-id="${id}"]`
        );
    const buttons = () =>
        Array.from(at('catalog-empty-genre')?.querySelectorAll('button') ?? []);
    const labels = () =>
        buttons().map((button) =>
            button.textContent?.trim().replace(PREFIX, '')
        );
    const text = (id: string, selector: string) =>
        at(id)?.querySelector(selector)?.textContent?.trim();
    const draw = (term: string) => {
        fixture.componentRef.setInput('term', term);
        fixture.detectChanges();
    };

    beforeEach(async () => {
        elsewhere.set(null);
        contentType.set('vod');
        navigate.mockReset();
        input.mockReset();
        instant = (key) => key;
        translate.currentLang = 'fr';
        await TestBed.configureTestingModule({
            imports: [CatalogEmptyListComponent],
            providers: [
                { provide: Router, useValue: { navigate } },
                { provide: CATALOG_LIST_SEARCH, useValue: { input } },
                {
                    provide: PORTAL_CATALOG_FACADE,
                    useValue: {
                        contentType,
                        playlist: signal({ id: 'p1' }),
                        selectedCategoryTitle: signal('Drames'),
                        searchElsewhere: elsewhere,
                        platforms: { chosen, choose },
                    },
                },
                { provide: TranslateService, useValue: translate },
            ],
        })
            .overrideComponent(CatalogEmptyListComponent, {
                remove: { imports: [MatIcon, TranslatePipe] },
                add: {
                    imports: [
                        MockComponent(MatIcon),
                        MockPipe(TranslatePipe, (key, params) =>
                            params
                                ? `${key} ${JSON.stringify(params)}`
                                : String(key)
                        ),
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(CatalogEmptyListComponent);
    });

    it('says « Rien à afficher ici. » under its glass, with no category to look past', () => {
        draw('');
        expect(text('catalog-empty', 'p')).toBe(PREFIX + 'NOTHING');
        expect(
            at('catalog-empty')
                ?.querySelector('mat-icon')
                ?.getAttribute('svgicon')
        ).toBe('search');
        expect(at('catalog-empty-genre')).toBeNull();

        // Without words, what the rest of the catalogue holds is no answer.
        elsewhere.set([{ name: 'Action', count: 1 }]);
        draw('  ');
        expect(at('catalog-empty')).not.toBeNull();
    });

    it('says where the words are, and leads to all the films with them', () => {
        elsewhere.set([{ name: 'Action', count: 1 }]);
        draw(' dune ');
        expect(at('catalog-empty')).toBeNull();
        expect(text('catalog-empty-genre', 'h2')).toBe(
            `${PREFIX}NOT_IN_GENRE {"term":"dune","genre":"Drames"}`
        );
        expect(text('catalog-empty-genre', 'p')).toBe(
            `${PREFIX}ELSEWHERE {"places":"${PREFIX}PLACE_FILMS_ONE"}`
        );
        expect(labels()).toEqual([
            'SEARCH_ALL_FILMS',
            'SEARCH_EVERYWHERE',
            'CLEAR',
        ]);
        expect(
            buttons().map((own) => own.classList.contains('is-primary'))
        ).toEqual([true, false, false]);

        buttons()[0].click();
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace', 'xtreams', 'p1', 'vod'],
            { queryParams: { q: 'dune' } }
        );
        buttons()[1].click();
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace', 'xtreams', 'p1', 'search'],
            { queryParams: { q: 'dune' } }
        );
        buttons()[2].click();
        expect(input).toHaveBeenCalledWith('');
    });

    it('puts the Search first when no series has them', () => {
        contentType.set('series');
        elsewhere.set([]);
        draw('dune');
        expect(text('catalog-empty-genre', 'p')).toBe(
            PREFIX + 'NOWHERE_SERIES'
        );
        expect(labels()).toEqual(['SEARCH_EVERYWHERE', 'CLEAR']);
        expect(buttons()[0].classList.contains('is-primary')).toBe(true);
    });

    // A switch of language in Settings rewrites the line, its counts written
    // the new language's way (« 1,234 » → « 1 234 »), not the system's.
    it('rewrites where the words are when the app changes language', () => {
        instant = (key, params) =>
            `${translate.currentLang}:${key.replace(PREFIX, '')}(${String(params?.['count'])})`;
        translate.currentLang = 'en';
        elsewhere.set([{ name: 'Action', count: 1234 }]);
        draw('dune');
        expect(text('catalog-empty-genre', 'p')).toBe(
            `${PREFIX}ELSEWHERE {"places":"en:PLACE_FILMS_MANY(1,234)"}`
        );

        translate.currentLang = 'fr';
        translate.onLangChange.next({ lang: 'fr' });
        fixture.detectChanges();
        const french = new Intl.NumberFormat('fr').format(1234);
        expect(text('catalog-empty-genre', 'p')).toBe(
            `${PREFIX}ELSEWHERE {"places":"fr:PLACE_FILMS_MANY(${french})"}`
        );
    });

    // Idea 65: « Netflix » with nothing here, and the way back.
    it('says a platform has nothing here, and shows every title again', () => {
        chosen.set({ key: 'netflix', label: 'Netflix' });
        draw('');
        expect(at('catalog-empty')).toBeNull();
        expect(text('catalog-empty-platform', 'h2')).toBe(
            'WORKSPACE.PLATFORMS.EMPTY {"name":"Netflix"}'
        );
        at('catalog-empty-platform')?.querySelector('button')?.click();
        expect(choose).toHaveBeenCalledWith(null);

        chosen.set(null);
        fixture.detectChanges();
        expect(at('catalog-empty-platform')).toBeNull();
        expect(at('catalog-empty')).not.toBeNull();
    });

    it('opens Series’ own root', () => {
        contentType.set('series');
        elsewhere.set([{ name: 'Action', count: 2 }]);
        draw('dune');
        expect(labels()[0]).toBe('SEARCH_ALL_SERIES');
        buttons()[0].click();
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace', 'xtreams', 'p1', 'series'],
            { queryParams: { q: 'dune' } }
        );
    });
});
