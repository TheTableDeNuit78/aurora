import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { By } from '@angular/platform-browser';
import {
    ActivatedRoute,
    NavigationStart,
    Router,
    convertToParamMap,
} from '@angular/router';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { CATALOG_LIST_SEARCH } from '@iptvnator/portal/shared/util';
import {
    hiddenTitleKeysOf,
    SearchFilters,
    XtreamContentItem,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { SearchResultsComponent } from './search-results.component';
import { PHONE_UPRIGHT_MEDIA } from '@iptvnator/ui/components';
import { orderedForPhone, searchPhoneGroups } from './search-phone';

// The account's search on a phone held upright (3R-TEL-RECHERCHE-F5; Hugo,
// 7 Dec 2026 at 19:53: « fait les autres ecrans de telephone » ; 8 Dec at
// 01:42: « finir vite les ecrans pour le tel sans erreurs »), as its mock-up
// draws it (`notes/maquettes-appareils/maquettes/recherche.html:88-97`,
// `:181-227`): the filters as pills on one line, the results by type —
// Films, Séries, TV en direct, each with its count. On the PC, the one mixed
// grid stays.

jest.mock('@iptvnator/portal/shared/ui', () => ({
    ContentCardComponent: class {},
    SearchLayoutComponent: class {},
    buildCollectionDetailNavigation: jest.fn(),
    buildCollectionPortalNavigation: jest.fn(),
}));

const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/portal/xtream/feature/src/lib/search-results');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/** The phone blocks' insides, and the selectors of every rule out of them. */
function phoneRules(css: string): {
    telephone: string;
    horsTelephone: string[];
} {
    let telephone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(PHONE_MEDIA)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        telephone += css.slice(start + match[0].length, end - 1) + '\n';
        from = end;
    }
    outside += css.slice(from);
    const horsTelephone = (outside.match(/[^{}]+\{/g) ?? [])
        .map((rule) => rule.replace('{', '').trim())
        .filter((rule) => rule.length > 0);
    return { telephone, horsTelephone };
}

/** One rule's declarations in the phone's CSS, by its exact selector. */
function declarations(css: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(
        css
    );
    return found ? found[1] : '';
}

describe('the phone sheet of the account search', () => {
    const regles = phoneRules(
        compile(resolve(DIR, 'search-results-phone.scss'), {
            loadPaths: [ROOT],
            quietDeps: true,
        }).css
    );

    it('keeps every rule inside the phone query, and is read after the PC sheet', () => {
        expect(regles.telephone).toContain(':host .search-pills');
        expect(regles.horsTelephone).toEqual([]);
        const source = readFileSync(
            resolve(DIR, 'search-results.component.ts'),
            'utf8'
        );
        expect(source.indexOf("'./search-results-phone.scss'")).toBeGreaterThan(
            source.indexOf("'./search-results.component.scss'")
        );
    });

    it('lays the filters on one line that slides sideways without a bar, and the posters three to a row', () => {
        const pills = declarations(regles.telephone, ':host .search-pills');
        expect(pills).toContain('overflow-x: auto');
        expect(pills).toContain('scrollbar-width: none');
        expect(declarations(regles.telephone, ':host .results-grid')).toContain(
            'grid-template-columns: repeat(3, minmax(0, 1fr))'
        );
        expect(
            declarations(
                regles.telephone,
                ':host .search-phone-channels .search-phone-channel'
            )
        ).toContain('grid-template-columns: 48px minmax(0, 1fr) auto');
    });
});

describe('the phone groups of the results', () => {
    const item = (id: number, type: string) => ({ id, type });

    it('orders the results by type, each keeping the search order', () => {
        const all = [
            item(1, 'live'),
            item(2, 'movie'),
            item(3, 'series'),
            item(4, 'movie'),
        ];
        expect(orderedForPhone(all).map((one) => one.id)).toEqual([2, 4, 3, 1]);
    });

    it('draws a group once its first result is in the window, with the count of all of them', () => {
        const all = orderedForPhone([
            ...Array.from({ length: 70 }, (_, i) => item(i, 'movie')),
            item(100, 'live'),
        ]);
        const first = searchPhoneGroups(all.slice(0, 60), all);
        expect(first.map((group) => [group.kind, group.count])).toEqual([
            ['movie', 70],
        ]);
        expect(first[0].items.length).toBe(60);
        const next = searchPhoneGroups(all.slice(0, 120), all);
        expect(next.map((group) => [group.kind, group.count])).toEqual([
            ['movie', 70],
            ['live', 1],
        ]);
    });
});

@Component({
    selector: 'app-search-layout',
    template: `<ng-content select="[filters]" /><ng-content
            select="[header-actions]"
        /><ng-content select="[results]" /><ng-content select="[empty]" />`,
})
class SearchLayoutStubComponent {
    readonly nearEndThresholdPx = input<number>();
    readonly searchTerm = input<string>();
    readonly resultsCount = input<number>();
    readonly showResultsCount = input<boolean>();
    readonly isLoading = input<boolean>();
    readonly hasError = input<boolean>();
    readonly backAvailable = input<boolean>();
    readonly minSearchLength = input<number>();
    readonly ownInitialState = input<boolean>();
    readonly nearEndHasMore = input<boolean>();
    readonly nearEndRenderedCount = input<number | null>();
    readonly nearEndResetKey = input<string | null>();
    readonly retryClick = output<void>();
    readonly backClick = output<void>();
    readonly nearEnd = output<void>();
}

/** 4-15: « Me prévenir quand il arrive », its own spec covers it. */
@Component({ selector: 'app-search-wait', template: '' })
class SearchWaitStubComponent {
    readonly term = input<string>();
    readonly playlistId = input<string | null>();
    readonly filters = input<SearchFilters>();
    readonly excludeHidden = input<boolean>();
    readonly results = input<number>();
    readonly busy = input<boolean>();
    readonly minLength = input<number>();
}

@Component({
    selector: 'app-content-card',
    template: `<span class="card-title">{{ title() }}</span>`,
})
class ContentCardStubComponent {
    readonly allowPostersOnly = input<boolean>();
    readonly posterUrl = input<string>();
    readonly title = input<string>();
    readonly type = input<string>();
    readonly playlistId = input<string | null>();
    readonly categoryId = input<string | number | null>();
    readonly showPlaceholder = input<boolean>();
    readonly pictureHeld = input<boolean>();
    readonly cardClick = output<void>();
    readonly cardPrefetch = output<{ urgent: boolean }>();
}

/** The store's word on each list: those read, the others not yet. */
function listsRead(...read: ('live' | 'vod' | 'series')[]) {
    const state = (type: 'live' | 'vod' | 'series') =>
        read.includes(type) ? 'ready' : 'idle';
    return { live: state('live'), vod: state('vod'), series: state('series') };
}

class MockXtreamStore {
    readonly playlistId = signal<string | null>('p1');
    readonly searchTerm = signal('');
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
    readonly isContentInitialized = signal(true);
    readonly isContentBlocked = signal(false);
    readonly contentLoadStateByType = signal(listsRead());
    readonly hiddenTitleKeys = signal(hiddenTitleKeysOf([]));

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    updateSearchFilter = jest.fn();
    clearSearchResults = jest.fn();
    forgetSearchAnswer = jest.fn();
    searchContent = jest.fn();
    prepareSearch = jest.fn();
    noteAnswerDrawn = jest.fn();
    setSelectedContentType = jest.fn();
}

function result(
    id: number,
    type: 'movie' | 'series' | 'live',
    title: string
): XtreamContentItem {
    return {
        id,
        category_id: 1,
        title,
        rating: '',
        added: '',
        poster_url: type === 'live' ? '' : `http://img.test/${id}.jpg`,
        xtream_id: id,
        type,
    };
}

/** Two films, a series and a channel, mixed as the search sends them. */
const RESULTS = [
    result(1, 'live', 'ALLEN TV CLASSIQUES'),
    result(2, 'movie', 'Allen'),
    result(3, 'series', 'Allen Gregory'),
    result(4, 'movie', 'Les Allen'),
];

describe('SearchResultsComponent on a phone held upright', () => {
    const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    let phone = true;
    let database = true;
    const routerEvents = new Subject<NavigationStart>();
    /** What is written in the field, ahead of the term searched. */
    const field = signal('');
    /** How the page on screen was reached: `popstate`, a Back. */
    let trigger: 'imperative' | 'popstate';
    let fixture: ComponentFixture<SearchResultsComponent>;
    let store: MockXtreamStore;

    function render(): HTMLElement {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), MatIconTestingModule],
            providers: [
                { provide: XtreamStore, useClass: MockXtreamStore },
                {
                    provide: CATALOG_LIST_SEARCH,
                    useValue: { query: field, input: jest.fn() },
                },
                {
                    provide: Router,
                    useValue: {
                        navigate: jest.fn(),
                        url: '/workspace/xtreams/p1/search',
                        events: routerEvents,
                        currentNavigation: () => ({ trigger }),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({ q: 'allen' }),
                        },
                        queryParamMap: of(convertToParamMap({ q: 'allen' })),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { settledDownloads: signal([]) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: database },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(false),
                        showLiveSectionTitles: signal(false),
                    },
                },
            ],
        });
        TestBed.overrideComponent(SearchResultsComponent, {
            set: {
                imports: [
                    ContentCardStubComponent,
                    FormsModule,
                    MatCheckboxModule,
                    MatIcon,
                    NgComponentOutlet,
                    NgTemplateOutlet,
                    SearchLayoutStubComponent,
                    SearchWaitStubComponent,
                    TranslatePipe,
                ],
            },
        });
        fixture = TestBed.createComponent(SearchResultsComponent);
        store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        fixture.detectChanges();
        store.searchResults.set(RESULTS);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    /** The cards whose picture may be asked for. */
    const pictures = (): number =>
        fixture.debugElement
            .queryAll(By.directive(ContentCardStubComponent))
            .filter((card) => !card.componentInstance.pictureHeld()).length;

    beforeEach(() => {
        field.set('allen');
        phone = true;
        database = true;
        trigger = 'imperative';
        // Answers the phone's question only.
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                matches: phone && query === PHONE_UPRIGHT_MEDIA,
                media: query,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            }),
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        if (kept) {
            Object.defineProperty(globalThis, 'matchMedia', kept);
        } else {
            delete (globalThis as { matchMedia?: unknown }).matchMedia;
        }
        localStorage.removeItem('xtream-search-exclude-hidden');
    });

    it('groups two films, a series and a channel as Films, Séries, TV en direct, each with its count', () => {
        const host = render();
        const groupes = Array.from(
            host.querySelectorAll<HTMLElement>(
                'section[data-test-id^="search-phone-group-"]'
            )
        ).map((section) => ({
            kind: (section.getAttribute('data-test-id') ?? '').replace(
                'search-phone-group-',
                ''
            ),
            count: Number(
                (
                    section.querySelector('[data-test-id="search-phone-count"]')
                        ?.textContent ?? ''
                ).replace(/\D/g, '')
            ),
        }));
        expect(groupes.map((g) => g.kind)).toEqual(['movie', 'series', 'live']);
        expect(groupes.map((g) => g.count)).toEqual([2, 1, 1]);

        const films = host.querySelector(
            '[data-test-id="search-phone-group-movie"]'
        );
        expect(
            Array.from(films?.querySelectorAll('.card-title') ?? []).map(
                (title) => title.textContent
            )
        ).toEqual(['Allen', 'Les Allen']);
        // The channel in a line, not a poster: its name, no image without
        // an address.
        const live = host.querySelector(
            '[data-test-id="search-phone-group-live"]'
        );
        expect(live?.querySelectorAll('app-content-card').length).toBe(0);
        expect(
            live?.querySelector('.search-phone-channel__name')?.textContent
        ).toBe('ALLEN TV CLASSIQUES');
        expect(live?.querySelector('img')).toBeNull();
    });

    // 3R-ECRANS-IPTVNATOR (B6): the card that covered the search while the
    // saved catalog was read is gone, the page must not answer too early.
    // DEFAUT-TELEPHONE-RECHERCHE-AUCUN-RESULTAT-TROP-TOT-F7: the phone has no
    // database, its lists are read again after each opening.
    it('waits, never "no result", while the catalog it reads is loading', () => {
        database = false;
        render();
        const layout = fixture.debugElement.query(
            By.directive(SearchLayoutStubComponent)
        ).componentInstance as SearchLayoutStubComponent;
        const ask = fixture.debugElement.query(
            By.directive(SearchWaitStubComponent)
        ).componentInstance as SearchWaitStubComponent;
        const show = (rows: XtreamContentItem[], loading: boolean) => {
            store.searchResults.set(rows);
            store.isLoadingContent.set(loading);
            fixture.detectChanges();
            return [layout.isLoading(), ask.busy()];
        };

        expect(show([], true)).toEqual([true, true]);
        // What is already found is shown at once.
        expect(show(RESULTS, true)).toEqual([false, false]);
        expect(show([], false)).toEqual([false, false]);

        // Two letters (idea 117): the start of the search, not a wait.
        store.searchTerm.set('al');
        expect(show([], true)).toEqual([false, false]);

        // The app opened again: the provider answers, then the categories,
        // then the lists. Nothing is known before the last of them.
        store.searchTerm.set('allen');
        store.isContentInitialized.set(false);
        expect(show([], false)).toEqual([true, true]);
        expect(show(RESULTS, false)).toEqual([false, false]);
        // A blocked account loads nothing more: no wait without an end.
        store.isContentBlocked.set(true);
        expect(show([], false)).toEqual([false, false]);
        store.isContentBlocked.set(false);
        store.isContentInitialized.set(true);
        store.isLoadingCategories.set(true);
        expect(show([], false)).toEqual([true, true]);
        store.isLoadingCategories.set(false);
        expect(show([], false)).toEqual([false, false]);
    });

    // 5-TEL-PREMIERS-FILMS-2-A-7-S-F7: the app opened again, a film searched
    // waited for the three lists (2.2 and 8.2 s on two simulated phones, with
    // as many titles as Hugo's account).
    it('searches again with each list read, its groups filling from the top', () => {
        database = false;
        render();
        store.isContentInitialized.set(false);
        store.searchResults.set([]);
        fixture.detectChanges();
        const searches = (change: () => void): number => {
            store.searchContent.mockClear();
            change();
            fixture.detectChanges();
            return store.searchContent.mock.calls.length;
        };
        const kinds = () =>
            fixture.componentInstance.phoneGroups().map(({ kind }) => kind);
        const found = (...types: string[]) =>
            store.searchResults.set(
                RESULTS.filter(({ type }) => types.includes(type))
            );

        // The films are in: searched at once, the nearest titles not yet.
        expect(
            searches(() => store.contentLoadStateByType.set(listsRead('vod')))
        ).toBe(1);
        expect(store.searchContent).toHaveBeenLastCalledWith(
            expect.objectContaining({ term: 'allen', nearly: false })
        );
        found('movie');
        fixture.detectChanges();
        expect(kinds()).toEqual(['movie']);

        // The series come while a search runs: it answers first.
        store.isSearching.set(true);
        expect(
            searches(() =>
                store.contentLoadStateByType.set(listsRead('vod', 'series'))
            )
        ).toBe(0);
        expect(searches(() => store.isSearching.set(false))).toBe(1);
        found('movie', 'series');
        fixture.detectChanges();
        expect(kinds()).toEqual(['movie', 'series']);

        const all = listsRead('vod', 'series', 'live');
        expect(searches(() => store.contentLoadStateByType.set(all))).toBe(1);
        found('movie', 'series', 'live');
        fixture.detectChanges();
        expect(kinds()).toEqual(['movie', 'series', 'live']);

        // All in, all searched, and found: not once more for nothing.
        expect(searches(() => store.isContentInitialized.set(true))).toBe(0);
        expect(
            searches(() => {
                store.contentLoadStateByType.set(listsRead('vod'));
                fixture.detectChanges();
                store.contentLoadStateByType.set(all);
            })
        ).toBe(0);

        // The last one comes, and the loading ends, while a search runs: what
        // it finds is never thrown away, then one search reads them all
        // (5-TEL-RECHERCHE-REFAITE-PAR-LA-DERNIERE-LISTE-F7).
        store.isContentInitialized.set(false);
        store.contentLoadStateByType.set(listsRead('vod'));
        fixture.detectChanges();
        store.isSearching.set(true);
        expect(
            searches(() => {
                store.contentLoadStateByType.set(all);
                store.isContentInitialized.set(true);
            })
        ).toBe(0);
        expect(searches(() => store.isSearching.set(false))).toBe(1);

        // A loading that starts and ends under one search is not forgotten,
        // and the page waits: nothing found before it ended proves nothing.
        store.forgetSearchAnswer.mockImplementation(() =>
            store.searchResultsTerm.set(null)
        );
        store.isSearching.set(true);
        store.searchResults.set([]);
        store.searchResultsTerm.set('allen');
        expect(
            searches(() => {
                store.isLoadingContent.set(true);
                fixture.detectChanges();
                store.isLoadingContent.set(false);
            })
        ).toBe(0);
        expect(fixture.componentInstance.isWaitShown()).toBe(true);
        expect(searches(() => store.isSearching.set(false))).toBe(1);

        // Nothing found in any: a last one, for the nearest titles.
        store.isContentInitialized.set(false);
        store.contentLoadStateByType.set(listsRead());
        fixture.detectChanges();
        store.contentLoadStateByType.set(all);
        store.searchResults.set([]);
        fixture.detectChanges();
        expect(searches(() => store.isContentInitialized.set(true))).toBe(1);
        expect(store.searchContent).toHaveBeenLastCalledWith(
            expect.objectContaining({ term: 'allen', nearly: true })
        );
    });

    // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: sixty cards drawn at each letter held
    // the typing on a slow phone, and the last answer came behind them.
    it('draws what its screen shows, the rest and the pictures once no letter follows, and says what the first ones took', () => {
        jest.useFakeTimers();
        database = false;
        render();
        const films = Array.from({ length: 130 }, (_, id) =>
            result(id, 'movie', `Allen ${id}`)
        );
        const cards = (): number =>
            fixture.nativeElement.querySelectorAll('app-content-card').length;
        const wait = (ms: number): number => {
            jest.advanceTimersByTime(ms);
            fixture.detectChanges();
            return cards();
        };
        const search = (term: string, written = term) => {
            field.set(written);
            store.searchTerm.set(term);
            store.isSearching.set(true);
            fixture.detectChanges();
        };
        const answer = (term: string, found = films, written = term) => {
            search(term, written);
            store.searchResults.set(found);
            store.searchResultsTerm.set(term);
            store.isSearching.set(false);
            fixture.detectChanges();
            return cards();
        };
        const layout = fixture.debugElement.query(
            By.directive(SearchLayoutStubComponent)
        ).componentInstance as SearchLayoutStubComponent;

        expect(answer('allen')).toBe(18);
        expect(wait(299)).toBe(18);
        // The layout fills its bottom alone: it would draw them at once.
        expect(layout.nearEndHasMore()).toBe(false);
        expect(wait(1)).toBe(36);
        wait(20);
        expect(wait(20)).toBe(60);
        expect(layout.nearEndHasMore()).toBe(true);
        expect(wait(1000)).toBe(60);
        expect(store.noteAnswerDrawn.mock.calls).toEqual([
            [expect.any(Number)],
        ]);

        // A sheet, then Back: all of them at once, its place is there, and
        // their pictures, as the same name is searched again.
        routerEvents.next(new NavigationStart(2, '/sheet'));
        trigger = 'popstate';
        fixture.destroy();
        store.isSearching.set(true);
        fixture = TestBed.createComponent(SearchResultsComponent);
        fixture.detectChanges();
        expect([cards(), pictures()]).toEqual([60, 60]);

        // Another letter, its search so long that the spinner shows: nothing is
        // drawn yet, nothing to say. Then the first ones again, and no more of
        // them while the next one is searched.
        search('allens');
        wait(100);
        wait(500);
        wait(100);
        expect(store.noteAnswerDrawn).toHaveBeenCalledTimes(1);
        expect(answer('allens')).toBe(18);
        wait(200);
        search('allenso');
        expect(wait(350)).toBe(18);
        expect(store.noteAnswerDrawn).toHaveBeenCalledTimes(2);

        // Ten films stay, the others are new: theirs wait for the typing.
        const others = Array.from({ length: 20 }, (_, id) =>
            result(200 + id, 'movie', `Allenson ${id}`)
        );
        const next = [...films.slice(0, 10), ...others];
        expect(answer('allenson', next)).toBe(18);
        expect(pictures()).toBe(10);
        wait(299);
        expect(pictures()).toBe(10);
        wait(1);
        expect(pictures()).toBe(18);
        expect(wait(20)).toBe(30);
        expect(pictures()).toBe(30);

        // A word pasted is whole: its pictures wait no longer.
        answer('gregory allen');
        expect(pictures()).toBe(18);

        // A phone too slow searches once the typing pauses: the field alone
        // says he types. Nothing is drawn under the letter, and the rest has
        // waited enough after it.
        wait(200);
        field.set('gregory alle');
        fixture.detectChanges();
        expect(wait(299)).toBe(18);
        expect(wait(1)).toBe(18);
        expect(wait(20)).toBeGreaterThan(18);

        // An answer that comes under the letters, then the pause: no picture
        // of it while the whole name is searched.
        answer('gregory alle', next, 'gregory all');
        expect(pictures()).toBe(10);
        wait(299);
        search('gregory all');
        wait(1);
        wait(100);
        expect(pictures()).toBe(10);
        answer('gregory all', next);
        expect(pictures()).toBe(18);

        // A page opened on an empty field: its first answer comes under the
        // letters, and the space after a word is typed as they are.
        fixture.destroy();
        trigger = 'imperative';
        store.searchResults.set([]);
        store.searchResultsTerm.set(null);
        field.set('');
        fixture = TestBed.createComponent(SearchResultsComponent);
        fixture.detectChanges();
        search('a');
        wait(100);
        expect(answer('al')).toBe(18);
        expect(pictures()).toBe(0);
        wait(200);
        field.set('al ');
        fixture.detectChanges();
        expect([wait(299), pictures()]).toEqual([18, 0]);
        wait(1);
        expect(pictures()).toBe(18);
    });

    it('opens a channel of its line as its card does', () => {
        const host = render();
        const navigate = TestBed.inject(Router).navigate as jest.Mock;
        host.querySelector<HTMLButtonElement>(
            '[data-test-id="search-phone-channel-1"]'
        )?.click();
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(store.setSelectedContentType).toHaveBeenLastCalledWith('live');
    });

    it('shows the filters as four pills on one line, lit or off, as the boxes were', () => {
        const host = render();
        expect(host.querySelectorAll('mat-checkbox').length).toBe(0);
        const pills = Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="search-phone-filters"] .search-pill'
            )
        );
        expect(pills.map((pill) => pill.getAttribute('aria-pressed'))).toEqual([
            'true',
            'true',
            'true',
            'false',
        ]);
        expect(pills.map((pill) => pill.textContent?.trim())).toEqual([
            'PORTALS.SIDEBAR.LIVE_TV',
            'PORTALS.SIDEBAR.MOVIES',
            'PORTALS.SIDEBAR.SERIES',
            'PORTALS.SEARCH_VIEW.WITHOUT_HIDDEN',
        ]);
        pills[0].click();
        expect(store.updateSearchFilter).toHaveBeenCalledWith('live', false);

        // C637: the last one leaves out the film he hid by hand; « Me
        // prévenir quand il arrive » still counts it, it is there already.
        store.hiddenTitleKeys.set(
            hiddenTitleKeysOf([{ type: 'vod', name: 'Allen' }])
        );
        pills[3].click();
        fixture.detectChanges();
        expect(pills[3].getAttribute('aria-pressed')).toBe('true');
        expect(
            Array.from(host.querySelectorAll('.card-title')).map(
                (title) => title.textContent
            )
        ).toEqual(['Les Allen', 'Allen Gregory']);
        const ask = fixture.debugElement.query(
            By.directive(SearchWaitStubComponent)
        ).componentInstance as SearchWaitStubComponent;
        expect(ask.results()).toBe(RESULTS.length);
    });

    it('keeps the PC as it is: no phone group, the one mixed grid of four cards, the boxes', () => {
        phone = false;
        const host = render();
        expect(
            fixture.nativeElement.querySelectorAll(
                '[data-test-id^="search-phone-group-"]'
            ).length
        ).toBe(0);
        const grids = host.querySelectorAll('.results-grid');
        expect(grids.length).toBe(1);
        expect(
            Array.from(grids[0].querySelectorAll('.card-title')).map(
                (title) => title.textContent
            )
        ).toEqual([
            'ALLEN TV CLASSIQUES',
            'Allen',
            'Allen Gregory',
            'Les Allen',
        ]);
        expect(host.querySelectorAll('mat-checkbox').length).toBe(4);
        expect(host.querySelector('.search-pills')).toBeNull();

        // Its pictures wait for no letter, nor for the search it starts.
        field.set('allens');
        store.searchResultsTerm.set('allen');
        store.isSearching.set(true);
        fixture.detectChanges();
        store.searchResults.set(
            RESULTS.map((one) => ({ ...one, id: one.id + 10 }))
        );
        fixture.detectChanges();
        expect(pictures()).toBe(4);
        store.isSearching.set(false);
        store.searchResultsTerm.set(null);

        // Its database answers without the lists: nothing to wait for.
        store.isContentInitialized.set(false);
        store.searchResults.set([]);
        fixture.detectChanges();
        expect(fixture.componentInstance.isWaitShown()).toBe(false);

        // The phone lying down has that grid, without a database: it is
        // drawn once every list is read, never moved by each of them.
        TestBed.resetTestingModule();
        database = false;
        render();
        store.isContentInitialized.set(false);
        fixture.detectChanges();
        store.searchContent.mockClear();
        store.contentLoadStateByType.set(listsRead('vod'));
        fixture.detectChanges();
        expect(store.searchContent).not.toHaveBeenCalled();
        store.isContentInitialized.set(true);
        fixture.detectChanges();
        expect(store.searchContent).toHaveBeenCalledTimes(1);
    });
});
