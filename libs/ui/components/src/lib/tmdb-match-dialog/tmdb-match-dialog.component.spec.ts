import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import { Injector } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Language } from '@iptvnator/shared/interfaces';
import {
    TmdbApiService,
    TmdbRuntimeService,
    TmdbEnrichmentService,
    type TmdbMatchChoice,
    type TmdbMatchContext,
    type TmdbSearchResult,
} from '@iptvnator/services';
import { TmdbMatchDialogComponent } from './tmdb-match-dialog.component';
import { askTmdbTitlesAhead, forgetTmdbTitles } from './tmdb-match-titles';
import { forgetTmdbMakers } from './tmdb-match-makers';

describe('TmdbMatchDialogComponent', () => {
    const result: TmdbSearchResult = {
        id: 900001,
        name: 'Синтетический сериал Альфа',
        original_name: 'Synthetic Series Alpha',
        first_air_date: '2026-01-02',
        origin_country: ['DE', 'CA'],
    };
    let data: TmdbMatchContext;
    let previous: TmdbMatchChoice | null;
    let enabled: boolean;
    let search: jest.Mock;
    let searchMovie: jest.Mock;
    let makers: jest.Mock;
    let details: jest.Mock;
    let save: jest.Mock;
    let close: jest.Mock;
    let fixture: ComponentFixture<TmdbMatchDialogComponent> | undefined;
    const realObserver = (globalThis as { IntersectionObserver?: unknown })
        .IntersectionObserver;

    beforeEach(async () => {
        data = {
            title: 'Синтетический сериал Альфа (8 серий)',
            identity: {
                provider: 'stalker',
                playlistId: 'synthetic-source',
                mediaType: 'tv',
                itemId: '42',
            },
        };
        previous = null;
        enabled = true;
        fixture = undefined;
        search = jest.fn().mockResolvedValue([result]);
        searchMovie = jest.fn().mockResolvedValue([]);
        makers = jest
            .fn()
            .mockResolvedValue(['Vince Gilligan', 'Peter Gould', 'Third']);
        details = jest.fn().mockResolvedValue(result);
        save = jest.fn().mockResolvedValue(undefined);
        close = jest.fn();
        await TestBed.configureTestingModule({
            imports: [TmdbMatchDialogComponent, TranslateModule.forRoot()],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: data },
                {
                    provide: MatDialogRef,
                    useValue: { close, disableClose: false },
                },
                {
                    provide: TmdbMatchService,
                    useValue: { read: () => previous, save },
                },
                {
                    provide: TmdbApiService,
                    useValue: {
                        searchTv: search,
                        searchMovie,
                        getMakers: makers,
                    },
                },
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled,
                        appLanguage: () => 'en',
                        apiKey: () => 'fixture-key',
                    },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { getDetailsForMatch: details },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            TMDB_MATCH: {
                CURRENT_MANUAL: 'Manually selected',
                CURRENT_RESULT: 'Currently used',
                MODE_AUTO: 'Automatic',
                MODE_MANUAL: 'Choose in TMDB',
                MODE_PROVIDER: 'Provider data',
                EMPTY: 'No titles found',
                EMPTY_HELP: 'Try the original title',
                SEARCH_HINT: 'Enter at least two characters',
                SEARCH_ERROR: 'Search unavailable',
                SAVE_ERROR: 'Not saved',
                AUTO_HELP: 'Aurora finds it',
                PROVIDER_HELP: 'As the provider sends it',
                CHOOSE: 'Choose',
                CHOSEN: 'Chosen',
                RETRY: 'Retry',
                CANCEL: 'Cancel',
                SAVE: 'Save',
                CREATED_BY: 'Created by {{names}}',
                DIRECTED_BY: 'Directed by {{names}}',
            },
        });
        translate.use('en');
    });

    afterEach(() => {
        fixture?.destroy();
        jest.useRealTimers();
        forgetTmdbMakers();
        forgetTmdbTitles();
        (
            globalThis as { IntersectionObserver?: unknown }
        ).IntersectionObserver = realObserver;
    });

    async function create() {
        fixture = TestBed.createComponent(TmdbMatchDialogComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        return fixture;
    }

    it('renders identifying facts and saves only the explicitly selected result', async () => {
        const view = await create();
        const component = view.componentInstance;
        expect(search).toHaveBeenCalledWith(
            'Синтетический сериал Альфа',
            null,
            'ru-RU',
            'fixture-key'
        );
        expect(searchMovie).not.toHaveBeenCalled();
        const row = view.nativeElement.querySelector(
            '.match-result'
        ) as HTMLButtonElement;
        expect(row.textContent).toContain('Synthetic Series Alpha');
        expect(row.textContent).toContain('2026 · Germany · Canada');
        expect(row.getAttribute('aria-pressed')).toBe('false');
        await component.save();
        expect(save).not.toHaveBeenCalled();
        row.click();
        view.detectChanges();
        expect(row.getAttribute('aria-pressed')).toBe('true');
        // Asked as it is chosen, and checked again by « Save ».
        expect(details.mock.calls).toEqual([['tv', result.id]]);
        await component.save();
        expect(details).toHaveBeenCalledTimes(2);
        expect(details).toHaveBeenLastCalledWith('tv', result.id);
        expect(save).toHaveBeenCalledWith(data.identity, {
            mode: 'manual',
            tmdbId: result.id,
            title: result.name,
        });
        expect(close).toHaveBeenCalledWith(true);
    });

    it('offers « Choose » on every title, « Chosen » on the one taken', async () => {
        search.mockResolvedValue([result, { id: 900002, name: 'Other' }]);
        const view = await create();
        const marks = () =>
            Array.from(
                view.nativeElement.querySelectorAll(
                    '.match-choose'
                ) as NodeListOf<HTMLElement>
            );
        const words = () => marks().map((mark) => mark.textContent?.trim());
        expect(words()).toEqual(['Choose', 'Choose']);
        marks()[1].click();
        view.detectChanges();
        expect(words()).toEqual(['Choose', 'Chosen']);
        expect(save).not.toHaveBeenCalled();
    });

    it('says in a sentence what « Automatic » and the provider’s data do', async () => {
        const view = await create();
        const said = () =>
            view.nativeElement.querySelector('.match-panel').textContent.trim();
        view.componentInstance.setMode('auto');
        view.detectChanges();
        expect(said()).toBe('Aurora finds it');
        view.componentInstance.setMode('provider');
        view.detectChanges();
        expect(said()).toBe('As the provider sends it');
    });

    it('asks for two letters without saying what to do about no result', async () => {
        search.mockResolvedValue([]);
        const view = await create();
        expect(
            view.nativeElement.querySelector('.match-empty').textContent
        ).toContain('No titles found');
        view.componentInstance.setQuery('a');
        view.detectChanges();
        expect(
            view.nativeElement.querySelector('.match-empty').textContent.trim()
        ).toBe('Enter at least two characters');
    });

    it('says a failed search where the titles go, a failed save under them', async () => {
        enabled = false;
        const view = await create();
        const alert = () => {
            const said = view.nativeElement.querySelectorAll('[role="alert"]');
            expect(said).toHaveLength(1);
            return said[0] as HTMLElement;
        };
        expect(alert().closest('.match-results')).not.toBeNull();

        enabled = true;
        await view.componentInstance.search();
        view.componentInstance.select(result);
        save.mockRejectedValueOnce(new Error('full'));
        await view.componentInstance.save();
        view.detectChanges();
        expect(alert().textContent).toContain('Not saved');
        expect(alert().closest('.match-panel')).toBeNull();
        expect(
            view.nativeElement.querySelectorAll('.match-result')
        ).toHaveLength(1);
    });

    // C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
    // suivent »): kept under the list name, the choice is every copy's — the
    // dialog says so, and only then; it saves the identity with that name.
    it('says the choice is every copy’s only when the sheet gave its list name', async () => {
        TestBed.inject(TranslateService).setTranslation(
            'en',
            { TMDB_MATCH: { SCOPE_ALL_COPIES: 'Every copy' } },
            true
        );
        let view = await create();
        expect(view.nativeElement.querySelector('.match-scope')).toBeNull();
        view.destroy();

        data.identity.title = 'RU - Синтетический сериал Альфа (2026)';
        view = await create();
        expect(
            view.nativeElement
                .querySelector('.match-scope')
                ?.textContent?.trim()
        ).toBe('Every copy');
        view.componentInstance.setMode('provider');
        await view.componentInstance.save();
        expect(save).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'RU - Синтетический сериал Альфа (2026)',
            }),
            { mode: 'provider' }
        );
    });

    it('searches movies and renders original-title, language and missing-title fallbacks', async () => {
        data.title = 'Synthetic Movie Alpha (2024)';
        data.identity.mediaType = 'movie';
        data.tmdbId = 900101;
        searchMovie.mockResolvedValue([
            {
                id: 900101,
                title: 'Synthetic Movie Alpha',
                original_title: 'Titre synthétique Alpha',
                release_date: '2024-02-03',
                original_language: 'fr',
                poster_path: '/synthetic-alpha.jpg',
            },
            { id: 900102, original_title: 'Synthetic fallback title' },
            { id: 900103, original_name: 'Synthetic fallback name' },
            { id: 900104 },
        ]);
        const view = await create();
        expect(searchMovie).toHaveBeenCalledWith(
            'Synthetic Movie Alpha',
            null,
            'en-US',
            'fixture-key'
        );
        expect(search).not.toHaveBeenCalled();
        const rows = view.nativeElement.querySelectorAll(
            '.match-result'
        ) as NodeListOf<HTMLButtonElement>;
        expect(
            Array.from(rows, (row) => row.querySelector('strong')?.textContent)
        ).toEqual([
            'Synthetic Movie Alpha',
            'Synthetic fallback title',
            'Synthetic fallback name',
            '900104',
        ]);
        expect(rows[0].textContent).toContain('Titre synthétique Alpha');
        expect(rows[0].textContent).toContain('2024 · French');
        expect(rows[0].textContent).toContain('Currently used');
        rows[0].querySelector('img')!.dispatchEvent(new Event('error'));
        view.detectChanges();
        expect(rows[0].querySelector('img')).toBeNull();
        expect(
            rows[0]
                .querySelector('.match-poster mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('movie');
        rows[0].click();
        await view.componentInstance.save();
        expect(details).toHaveBeenCalledWith('movie', 900101);
    });

    it.each(Object.values(Language))(
        'renders result facts for app locale %s',
        async (locale) => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation(locale, {});
            translate.use(locale);
            const view = await create();
            expect(
                view.nativeElement.querySelector('.match-facts')?.textContent
            ).toContain('2026');
            expect(
                view.nativeElement.querySelectorAll('.match-result')
            ).toHaveLength(1);
        }
    );

    it.each([
        ['zhtw', 'zh-TW'],
        ['by', 'be-BY'],
        ['ary', 'ar-MA'],
    ])(
        'localizes country names for the app alias %s',
        async (appLocale, intlLocale) => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation(appLocale, {});
            translate.use(appLocale);
            const view = await create();
            const Names = (
                Intl as unknown as {
                    DisplayNames: new (
                        locales: string[],
                        options: { type: string }
                    ) => { of(code: string): string | undefined };
                }
            ).DisplayNames;
            const expectedCountry = new Names([intlLocale], {
                type: 'region',
            }).of('DE');
            expect(
                view.nativeElement.querySelector('.match-facts')?.textContent
            ).toContain(expectedCountry);
        }
    );

    it('restores a manual choice and identifies it before another selection', async () => {
        previous = {
            mode: 'manual',
            tmdbId: result.id,
            title: 'Synthetic saved selection',
        };
        const view = await create();
        expect(
            view.nativeElement.querySelector('.match-current')?.textContent
        ).toContain('Manually selected');
        expect(
            view.nativeElement.querySelector('.match-current')?.textContent
        ).toContain('Synthetic saved selection');
        expect(
            view.nativeElement
                .querySelector('.match-result')
                ?.getAttribute('aria-pressed')
        ).toBe('true');
        expect(view.componentInstance.canSave()).toBe(true);
    });

    it('shows a provider-only choice without presenting the former TMDB result as current', async () => {
        data.tmdbId = result.id;
        previous = { mode: 'provider' };
        const view = await create();
        expect(
            view.nativeElement.querySelector('.match-current')?.textContent
        ).toContain('Provider data');
        expect(
            view.nativeElement.querySelector('.match-current-label')
        ).toBeNull();
        expect(view.componentInstance.canSave()).toBe(false);
    });

    it('saves provider-only and automatic modes without requiring TMDB details', async () => {
        const view = await create();
        enabled = false;
        view.componentInstance.setMode('provider');
        await view.componentInstance.save();
        expect(save).toHaveBeenLastCalledWith(data.identity, {
            mode: 'provider',
        });
        view.componentInstance.setMode('auto');
        await view.componentInstance.save();
        expect(save).toHaveBeenLastCalledWith(data.identity, null);
        expect(details).not.toHaveBeenCalled();
    });

    it('keeps the choice editable and dialog open when persistence fails', async () => {
        const view = await create();
        save.mockRejectedValueOnce(new Error('storage unavailable'));
        view.componentInstance.select(result);
        await view.componentInstance.save();
        expect(view.componentInstance.error()).toBe('save');
        expect(close).not.toHaveBeenCalled();
        expect(TestBed.inject(MatDialogRef).disableClose).toBe(false);
        expect(view.componentInstance.canSave()).toBe(true);
    });

    it.each(['missing', 'offline', 'disabled'])(
        'does not persist a manual selection when validation is %s',
        async (failure) => {
            const view = await create();
            view.componentInstance.select(result);
            details.mockClear();
            if (failure === 'disabled') enabled = false;
            else if (failure === 'offline')
                details.mockRejectedValueOnce(new Error('offline'));
            else details.mockResolvedValueOnce(null);
            await view.componentInstance.save();
            expect(view.componentInstance.error()).toBe('save');
            expect(save).not.toHaveBeenCalled();
            expect(close).not.toHaveBeenCalled();
            expect(TestBed.inject(MatDialogRef).disableClose).toBe(false);
            if (failure === 'disabled') expect(details).not.toHaveBeenCalled();
        }
    );

    it('prevents duplicate saves while details are being validated', async () => {
        const view = await create();
        let finish!: (value: TmdbSearchResult) => void;
        view.componentInstance.select(result);
        details.mockClear();
        details.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const pending = view.componentInstance.save();
        view.detectChanges();
        expect(TestBed.inject(MatDialogRef).disableClose).toBe(true);
        expect(view.componentInstance.canSave()).toBe(false);
        await view.componentInstance.save();
        expect(details).toHaveBeenCalledTimes(1);
        finish(result);
        await pending;
        expect(save).toHaveBeenCalledTimes(1);
        expect(TestBed.inject(MatDialogRef).disableClose).toBe(false);
    });

    it('reports a disabled search and can retry when TMDB becomes available', async () => {
        enabled = false;
        const view = await create();
        expect(
            view.nativeElement.querySelector('[role="alert"]')?.textContent
        ).toContain('Search unavailable');
        expect(search).not.toHaveBeenCalled();
        enabled = true;
        await view.componentInstance.search();
        view.detectChanges();
        expect(view.nativeElement.querySelector('[role="alert"]')).toBeNull();
        expect(
            view.nativeElement.querySelectorAll('.match-result')
        ).toHaveLength(1);
    });

    it('retries an unsuccessful search when returning to manual selection', async () => {
        search.mockRejectedValueOnce(new Error('offline'));
        const view = await create();
        expect(view.componentInstance.error()).toBe('search');
        view.componentInstance.setMode('provider');
        view.componentInstance.setMode('manual');
        await view.whenStable();
        view.detectChanges();
        expect(search).toHaveBeenCalledTimes(2);
        expect(view.componentInstance.error()).toBeNull();
    });

    it('renders an empty result and allows retaining provider data', async () => {
        search.mockResolvedValueOnce([]);
        const view = await create();
        expect(
            view.nativeElement.querySelector('.match-empty')?.textContent
        ).toContain('No titles found');
        view.componentInstance.setMode('provider');
        await view.componentInstance.save();
        expect(save).toHaveBeenCalledWith(data.identity, { mode: 'provider' });
    });

    // 5-BONNE-FICHE-CHAQUE-LETTRE-F7: each letter emptied the list to grey
    // lines, then waited 300 ms before TMDB was asked.
    describe('asked from its menu row', () => {
        const ahead = (title = data.title) =>
            askTmdbTitlesAhead(TestBed.inject(Injector), { ...data, title });

        it('opens on the titles asked ahead, once', async () => {
            ahead();
            ahead();
            expect(search).toHaveBeenCalledTimes(1);
            const view = await create();
            expect(
                view.nativeElement.querySelectorAll('.match-result')
            ).toHaveLength(1);
            expect(search).toHaveBeenCalledTimes(1);

            // The next opening asks for itself.
            view.destroy();
            await create();
            expect(search).toHaveBeenCalledTimes(2);
        });

        it.each(['another title', 'a failed answer'])(
            'asks for itself after %s',
            async (reason) => {
                if (reason === 'a failed answer') {
                    search.mockRejectedValueOnce(new Error('offline'));
                    ahead();
                } else ahead('Another synthetic series');
                await new Promise((done) => setTimeout(done));
                const view = await create();
                expect(search).toHaveBeenCalledTimes(2);
                expect(search.mock.calls[1][0]).toBe(
                    'Синтетический сериал Альфа'
                );
                expect(
                    view.nativeElement.querySelectorAll('.match-result')
                ).toHaveLength(1);
            }
        );

        it('asks nothing ahead while TMDB is off, or for a single letter', () => {
            ahead('B');
            enabled = false;
            ahead();
            expect(search).not.toHaveBeenCalled();
        });
    });

    describe('at each letter', () => {
        /** Answers of the searches, given by the test, in the order asked. */
        let answers: ((rows: TmdbSearchResult[]) => void)[];
        let component: TmdbMatchDialogComponent;
        const named = (id: number) => ({ id, name: `Title ${id}` });
        const asked = () => search.mock.calls.map(([query]) => query);
        const draw = async (ms = 0) => {
            await jest.advanceTimersByTimeAsync(ms);
            fixture!.detectChanges();
        };
        const count = (selector: string) =>
            fixture!.nativeElement.querySelectorAll(selector).length;
        const titles = () =>
            Array.from(
                fixture!.nativeElement.querySelectorAll(
                    '.match-title strong'
                ) as NodeListOf<HTMLElement>,
                (title) => title.textContent
            );

        beforeEach(async () => {
            jest.useFakeTimers();
            answers = [];
            search.mockImplementation(
                () => new Promise((resolve) => answers.push(resolve))
            );
            fixture = TestBed.createComponent(TmdbMatchDialogComponent);
            component = fixture.componentInstance;
            await draw();
            // The opening: nothing to keep, the grey lines at once.
            expect(count('.match-skeleton')).toBe(3);
            answers[0]([named(1)]);
            await draw();
            expect(titles()).toEqual(['Title 1']);
            search.mockClear();
        });

        it('asks at once, and keeps the last titles until the next answer', async () => {
            component.setQuery('ba');
            expect(asked()).toEqual(['ba']);
            await draw(100);
            component.setQuery('bat');
            expect(asked()).toEqual(['ba', 'bat']);
            await draw(100);
            expect(titles()).toEqual(['Title 1']);
            expect(count('.match-skeleton')).toBe(0);

            // The answer of a word typed over never shows.
            answers[1]([named(2)]);
            await draw();
            expect(titles()).toEqual(['Title 1']);
            answers[2]([named(3)]);
            await draw();
            expect(titles()).toEqual(['Title 3']);
            expect(component.loading()).toBe(false);
        });

        it('shows the grey lines once the typing has paused without an answer', async () => {
            component.setQuery('ba');
            await draw(299);
            component.setQuery('bat');
            await draw(299);
            expect(count('.match-skeleton')).toBe(0);
            await draw(1);
            expect(count('.match-skeleton')).toBe(3);
            expect(titles()).toEqual([]);
            answers[2]([named(3)]);
            await draw();
            expect(titles()).toEqual(['Title 3']);
        });

        it('asks nothing for one letter, a space more or Enter on the same words', async () => {
            component.setQuery('bat');
            component.setQuery('bat ');
            await component.search();
            expect(asked()).toEqual(['bat']);
            answers[1]([named(2)]);
            await draw();
            await component.search();
            expect(asked()).toEqual(['bat']);

            // Another title typed over it: the list never empties.
            for (const typed of ['b', '', 'c']) {
                component.setQuery(typed);
                await draw(300);
                expect(titles()).toEqual(['Title 2']);
            }
            expect(asked()).toEqual(['bat']);
            expect(component.loading()).toBe(false);
            component.setQuery('ca');
            await draw(299);
            expect(titles()).toEqual(['Title 2']);
        });

        it('keeps the list a title was chosen in, and Enter still asks', async () => {
            component.setQuery('bat');
            await draw();
            fixture!.nativeElement.querySelector('.match-result').click();
            answers[1]([named(2)]);
            await draw(300);
            expect(titles()).toEqual(['Title 1']);
            expect(component.isSelected(1)).toBe(true);
            expect(component.canSave()).toBe(true);
            void component.search();
            expect(asked()).toEqual(['bat', 'bat']);
        });

        it('asks who made the titles once the typing has paused, those left on screen', async () => {
            makers.mockClear();
            component.setQuery('ba');
            answers[1]([named(2), named(3)]);
            await draw(100);
            component.setQuery('bat');
            answers[2]([named(3), named(4)]);
            await draw(299);
            expect(titles()).toEqual(['Title 3', 'Title 4']);
            expect(makers).not.toHaveBeenCalled();
            await draw(1);
            expect(makers.mock.calls.map(([, id]) => id)).toEqual([3, 4]);
        });

        it('drops the titles of the words before when a search fails', async () => {
            search.mockRejectedValueOnce(new Error('offline'));
            component.setQuery('bat');
            await draw();
            expect(count('[role="alert"]')).toBe(1);
            component.setMode('provider');
            component.setMode('manual');
            await draw();
            expect(titles()).toEqual([]);
            expect(asked()).toEqual(['bat', 'bat']);
        });

        it('leaves nothing behind once closed', async () => {
            makers.mockClear();
            component.setQuery('ba');
            answers[1]([named(2)]);
            await draw();
            await draw();
            // On screen: who made it waits for the pause, a search is out.
            component.setQuery('bat');
            fixture!.destroy();
            fixture = undefined;
            answers[2]([named(3)]);
            await jest.advanceTimersByTimeAsync(300);
            expect(component.results()).toEqual([named(2)]);
            expect(makers).not.toHaveBeenCalled();
        });
    });

    it.each(['resolve', 'reject'])(
        'ignores an obsolete search that later %ss',
        async (outcome) => {
            let resolve!: (rows: TmdbSearchResult[]) => void;
            let reject!: (error: Error) => void;
            search.mockImplementationOnce(
                () =>
                    new Promise((done, fail) => {
                        resolve = done;
                        reject = fail;
                    })
            );
            fixture = TestBed.createComponent(TmdbMatchDialogComponent);
            fixture.componentInstance.setQuery('');
            if (outcome === 'resolve') resolve([result]);
            else reject(new Error('obsolete failure'));
            await Promise.resolve();
            expect(fixture.componentInstance.results()).toEqual([]);
            expect(fixture.componentInstance.error()).toBeNull();
        }
    );

    it('cancels through the visible button without saving a correction', async () => {
        const view = await create();
        const cancel = Array.from(
            view.nativeElement.querySelectorAll(
                'button'
            ) as NodeListOf<HTMLButtonElement>
        ).find((button) => button.textContent?.trim() === 'Cancel')!;
        cancel.click();
        expect(close).toHaveBeenCalledWith();
        expect(save).not.toHaveBeenCalled();
    });

    // C204 d (C312 b; Hugo, C260 1: « les homonymes avec leur affiche, leur
    // année ET leur réalisateur »): each row says who made it — a series'
    // creators, a film's directors, two at most — asked once per title.
    it('says who made each row, asked once per title in the session', async () => {
        let view = await create();
        await view.whenStable();
        view.detectChanges();
        const row = () =>
            view.nativeElement.querySelector('.match-result') as HTMLElement;
        expect(row().querySelector('.match-makers')?.textContent?.trim()).toBe(
            'Created by Vince Gilligan, Peter Gould'
        );
        expect(makers).toHaveBeenCalledWith('tv', result.id, 'fixture-key');
        view.destroy();
        view = await create();
        await view.whenStable();
        view.detectChanges();
        expect(row().querySelector('.match-makers')?.textContent?.trim()).toBe(
            'Created by Vince Gilligan, Peter Gould'
        );
        expect(makers).toHaveBeenCalledTimes(1);
    });

    it('says who directed a film', async () => {
        data.title = 'Synthetic Film (2001)';
        data.identity.mediaType = 'movie';
        searchMovie.mockResolvedValue([
            { id: 7, title: 'Synthetic Film', release_date: '2001-01-01' },
        ]);
        makers.mockResolvedValue(['Joel Coen']);
        const view = await create();
        await view.whenStable();
        view.detectChanges();
        expect(
            view.nativeElement
                .querySelector('.match-makers')
                ?.textContent?.trim()
        ).toBe('Directed by Joel Coen');
        expect(makers).toHaveBeenCalledWith('movie', 7, 'fixture-key');
    });

    it('asks only for the rows on screen', async () => {
        type Seen = {
            callback: IntersectionObserverCallback;
            element?: Element;
        };
        const seen: Seen[] = [];
        (
            globalThis as { IntersectionObserver?: unknown }
        ).IntersectionObserver = class {
            private readonly entry: Seen;
            constructor(callback: IntersectionObserverCallback) {
                this.entry = { callback };
                seen.push(this.entry);
            }
            observe(element: Element) {
                this.entry.element = element;
            }
            disconnect() {
                // Nothing to let go.
            }
        };
        search.mockResolvedValue([
            result,
            { ...result, id: 900002 },
            { ...result, id: 900003 },
        ]);
        const view = await create();
        expect(seen).toHaveLength(3);
        expect(makers).not.toHaveBeenCalled();
        // The second row comes on screen.
        seen[1].callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            {} as IntersectionObserver
        );
        await view.whenStable();
        view.detectChanges();
        expect(makers).toHaveBeenCalledTimes(1);
        expect(makers).toHaveBeenCalledWith('tv', 900002, 'fixture-key');
        const lines = view.nativeElement.querySelectorAll('.match-result');
        expect(lines[1].querySelector('.match-makers')).not.toBeNull();
        expect(lines[0].querySelector('.match-makers')).toBeNull();
        expect(lines[2].querySelector('.match-makers')).toBeNull();
    });

    it('shows no maker after an error, and asks again on the next opening', async () => {
        makers.mockRejectedValueOnce(new Error('offline'));
        let view = await create();
        await view.whenStable();
        view.detectChanges();
        expect(view.nativeElement.querySelector('.match-makers')).toBeNull();
        view.destroy();
        view = await create();
        await view.whenStable();
        view.detectChanges();
        expect(makers).toHaveBeenCalledTimes(2);
        expect(
            view.nativeElement.querySelector('.match-makers')
        ).not.toBeNull();
    });
});
