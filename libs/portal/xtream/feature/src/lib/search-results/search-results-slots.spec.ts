import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { of } from 'rxjs';
import { SearchLayoutComponent } from '@iptvnator/portal/shared/ui';
import {
    SearchFilters,
    XtreamContentItem,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    LazySnackBar,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { SEARCH_HOLD_MS } from './search-held-answer';
import { SearchResultsComponent } from './search-results.component';
import { SearchWaitComponent } from './search-wait.component';

// « Me prévenir quand il arrive » sits under « Aucun résultat »
// (3R-PREVENIR-RANGE-AVEC-FILTRES-F5; seen in the app on 20 Dec 2026, case 278
// of TESTS.md: it was drawn among the filters, at the top of the page). The
// block is handed over with a bound `[filters]`, and Angular reads a bound
// input's name as an attribute when it sorts the content: the layout's
// `select="[filters]"` took it before `select="[empty]"`. The REAL layout is
// used here: with a stand-in, the place would prove nothing.

const TERM = 'zorglub introuvable';

class MockXtreamStore {
    readonly playlistId = signal<string | null>('p1');
    readonly searchTerm = signal(TERM);
    readonly searchFilters = signal<SearchFilters>({
        live: true,
        movie: true,
        series: true,
    });
    readonly searchResults = signal<XtreamContentItem[]>([]);
    readonly searchResultsTerm = signal<string | null>(null);
    readonly isSearching = signal(false);
    readonly searchError = signal(false);
    readonly isLoadingContent = signal(false);
    readonly isLoadingCategories = signal(false);
    readonly isImporting = signal(false);

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    updateSearchFilter = jest.fn();
    clearSearchResults = jest.fn(() => this.searchResultsTerm.set(''));
    forgetSearchAnswer = jest.fn();
    searchContent = jest.fn();
    setSelectedContentType = jest.fn();
}

describe('SearchResultsComponent — where the layout puts each part', () => {
    let fixture: ComponentFixture<SearchResultsComponent>;

    function render(): HTMLElement {
        const params = convertToParamMap({ q: TERM });
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), MatIconTestingModule],
            providers: [
                { provide: XtreamStore, useClass: MockXtreamStore },
                {
                    provide: Router,
                    useValue: {
                        navigate: jest.fn(),
                        url: '/workspace/xtreams/p1/search',
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: { data: {}, queryParamMap: params },
                        queryParamMap: of(params),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { downloads: signal([]) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(false),
                        showLiveSectionTitles: signal(false),
                    },
                },
                { provide: LazySnackBar, useValue: { open: jest.fn() } },
            ],
        });
        TestBed.overrideComponent(SearchResultsComponent, {
            set: {
                imports: [
                    FormsModule,
                    MatCheckboxModule,
                    MatIcon,
                    NgComponentOutlet,
                    NgTemplateOutlet,
                    SearchLayoutComponent,
                    SearchWaitComponent,
                    TranslatePipe,
                ],
                // The result cards: their own specs draw them.
                schemas: [NO_ERRORS_SCHEMA],
            },
        });
        fixture = TestBed.createComponent(SearchResultsComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('draws « Me prévenir quand il arrive » under « Aucun résultat », not among the filters', () => {
        const page = render();
        const block = page.querySelector('[data-test-id="search-wait"]');
        const nothing = page.querySelector(
            '.results-container app-empty-state'
        );

        expect(block).not.toBeNull();
        expect(nothing).not.toBeNull();
        expect(block?.closest('.type-filters')).toBeNull();
        expect(block?.closest('.results-container')).not.toBeNull();
        expect(
            (nothing as Element).compareDocumentPosition(block as Element) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    // 5-RECHERCHE-FILTRES-F3: a search at each letter. The page used to
    // empty to its spinner at each search.
    describe('while the next letter is searched', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        /** The page after `typed` was searched, its answer not there yet. */
        function type(page: HTMLElement, typed: string): string {
            const store = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            store.searchTerm.set(typed);
            store.isSearching.set(typed.length >= 2);
            fixture.detectChanges();
            return shown(page);
        }

        function answer(page: HTMLElement, titles: string[]): string {
            const store = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            store.searchResults.set(
                titles.map(
                    (title, id) => ({ id, title, type: 'movie' }) as never
                )
            );
            store.searchResultsTerm.set(store.searchTerm());
            store.isSearching.set(false);
            fixture.detectChanges();
            return shown(page);
        }

        /** What the results' place shows, and the term it says it is for. */
        function shown(page: HTMLElement): string {
            const area = page.querySelector('.results-container') as Element;
            const empty = area.querySelector('app-empty-state')?.textContent;
            const parts = [
                area.querySelector('.loading-state') && 'spinner',
                empty?.includes('SEARCH_VIEW.INITIAL_TITLE') && 'start',
                empty?.includes('SEARCH_VIEW.NO_RESULTS_FOR') &&
                    'nothing found',
                area.querySelector('[data-test-id="search-wait"]') && 'alert',
                area.querySelector('.results-grid') &&
                    `${area.querySelectorAll('app-content-card').length} cards`,
            ].filter(Boolean);
            const { debugElement } = fixture;
            const layout = debugElement.query(
                By.directive(SearchLayoutComponent)
            ).componentInstance as SearchLayoutComponent;
            const alert = debugElement.query(By.directive(SearchWaitComponent))
                .componentInstance as SearchWaitComponent;
            // « Me prévenir » asks for the very term the page names.
            expect(alert.term()).toBe(layout.searchTerm());
            return `${parts.join(' + ')} for « ${layout.searchTerm()} »`;
        }

        it('keeps the start, « Aucun résultat », then the list on screen until the next answer lands', () => {
            const page = render();
            expect(type(page, 'a')).toBe('start for « a »');
            expect(type(page, 'am')).toBe('start for «  »');
            // Two letters that find nothing are still being typed.
            expect(answer(page, [])).toBe('start for « am »');
            expect(type(page, 'ame')).toBe('start for « am »');
            expect(answer(page, [])).toBe('nothing found + alert for « ame »');
            expect(type(page, 'amel')).toBe(
                'nothing found + alert for « ame »'
            );
            expect(answer(page, ['Amélie', 'Amelia'])).toBe(
                '2 cards for « amel »'
            );

            const area = page.querySelector('.results-container') as Element;
            const scrollTo = jest.fn();
            area.scrollTo = scrollTo;
            expect(type(page, 'ameli')).toBe('2 cards for « amel »');
            expect(scrollTo).not.toHaveBeenCalled();
            // Another list starts at its top, wherever the last one was.
            expect(answer(page, ['Amélie'])).toBe('1 cards for « ameli »');
            expect(scrollTo).toHaveBeenCalledWith({ top: 0 });

            // Idea 117: « tu tapes « M6 » en haut, et la chaîne sort ».
            type(page, 'M6');
            expect(answer(page, ['FR - M6 HEVC'])).toBe('1 cards for « M6 »');
        });

        it('says it waits once a search lasts, however many letters it took', () => {
            const page = render();
            type(page, 'ame');
            answer(page, ['Amélie']);
            type(page, 'amel');
            jest.advanceTimersByTime(SEARCH_HOLD_MS - 1);
            expect(type(page, 'ameli')).toBe('1 cards for « ame »');

            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(shown(page)).toBe('spinner for « ameli »');

            // The next search holds again.
            answer(page, ['Amélie']);
            expect(type(page, 'amelie')).toBe('1 cards for « ameli »');
        });

        it('waits at once when nothing was answered yet', () => {
            expect(type(render(), 'ame')).toBe('spinner for « ame »');
        });
    });

    it('keeps the three types among the filters, and nothing else', () => {
        const filters = render().querySelector('.type-filters') as Element;

        expect(
            [...filters.children].map((child) => child.tagName.toLowerCase())
        ).toEqual(['mat-checkbox', 'mat-checkbox', 'mat-checkbox']);
    });
});
