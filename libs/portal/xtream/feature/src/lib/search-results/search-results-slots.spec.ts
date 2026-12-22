import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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
    readonly isSearching = signal(false);
    readonly searchError = signal(false);
    readonly isLoadingContent = signal(false);
    readonly isLoadingCategories = signal(false);
    readonly isImporting = signal(false);

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    updateSearchFilter = jest.fn();
    clearSearchResults = jest.fn();
    searchContent = jest.fn();
    prepareSearch = jest.fn();
    setSelectedContentType = jest.fn();
}

describe('SearchResultsComponent — where the layout puts each part', () => {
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
            },
        });
        const fixture = TestBed.createComponent(SearchResultsComponent);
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

    it('keeps the three types among the filters, and nothing else', () => {
        const filters = render().querySelector('.type-filters') as Element;

        expect(
            [...filters.children].map((child) => child.tagName.toLowerCase())
        ).toEqual(['mat-checkbox', 'mat-checkbox', 'mat-checkbox']);
    });
});
