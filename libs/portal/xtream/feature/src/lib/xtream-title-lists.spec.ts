import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type ListedTitle,
    TitleListsService,
} from '@iptvnator/portal/shared/data-access/title-lists';
import { TitleListGesturesService } from '@iptvnator/portal/shared/ui/title-lists';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    createSheetTitleLists,
    injectXtreamGridTitleLists,
} from './xtream-title-lists';

/**
 * Idea 122 (Hugo, 22 Dec 2026): « un bouton marque-page sur l'affiche et la
 * fiche » — which of the account's titles are in one of his lists, and what
 * the click hands over.
 */
describe('the bookmarks of an Xtream account', () => {
    const playlist = signal<{ id: string } | null>({ id: 'maison' });
    const type = signal<string | null>('vod');
    const gestures = { mark: jest.fn(), choose: jest.fn() };
    let lists: TitleListsService;

    const title = (
        id: string,
        kind: 'movie' | 'series' = 'movie',
        account = 'maison'
    ): ListedTitle => ({ account, type: kind, id, name: id });

    beforeEach(() => {
        localStorage.clear();
        playlist.set({ id: 'maison' });
        type.set('vod');
        gestures.mark.mockReset();
        gestures.choose.mockReset();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: playlist },
                },
                { provide: TitleListGesturesService, useValue: gestures },
            ],
        });
        lists = TestBed.inject(TitleListsService);
    });

    afterEach(() => localStorage.clear());

    describe('on the cards', () => {
        const create = () =>
            TestBed.runInInjectionContext(() =>
                injectXtreamGridTitleLists(type)
            );

        it('lights the titles of this account and of this kind only, whatever their list', () => {
            const grid = create();
            const potes = lists.create('Avec les potes') ?? '';
            lists.set('later', title('11'), true);
            lists.set(potes, title('12'), true);
            lists.set('later', title('30', 'series'), true);
            lists.set('later', title('13', 'movie', 'mer'), true);
            expect([...(grid.ids() ?? [])].sort()).toEqual(['11', '12']);

            type.set('series');
            expect([...(grid.ids() ?? [])]).toEqual(['30']);
            playlist.set({ id: 'mer' });
            type.set('vod');
            expect([...(grid.ids() ?? [])]).toEqual(['13']);
        });

        it('has none on the channels, nor without an account', () => {
            const grid = create();
            type.set('live');
            expect(grid.ids()).toBeNull();
            grid.mark({ xtream_id: 7, title: 'Arte' });
            type.set('vod');
            playlist.set(null);
            expect(grid.ids()).toBeNull();
            grid.choose({ xtream_id: 7, title: 'Dune' });
            expect(gestures.mark).not.toHaveBeenCalled();
            expect(gestures.choose).not.toHaveBeenCalled();
        });

        it('leaves the cards alone when another list or account changes', () => {
            const grid = create();
            lists.set('later', title('11'), true);
            const before = grid.ids();
            lists.set('later', title('30', 'series'), true);
            lists.set(lists.create('Noël') ?? '', title('11'), true);
            expect(grid.ids()).toBe(before);
            lists.set('later', title('12'), true);
            expect([...(grid.ids() ?? [])].sort()).toEqual(['11', '12']);
        });

        it('hands the title over by its name and its poster', () => {
            const grid = create();
            grid.mark({
                xtream_id: 11,
                title: ' FR - Dune (2021) ',
                poster_url: 'dune.jpg',
            });
            expect(gestures.mark.mock.calls).toEqual([
                [
                    {
                        account: 'maison',
                        type: 'movie',
                        id: '11',
                        name: 'FR - Dune (2021)',
                        poster: 'dune.jpg',
                    },
                ],
            ]);

            type.set('series');
            grid.choose({ xtream_id: '30', name: 'Dark', cover: 'dark.jpg' });
            expect(gestures.choose.mock.calls).toEqual([
                [
                    {
                        account: 'maison',
                        type: 'series',
                        id: '30',
                        name: 'Dark',
                        poster: 'dark.jpg',
                    },
                ],
            ]);
        });

        it('refuses a card without a provider id', () => {
            const grid = create();
            for (const xtream_id of [undefined, null, '', 'abc', 0, -3, 1.5])
                grid.mark({ xtream_id, title: 'Dune' });
            expect(gestures.mark).not.toHaveBeenCalled();
        });
    });

    describe('on a sheet', () => {
        const id = signal<unknown>(11);

        it('says whether its title is listed, and takes the first name and poster that say something', () => {
            id.set(11);
            const sheet = TestBed.runInInjectionContext(() =>
                createSheetTitleLists('movie', () => ({
                    id: id(),
                    names: [undefined, '  ', 'Dune', 'Autre'],
                    posters: ['', null, 'dune.jpg'],
                }))
            );
            expect(sheet.listed()).toBe(false);
            sheet.press();
            const [handed] = gestures.mark.mock.calls[0];
            expect(handed).toEqual({
                account: 'maison',
                type: 'movie',
                id: '11',
                name: 'Dune',
                poster: 'dune.jpg',
            });
            lists.set('later', handed, true);
            expect(sheet.listed()).toBe(true);

            // The same number, a series: another title.
            const series = TestBed.runInInjectionContext(() =>
                createSheetTitleLists('series', () => ({
                    id: '11',
                    names: ['Dark'],
                    posters: [],
                }))
            );
            expect(series.listed()).toBe(false);

            id.set(undefined);
            expect(sheet.listed()).toBe(false);
            sheet.press();
            expect(gestures.mark).toHaveBeenCalledTimes(1);
        });
    });
});
