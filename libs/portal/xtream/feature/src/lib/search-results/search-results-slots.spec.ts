import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import {
    ActivatedRoute,
    convertToParamMap,
    NavigationStart,
    Router,
} from '@angular/router';
import {
    TranslateModule,
    TranslatePipe,
    TranslateService,
} from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { SearchLayoutComponent } from '@iptvnator/portal/shared/ui';
import { CATALOG_LIST_SEARCH } from '@iptvnator/portal/shared/util';
import {
    type HiddenTitle,
    hiddenTitleKeysOf,
    SearchFilters,
    XtreamContentItem,
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    EpgPreferencesService,
    LazySnackBar,
    RuntimeCapabilitiesService,
    SettingsStore,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import { CastCrewRowComponent } from '@iptvnator/ui/components';
import { ActorsMet } from '../actor/actors-met';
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
/**
 * `SEARCH_PAUSE_MS`, by its number: longer, the photo and « À la télé » come
 * after the list is read; under the 100 ms of the search journey's typing,
 * they would be asked at each letter.
 */
const TYPING_PAUSE_MS = 150;

jest.mock('../actor/xtream-actor-route.component', () => ({}));

/** Idea 116: who TMDB finds under a name typed. */
const tmdb = {
    isEnabled: signal(true),
    findPeople: jest.fn(),
    askPersonAhead: jest.fn(),
};
const navigate = jest.fn();
const routerEvents = new Subject<NavigationStart>();
/** How the page on screen was reached: `popstate`, a Back. */
let trigger: 'imperative' | 'popstate';
/** Idea 57: the guide's offset, as the Settings say it. */
const epgOffset = signal(0);

class MockXtreamStore {
    readonly playlistId = signal<string | null>('p1');
    readonly currentPlaylist = signal({ id: 'p1' });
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
    readonly hiddenTitleKeys = signal(hiddenTitleKeysOf([]));
    readonly isLoadingContent = signal(false);
    readonly isLoadingCategories = signal(false);
    readonly isImporting = signal(false);
    readonly isContentInitialized = signal(true);

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    updateSearchFilter = jest.fn();
    clearSearchResults = jest.fn(() => this.searchResultsTerm.set(''));
    forgetSearchAnswer = jest.fn();
    searchContent = jest.fn();
    prepareSearch = jest.fn();
    setSelectedContentType = jest.fn();
}

describe('SearchResultsComponent — where the layout puts each part', () => {
    let fixture: ComponentFixture<SearchResultsComponent>;
    /** What is written in the field, ahead of the term searched. */
    const field = signal(TERM);

    beforeEach(() => {
        navigate.mockReset();
        trigger = 'imperative';
        field.set(TERM);
        tmdb.isEnabled.set(true);
        tmdb.findPeople.mockReset().mockResolvedValue([]);
        tmdb.askPersonAhead.mockReset();
        epgOffset.set(0);
    });

    function render(
        foundBefore: string | null = null,
        onPc = true
    ): HTMLElement {
        const params = convertToParamMap({ q: TERM });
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
                        navigate,
                        url: '/workspace/xtreams/p1/search',
                        events: routerEvents,
                        currentNavigation: () => ({ trigger }),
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
                    useValue: { settledDownloads: signal([]) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: onPc },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(false),
                        showLiveSectionTitles: signal(false),
                        resolvedEpgOffsetMinutes: epgOffset,
                    },
                },
                { provide: LazySnackBar, useValue: { open: jest.fn() } },
                { provide: TmdbEnrichmentService, useValue: tmdb },
            ],
        });
        TestBed.overrideComponent(SearchResultsComponent, {
            set: {
                imports: [
                    CastCrewRowComponent,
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
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        store.searchResultsTerm.set(foundBefore);
        fixture = TestBed.createComponent(SearchResultsComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    /** The page left, then opened again on its term: Back. */
    function reopen(): HTMLElement {
        fixture.destroy();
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
            field.set(typed);
            store.searchTerm.set(typed);
            store.isSearching.set(typed.length >= 2);
            fixture.detectChanges();
            return shown(page);
        }

        function answer(
            page: HTMLElement,
            titles: string[],
            nearMatch?: true
        ): string {
            const store = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            store.searchResults.set(
                titles.map(
                    (title, id) =>
                        ({ id, title, type: 'movie', nearMatch }) as never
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
            const people = [...area.querySelectorAll('.person')].map(
                (person) =>
                    `${person.querySelector('.person__name')?.textContent} (${person.querySelector('.person__role')?.textContent})`
            );
            const parts = [
                ...people,
                area.querySelector('[data-test-id="search-near"]') && 'near',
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

            // The lists read meanwhile, the same question runs again: its
            // titles stay, however long that takes.
            answer(page, ['Amélie']);
            const store = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            store.searchContent.mockClear();
            store.isLoadingContent.set(true);
            fixture.detectChanges();
            store.isLoadingContent.set(false);
            fixture.detectChanges();
            expect(store.searchContent).toHaveBeenCalledTimes(1);
            type(page, 'amelie');
            jest.advanceTimersByTime(SEARCH_HOLD_MS * 2);
            fixture.detectChanges();
            expect(shown(page)).toBe('1 cards for « amelie »');

            // Another letter then is a question of its own, held as long.
            type(page, 'amelie p');
            jest.advanceTimersByTime(SEARCH_HOLD_MS - 1);
            fixture.detectChanges();
            expect(shown(page)).toBe('1 cards for « amelie »');
            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(shown(page)).toBe('spinner for « amelie p »');
        });

        // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: each letter stops the search
        // before it there. Counted from the first one, the spinner would
        // come in the middle of a name.
        it('off the PC, waits from the last letter, and its spinner stays until the answer', () => {
            const page = render(null, false);
            type(page, 'ame');
            answer(page, ['Amélie']);
            for (const typed of ['amel', 'ameli']) {
                type(page, typed);
                jest.advanceTimersByTime(SEARCH_HOLD_MS - 1);
                fixture.detectChanges();
                expect(shown(page)).toBe('1 cards for « ame »');
            }
            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(shown(page)).toBe('spinner for « ameli »');
            expect(type(page, 'amelie')).toBe('spinner for « amelie »');

            // The next search holds again.
            answer(page, ['Amélie']);
            expect(type(page, 'amelie p')).toBe('1 cards for « amelie »');
        });

        // Idea 116: « tu tapes « Jason Statham » : sa photo sort en haut des
        // résultats, et un clic ouvre sa fiche, avec ses films qui sont chez
        // toi ».
        describe('whoever’s name is typed', () => {
            const STATHAM = {
                id: 976,
                name: 'Jason Statham',
                profile_path: '/jason.jpg',
                popularity: 10.3,
                known_for: [{ id: 107, title: 'Snatch', vote_count: 10623 }],
            };
            const HIM = 'Jason Statham (Snatch)';

            /** The typing pauses for `ms`; TMDB answers at once. */
            async function pause(page: HTMLElement, ms = TYPING_PAUSE_MS) {
                await jest.advanceTimersByTimeAsync(ms);
                fixture.detectChanges();
                return shown(page);
            }

            /** The page opened, its own term asked, then `typed` answered. */
            async function search(typed: string, titles: string[]) {
                const page = render();
                await pause(page, 0);
                tmdb.findPeople.mockClear().mockResolvedValue([STATHAM]);
                type(page, typed);
                answer(page, titles);
                return page;
            }

            it('shows their photo above the titles once the typing pauses, never « Aucun résultat », and opens their page', async () => {
                const page = await search('jason stath', []);
                expect(shown(page)).toBe(
                    'nothing found + alert for « jason stath »'
                );
                type(page, 'jason statham');
                answer(page, []);
                await pause(page, TYPING_PAUSE_MS - 1);
                expect(tmdb.findPeople).not.toHaveBeenCalled();
                expect(await pause(page, 1)).toBe(
                    `${HIM} + 0 cards for « jason statham »`
                );
                expect(tmdb.findPeople.mock.calls).toEqual([['jason statham']]);
                const row = page.querySelector(
                    '[data-test-id="search-people"]'
                ) as Element;
                expect(row.querySelector('h3')?.textContent).toContain(
                    'PORTALS.SEARCH_VIEW.GROUP_PEOPLE'
                );
                expect(row.querySelector('img')?.src).toBe(
                    'https://image.tmdb.org/t/p/w185/jason.jpg'
                );
                expect(
                    row.compareDocumentPosition(
                        page.querySelector('.results-grid') as Element
                    ) & Node.DOCUMENT_POSITION_FOLLOWING
                ).toBeTruthy();

                const him = row.querySelector('.person') as HTMLElement;
                him.dispatchEvent(
                    Object.assign(new Event('pointerdown'), {
                        button: 0,
                        isPrimary: true,
                    })
                );
                expect(tmdb.askPersonAhead).toHaveBeenCalledWith(976);
                him.click();
                expect(navigate).toHaveBeenCalledWith([
                    '/workspace/xtreams',
                    'p1',
                    'actor',
                    976,
                ]);
                // 5-ACTEUR-PAGE-VIDE-ATTEND-INTERNET-F6: they go with the click.
                expect(TestBed.inject(ActorsMet).known(976)).toEqual({
                    name: 'Jason Statham',
                    photoUrl: 'https://image.tmdb.org/t/p/w185/jason.jpg',
                });
            });

            // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: each letter is searched there
            // too, and a thumb takes longer than that pause between two.
            it('off the PC, asks for them once no letter follows', async () => {
                const page = render(null, false);
                await pause(page, 0);
                tmdb.findPeople.mockClear().mockResolvedValue([STATHAM]);
                for (const typed of ['j', 'jo', 'jon', 'jon h']) {
                    type(page, typed);
                    await pause(page, 299);
                }
                expect(tmdb.findPeople).not.toHaveBeenCalled();
                await pause(page, 1);
                await pause(page, 0);
                expect(tmdb.findPeople.mock.calls).toEqual([['jon h']]);

                // A word pasted is whole: the pause alone, as on the PC.
                type(page, 'jason statham');
                answer(page, []);
                await pause(page, TYPING_PAUSE_MS - 1);
                expect(tmdb.findPeople).toHaveBeenCalledTimes(1);
                expect(await pause(page, 1)).toBe(
                    `${HIM} + 0 cards for « jason statham »`
                );
                expect(tmdb.findPeople).toHaveBeenCalledTimes(2);

                // A phone too slow is given the name once the typing pauses:
                // it has waited enough then, and the name before is not asked.
                field.set('jason statha');
                fixture.detectChanges();
                await pause(page, 299);
                type(page, 'jason statha');
                expect(tmdb.findPeople).toHaveBeenCalledTimes(2);
                await pause(page, 1);
                await pause(page, 0);
                expect(tmdb.findPeople).toHaveBeenCalledTimes(3);
                expect(tmdb.findPeople).toHaveBeenLastCalledWith(
                    'jason statha'
                );
            });

            it('keeps them from letter to letter, and lets them go with their name, without asking', async () => {
                const page = await search('jason statham', ['Jason Bourne']);
                await pause(page);
                tmdb.findPeople.mockClear();

                expect(type(page, 'jason stat')).toBe(
                    `${HIM} + 1 cards for « jason statham »`
                );
                expect(answer(page, ['Jason Bourne'])).toBe(
                    `${HIM} + 1 cards for « jason stat »`
                );
                type(page, 'avatar');
                expect(answer(page, ['Avatar'])).toBe('1 cards for « avatar »');
                expect(tmdb.findPeople).not.toHaveBeenCalled();
            });

            it('asks the page’s own term at once, or once TMDB is there: Back from their page finds them there', async () => {
                // A phone whose PC has not lent its TMDB yet.
                tmdb.isEnabled.set(false);
                const page = render();
                await pause(page);
                expect(tmdb.findPeople).not.toHaveBeenCalled();
                tmdb.isEnabled.set(true);
                fixture.detectChanges();
                await pause(page, 0);
                expect(tmdb.findPeople.mock.calls).toEqual([[TERM]]);
            });

            // 5-RECHERCHE-REVENUE-TELE-ET-PHOTO-TARD-F3: come after the list,
            // the photo pushed it down.
            it('has them from the first image when the page opens again on their name, TMDB’s next answer the last word', async () => {
                const KNOWN = { ...STATHAM, name: 'Zorglub Introuvable' };
                const THEM = `Zorglub Introuvable (Snatch) + 1 cards for « ${TERM} »`;
                tmdb.findPeople.mockResolvedValue([KNOWN]);
                const page = render();
                answer(page, ['Le film']);
                expect(await pause(page, 0)).toBe(THEM);

                tmdb.findPeople.mockResolvedValue([]);
                const back = reopen();
                expect(shown(back)).toBe(THEM);
                // Another name is asked before anyone is shown.
                type(back, 'zorglub introuv');
                expect(answer(back, ['Le film'])).toBe(
                    '1 cards for « zorglub introuv »'
                );
                type(back, TERM);
                expect(answer(back, ['Le film'])).toBe(THEM);
                expect(await pause(back)).toBe(`1 cards for « ${TERM} »`);

                // TMDB turned off since: nobody.
                tmdb.findPeople.mockResolvedValue([KNOWN]);
                await pause(reopen(), 0);
                tmdb.isEnabled.set(false);
                expect(shown(reopen())).toBe(`1 cards for « ${TERM} »`);
            });

            it('never pushes a list already scrolled', async () => {
                const page = await search('jason statham', ['A', 'B']);
                Object.defineProperty(
                    page.querySelector('.results-container'),
                    'scrollTop',
                    { value: 400 }
                );
                expect(await pause(page)).toBe('2 cards for « jason statham »');
                expect(tmdb.findPeople).toHaveBeenCalledTimes(1);
            });

            it('asks for nobody among the channels alone, and leaves the search as it is when TMDB fails', async () => {
                const page = await search('jason statham', ['A']);
                tmdb.findPeople.mockRejectedValue(new Error('offline'));
                expect(await pause(page)).toBe('1 cards for « jason statham »');

                tmdb.findPeople.mockClear().mockResolvedValue([STATHAM]);
                const store = TestBed.inject(
                    XtreamStore
                ) as unknown as MockXtreamStore;
                store.searchFilters.set({
                    live: true,
                    movie: false,
                    series: false,
                });
                type(page, 'jason stat');
                answer(page, []);
                expect(await pause(page)).toBe(
                    'nothing found + alert for « jason stat »'
                );
                expect(tmdb.findPeople).not.toHaveBeenCalled();
            });
        });

        // Idea 57: « tu tapes « Koh-Lanta » dans la Recherche : en plus des
        // films et des séries, « À la télé », avec la chaîne et l'heure. Un
        // clic lance la chaîne si c'est en cours, sinon ouvre l'émission dans
        // le Guide ».
        describe('a programme’s name is typed', () => {
            const dbSearchProgrammes = jest.fn();
            const at = (day: number, hour: number, minute = 0) =>
                new Date(2026, 11, day, hour, minute).toISOString();
            /** Wednesday 23 December 2026, half past eight in the evening. */
            const NOW = Date.parse(at(23, 20, 30));
            const programme = (
                title: string,
                start: string,
                stop: string,
                ...channels: string[]
            ) => ({
                title,
                description: 'Le conseil.',
                start,
                stop,
                channels: channels.map((name, index) => ({
                    xtreamId: 41 + index,
                    categoryId: 7,
                    title: name,
                    posterUrl: null,
                })),
            });
            const ON_NOW = programme(
                'Koh-Lanta',
                at(23, 20),
                at(23, 22, 5),
                'TF1 HEVC',
                'TF1 HD'
            );
            const TOMORROW = programme(
                'Koh-Lanta : le choc',
                at(24, 20, 55),
                at(24, 23),
                'W9'
            );

            beforeEach(() => {
                jest.setSystemTime(NOW);
                dbSearchProgrammes
                    .mockReset()
                    .mockResolvedValue([ON_NOW, TOMORROW]);
                Object.defineProperty(window, 'electron', {
                    configurable: true,
                    value: { dbSearchProgrammes },
                });
            });
            afterEach(() => {
                Reflect.deleteProperty(window, 'electron');
            });

            function open(foundBefore?: string): HTMLElement {
                const page = render(foundBefore);
                const translate = TestBed.inject(TranslateService);
                translate.setTranslation('fr', {
                    PORTALS: {
                        SEARCH_VIEW: {
                            GROUP_TV: 'À la télé',
                            TV_NOW: '{{channel}}, jusqu’à {{time}}',
                            TV_TODAY: '{{channel}}, aujourd’hui à {{time}}',
                            TV_TOMORROW: '{{channel}}, demain à {{time}}',
                            TV_DAY: '{{channel}}, {{day}} à {{time}}',
                        },
                    },
                });
                translate.use('fr');
                return page;
            }

            /** The typing pauses for `ms`; what « À la télé » then says. */
            async function pause(page: HTMLElement, ms = TYPING_PAUSE_MS) {
                await jest.advanceTimersByTimeAsync(ms);
                fixture.detectChanges();
                return onTv(page);
            }

            const group = (page: HTMLElement) =>
                page.querySelector('[data-test-id="search-group-tv"]');
            const rowsOf = (page: HTMLElement) => [
                ...(group(page)?.querySelectorAll('button') ?? []),
            ];
            const onTv = (page: HTMLElement) =>
                rowsOf(page).map((row) =>
                    [...row.children].map((part) => part.textContent).join(': ')
                );
            const KOH_LANTA = [
                'Koh-Lanta: TF1 HD, jusqu’à 22:05',
                'Koh-Lanta : le choc: W9, demain à 20:55',
            ];

            it('says its channel and its hour under everything once the typing pauses, « Me prévenir » still there', async () => {
                const page = open();
                type(page, 'koh');
                answer(page, []);
                await pause(page, TYPING_PAUSE_MS - 1);
                expect(dbSearchProgrammes).not.toHaveBeenCalled();
                expect(await pause(page, 1)).toEqual(KOH_LANTA);
                expect(dbSearchProgrammes.mock.calls).toEqual([
                    [
                        {
                            playlistId: 'p1',
                            term: 'koh',
                            nowMs: NOW + TYPING_PAUSE_MS,
                            excludeHidden: false,
                        },
                    ],
                ]);
                expect(shown(page)).toBe('alert + 0 cards for « koh »');
                expect(group(page)?.querySelector('h2')?.textContent).toContain(
                    'À la télé'
                );
                expect(
                    page.querySelector('app-search-wait')
                        ?.previousElementSibling
                ).toBe(group(page));
                // The group is on screen: nothing to go down to.
                expect(
                    page.querySelector('[data-test-id="search-on-tv"]')
                ).toBeNull();

                // Then never at each letter, and never before the titles: once
                // they answer, at once when the typing has paused meanwhile.
                type(page, 'koh lanta');
                await pause(page);
                expect(dbSearchProgrammes).toHaveBeenCalledTimes(1);
                answer(page, []);
                expect(await pause(page, 0)).toEqual(KOH_LANTA);
                expect(dbSearchProgrammes).toHaveBeenCalledTimes(2);

                // 5-RECHERCHE-TELE-ATTENTE-APRES-LES-TITRES-F6: the pause runs
                // from the last letter. Counted from the titles' answer, the
                // group came after their time and then the pause.
                type(page, 'koh');
                answer(page, []);
                await pause(page, TYPING_PAUSE_MS - 1);
                type(page, 'koh l');
                await pause(page, 100);
                answer(page, []);
                await pause(page, TYPING_PAUSE_MS - 101);
                expect(dbSearchProgrammes).toHaveBeenCalledTimes(2);
                expect(await pause(page, 1)).toEqual(KOH_LANTA);
                expect(dbSearchProgrammes).toHaveBeenCalledTimes(3);

                // An answer come after the next letters' is no longer theirs.
                let late: (hits: unknown[]) => void = () => undefined;
                dbSearchProgrammes.mockReturnValueOnce(
                    new Promise((done) => (late = done))
                );
                type(page, 'koh');
                answer(page, []);
                await pause(page);
                type(page, 'koh lanta');
                answer(page, []);
                await pause(page);
                late([]);
                expect(await pause(page, 0)).toEqual(KOH_LANTA);

                // Idea 115: beside them, titles only near the term. The guide
                // has the very one: « Rien d'exact » would be wrong.
                answer(page, ['Koh-Lantern'], true);
                expect(onTv(page)).toEqual(KOH_LANTA);
                expect(
                    page
                        .querySelector('[data-test-id="search-near"]')
                        ?.textContent?.trim()
                ).toBe('PORTALS.SEARCH_VIEW.NEAR_TITLES_TOO');

                // DEFAUT-RECHERCHE-EMISSION-FINIE-F3: left open, nothing typed
                // and nothing asked, the rows follow the hour.
                dbSearchProgrammes.mockClear();
                const until = (date: string) => Date.parse(date) - Date.now();
                expect(await pause(page, until(at(23, 22, 5)) - 1)).toEqual(
                    KOH_LANTA
                );
                expect(await pause(page, 1)).toEqual([KOH_LANTA[1]]);
                expect(await pause(page, until(at(24, 0)))).toEqual([
                    'Koh-Lanta : le choc: W9, aujourd’hui à 20:55',
                ]);
                expect(await pause(page, until(at(24, 20, 55)))).toEqual([
                    'Koh-Lanta : le choc: W9, jusqu’à 23:00',
                ]);
                expect(await pause(page, until(at(24, 23)))).toEqual([]);
                expect(dbSearchProgrammes).not.toHaveBeenCalled();
            });

            it('opens on no channel hidden by hand where « Sans ce que tu as caché » is ticked (C704 A)', async () => {
                const page = open(TERM);
                const hiding = TestBed.inject(XtreamHiddenTitlesService);
                type(page, 'koh');
                answer(page, []);
                expect(await pause(page)).toEqual(KOH_LANTA);
                const hiddenOnes = ['TF1 FHD', 'W9'].map((name) =>
                    hiding.hide('live', name)
                );
                try {
                    // Unticked, the search answers all that is typed.
                    fixture.detectChanges();
                    expect(onTv(page)).toEqual(KOH_LANTA);
                    fixture.componentInstance.excludeHidden.set(true);
                    fixture.detectChanges();
                    expect(await pause(page)).toEqual([]);
                    hiding.unhide(hiddenOnes[1] as HiddenTitle);
                    fixture.detectChanges();
                    expect(onTv(page)).toEqual([KOH_LANTA[1]]);
                } finally {
                    hiding.unhideAll('live');
                }
            });

            it('reads the guide at once when the page opens on what was found before: Back from the channel finds the group there', async () => {
                const page = open(TERM);
                await pause(page, 0);
                expect(dbSearchProgrammes.mock.calls).toEqual([
                    [expect.objectContaining({ term: TERM })],
                ]);
                // Once: the same term typed again waits as any other.
                type(page, 'koh');
                type(page, TERM);
                answer(page, []);
                await pause(page, TYPING_PAUSE_MS - 1);
                expect(dbSearchProgrammes).toHaveBeenCalledTimes(1);
                await pause(page, 1);
                expect(dbSearchProgrammes).toHaveBeenCalledTimes(2);
            });

            // 5-RECHERCHE-REVENUE-TELE-ET-PHOTO-TARD-F3: « Aucun résultat »
            // showed first, until the guide was read again.
            it('is there from the first image when the page opens again on its term, the guide’s next answer the last word', async () => {
                const SAID = ['Zorglub introuvable: TF1, jusqu’à 22:05'];
                const hit = programme(
                    'Zorglub introuvable',
                    at(23, 20),
                    at(23, 22, 5),
                    'TF1'
                );
                dbSearchProgrammes.mockResolvedValue([hit]);
                const page = open(TERM);
                expect(await pause(page, 0)).toEqual(SAID);

                dbSearchProgrammes.mockRejectedValue(new Error('locked'));
                const back = reopen();
                expect(onTv(back)).toEqual(SAID);
                expect(shown(back)).toBe(`alert + 0 cards for « ${TERM} »`);
                expect(await pause(back, 0)).toEqual(SAID);

                // Never for another search: a term, an account, what he hid.
                type(back, 'zorglub');
                answer(back, []);
                expect(onTv(back)).toEqual([]);
                type(back, TERM);
                expect(onTv(back)).toEqual([]);
                answer(back, []);
                expect(onTv(back)).toEqual(SAID);
                fixture.componentInstance.excludeHidden.set(true);
                fixture.detectChanges();
                expect(onTv(back)).toEqual([]);
                const store = TestBed.inject(
                    XtreamStore
                ) as unknown as MockXtreamStore;
                store.playlistId.set('p2');
                expect(onTv(reopen())).toEqual([]);
                store.playlistId.set('p1');
                expect(onTv(reopen())).toEqual(SAID);

                // Over since, gone from the guide, or no guide any more.
                jest.setSystemTime(Date.parse(at(23, 22, 6)));
                expect(onTv(reopen())).toEqual([]);
                jest.setSystemTime(NOW);
                TestBed.inject(EpgPreferencesService).beginLoad();
                expect(onTv(reopen())).toEqual([]);
            });

            it('goes at the next answer of the guide that no longer has it', async () => {
                dbSearchProgrammes.mockResolvedValue([
                    programme(TERM, at(23, 20), at(23, 22, 5), 'TF1'),
                ]);
                await pause(open(TERM), 0);
                dbSearchProgrammes.mockResolvedValue([]);
                const back = reopen();
                expect(onTv(back)).toHaveLength(1);
                expect(await pause(back, 0)).toEqual([]);
                expect(onTv(reopen())).toEqual([]);
            });

            it('keeps from letter to letter what still holds the term, and asks again without what he hid', async () => {
                const page = open();
                type(page, 'koh');
                answer(page, []);
                await pause(page);
                expect(type(page, 'koh ch')).toContain('koh');
                expect(onTv(page)).toEqual([KOH_LANTA[1]]);
                type(page, 'avatar');
                expect(onTv(page)).toEqual([]);

                type(page, 'koh');
                answer(page, []);
                await pause(page);
                dbSearchProgrammes.mockClear();
                fixture.componentInstance.excludeHidden.set(true);
                fixture.detectChanges();
                // Its titles are asked again too, and go first.
                await pause(page, TYPING_PAUSE_MS - 1);
                expect(dbSearchProgrammes).not.toHaveBeenCalled();
                await pause(page, 1);
                expect(dbSearchProgrammes).toHaveBeenLastCalledWith(
                    expect.objectContaining({
                        term: 'koh',
                        excludeHidden: true,
                    })
                );

                // « TV en direct » unticked, or two letters: a channel's.
                dbSearchProgrammes.mockClear();
                type(page, 'M6');
                answer(page, []);
                expect(await pause(page)).toEqual([]);
                const store = TestBed.inject(
                    XtreamStore
                ) as unknown as MockXtreamStore;
                store.searchFilters.set({
                    live: false,
                    movie: true,
                    series: true,
                });
                type(page, 'koh');
                answer(page, []);
                expect(await pause(page)).toEqual([]);
                expect(dbSearchProgrammes).not.toHaveBeenCalled();
            });

            it('plays its channel, not in HEVC when another shows it, and names a programme to come for the guide', async () => {
                const page = open();
                type(page, 'koh');
                answer(page, []);
                await pause(page);
                const [now, tomorrow] = rowsOf(page);
                now.click();
                tomorrow.click();

                const arrivals = navigate.mock.calls.map(
                    ([link, { state }]) => ({ link, state })
                );
                expect(arrivals).toEqual([
                    {
                        link: expect.arrayContaining(['p1', 'live']),
                        state: expect.objectContaining({
                            openXtreamLiveItemId: 42,
                            openXtreamLivePlaylistId: 'p1',
                        }),
                    },
                    {
                        link: expect.arrayContaining(['p1', 'live']),
                        state: expect.objectContaining({
                            openXtreamLiveItemId: 41,
                            openXtreamLiveProgramme: {
                                title: 'Koh-Lanta : le choc',
                                desc: 'Le conseil.',
                                start: at(24, 20, 55),
                                stop: at(24, 23),
                                channel: 'W9',
                                category: null,
                            },
                        }),
                    },
                ]);
                expect(arrivals[0].state).not.toHaveProperty(
                    'openXtreamLiveProgramme'
                );
                const store = TestBed.inject(XtreamStore);
                expect(store.setSelectedContentType).toHaveBeenCalledWith(
                    'live'
                );
            });

            it('reads the hours at the guide’s offset', async () => {
                epgOffset.set(60);
                dbSearchProgrammes.mockResolvedValue([
                    // Over an hour later than the guide says it.
                    programme('Koh A', at(23, 19), at(23, 20), 'TF1'),
                    programme('Koh B', at(23, 20), at(23, 21), 'TF1'),
                    programme('Koh C', at(24, 23, 30), at(25, 1), 'TF1'),
                ]);
                const page = open();
                type(page, 'koh');
                answer(page, []);
                expect(await pause(page)).toEqual([
                    'Koh A: TF1, jusqu’à 21:00',
                    'Koh B: TF1, aujourd’hui à 21:00',
                    'Koh C: TF1, vendredi 25 décembre à 00:30',
                ]);
                expect(dbSearchProgrammes).toHaveBeenCalledWith(
                    expect.objectContaining({
                        nowMs: NOW + TYPING_PAUSE_MS - 3_600_000,
                    })
                );
            });

            it('goes down to the group past every title, from beside the types', async () => {
                const page = open();
                // As tall as its titles: no more of them drawn by themselves.
                Object.defineProperty(
                    page.querySelector('.results-container'),
                    'scrollHeight',
                    { value: 9000 }
                );
                type(page, 'koh');
                answer(
                    page,
                    Array.from({ length: 90 }, (_, n) => `Koh ${n}`)
                );
                await pause(page);
                expect(shown(page)).toBe('60 cards for « koh »');
                const scrollIntoView = jest.fn();
                (group(page) as Element).scrollIntoView = scrollIntoView;
                const down = page.querySelector(
                    '.type-filters [data-test-id="search-on-tv"]'
                ) as HTMLElement;
                expect(down.textContent?.trim()).toBe('À la télé (2)');
                down.click();
                fixture.detectChanges();
                expect(shown(page)).toBe('90 cards for « koh »');
                expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
                expect(document.activeElement).toBe(rowsOf(page)[0]);
            });

            it('leaves the search as it is when the guide fails, or is turned off', async () => {
                const page = open();
                dbSearchProgrammes.mockRejectedValue(new Error('locked'));
                type(page, 'koh');
                answer(page, []);
                expect(await pause(page)).toEqual([]);
                expect(shown(page)).toBe('nothing found + alert for « koh »');

                dbSearchProgrammes.mockClear();
                TestBed.inject(EpgPreferencesService).beginLoad();
                type(page, 'koh lanta');
                answer(page, []);
                expect(await pause(page)).toEqual([]);
                expect(dbSearchProgrammes).not.toHaveBeenCalled();
            });
        });

        // Idea 115: « tu tapes « intersteler » […] et le bon film sort, sous
        // « Rien d'exact, peut-être : » ».
        it('says when the titles are only near the term, and still offers « Me prévenir »', () => {
            const page = render();
            type(page, 'intersteler');
            expect(answer(page, ['Interstellar'], true)).toBe(
                'near + alert + 1 cards for « intersteler »'
            );
            const phrase = page.querySelector(
                '[data-test-id="search-near"]'
            ) as Element;
            expect(phrase.textContent?.trim()).toBe(
                'PORTALS.SEARCH_VIEW.NEAR_TITLES'
            );
            expect(
                phrase.compareDocumentPosition(
                    page.querySelector('.results-grid') as Element
                ) & Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy();
            // « 1 résultat trouvé » would say it is the one.
            expect(page.querySelector('.results-count')).toBeNull();

            type(page, 'interstell');
            expect(answer(page, ['Interstellar'])).toBe(
                '1 cards for « interstell »'
            );
            expect(page.querySelector('.results-count')).not.toBeNull();
        });

        it('asks for them only once the whole catalog is there: the very title may still come', () => {
            const page = render();
            const store = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            const asked = () =>
                store.searchContent.mock.calls.map(([{ nearly }]) => nearly);
            expect(asked().at(-1)).toBe(true);
            store.searchContent.mockClear();
            store.isImporting.set(true);
            type(page, 'intersteler');
            store.isImporting.set(false);
            fixture.detectChanges();
            expect(asked()).toEqual([false, true]);
        });

        // DEFAUT-RECHERCHE-PLACE: Back from a sheet drew the first 60 titles
        // again, wherever the page was left: its place was not there yet.
        it('opens on a Back with the titles it takes down to where it was left, and no more', () => {
            // Ten titles a row, each 300 px high, in a page of 900.
            let scrollTop = 0;
            const mocks = [
                jest
                    .spyOn(Element.prototype, 'scrollHeight', 'get')
                    .mockReturnValue(99_000),
                jest
                    .spyOn(Element.prototype, 'getBoundingClientRect')
                    .mockImplementation(function (this: Element) {
                        const row = this.matches('.results-grid > *')
                            ? [...(this.parentElement?.children ?? [])].indexOf(
                                  this
                              ) / 10
                            : null;
                        const top =
                            row === null
                                ? 0
                                : Math.floor(row) * 300 - scrollTop;
                        const height = row === null ? 900 : 300;
                        return { top, bottom: top + height } as DOMRect;
                    }),
            ];
            const titles = Array.from({ length: 400 }, (_, n) => `Film ${n}`);
            const cards = (count: number) => `${count} cards for « ${TERM} »`;
            const leaveAt = (top: number) => {
                scrollTop = top;
                routerEvents.next(new NavigationStart(2, '/sheet'));
            };
            try {
                const page = render();
                // The box the shell's memory puts back, by its name.
                expect(
                    page
                        .querySelector('.results-container')
                        ?.getAttribute('data-workspace-scroll-key')
                ).toBe('search-results');
                expect(answer(page, titles)).toBe(cards(60));
                for (let i = 0; i < 3; i++)
                    fixture.componentInstance.onResultsNearEnd();
                fixture.detectChanges();
                expect(shown(page)).toBe(cards(240));

                leaveAt(2000);
                trigger = 'popstate';
                const back = reopen();
                expect(shown(back)).toBe(cards(120));
                // The same search, read again behind it, changes nothing.
                expect(answer(back, titles)).toBe(cards(120));

                // Left at its top, then a new visit: the first 60.
                leaveAt(0);
                expect(shown(reopen())).toBe(cards(60));
                fixture.componentInstance.onResultsNearEnd();
                leaveAt(2000);
                trigger = 'imperative';
                expect(shown(reopen())).toBe(cards(60));
            } finally {
                mocks.forEach((mock) => mock.mockRestore());
            }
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
