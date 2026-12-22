import {
    Component,
    CUSTOM_ELEMENTS_SCHEMA,
    input,
    output,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { provideMockStore } from '@ngrx/store/testing';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import type { GridListItem } from '@iptvnator/portal/shared/ui';
import type { WorkspaceBackTarget } from '@iptvnator/portal/shared/util';
import {
    DatabaseService,
    XTREAM_NEW_TITLES_LIST_KEY,
    XtreamNewTitlesLanguage,
    type XtreamNewTitlesList,
} from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { XTREAM_CATALOG_SORT_STATE } from '../xtream-catalog-facade.service';
import { XtreamNewTitlesPageComponent } from './xtream-new-titles-page.component';

/** Films' grid, as the page hands it its titles. */
@Component({ selector: 'app-grid-list', template: '' })
class GridStub {
    readonly items = input<readonly GridListItem[]>([]);
    readonly type = input<string>('');
    readonly auroraCards = input(false);
    readonly categoryNames = input<ReadonlyMap<string, string> | null>(null);
    readonly itemClicked = output<GridListItem>();
}

function row(xtreamId: number, categoryId: number) {
    return {
        id: xtreamId * 10,
        category_id: categoryId,
        title: `Titre ${xtreamId}`,
        rating: '',
        poster_url: `http://img.example/${xtreamId}.jpg`,
        xtream_id: xtreamId,
    };
}

const ACCOUNT = {
    _id: 'acc',
    title: 'Mon compte',
    serverUrl: 'http://panel.example',
    username: 'u',
    password: 'p',
} as PlaylistMeta;

describe('XtreamNewTitlesPageComponent (3R-NOUVEAUTES-ECRAN)', () => {
    let navigate: jest.Mock;
    let back: jest.Mock;
    let register: jest.Mock;
    let registered: WorkspaceBackTarget[];
    let getContentByXtreamId: jest.Mock;
    /** The language rule per account (C372); null: every title. */
    let rule: jest.Mock;

    beforeEach(() => {
        rule = jest.fn().mockResolvedValue(null);
    });

    async function render(
        list: XtreamNewTitlesList | null,
        rows: Record<number, ReturnType<typeof row>> = {},
        playlists: PlaylistMeta[] = [ACCOUNT]
    ) {
        localStorage.clear();
        if (list)
            localStorage.setItem(
                XTREAM_NEW_TITLES_LIST_KEY,
                JSON.stringify(list)
            );
        navigate = jest.fn().mockResolvedValue(true);
        back = jest.fn();
        registered = [];
        register = jest.fn((target: WorkspaceBackTarget) => {
            registered.push(target);
            return () => undefined;
        });
        getContentByXtreamId = jest.fn(
            async (xtreamId: number) => rows[xtreamId] ?? null
        );
        TestBed.configureTestingModule({
            providers: [
                provideTranslateService(),
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: playlists },
                    ],
                }),
                {
                    provide: DatabaseService,
                    useValue: {
                        getContentByXtreamId,
                        getXtreamCategories: jest
                            .fn()
                            .mockResolvedValue([
                                { id: 40, name: 'FR | Films' },
                            ]),
                    },
                },
                { provide: Router, useValue: { navigate } },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { back, register },
                },
                // « Français seul » off unless a test says otherwise (C372).
                { provide: XtreamNewTitlesLanguage, useValue: { rule } },
            ],
        });
        TestBed.overrideComponent(XtreamNewTitlesPageComponent, {
            set: {
                imports: [GridStub, TranslatePipe],
                schemas: [CUSTOM_ELEMENTS_SCHEMA],
            },
        });
        const fixture = TestBed.createComponent(XtreamNewTitlesPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        const find = (id: string) =>
            element.querySelector<HTMLElement>(`[data-test-id="${id}"]`);
        const grids = () =>
            Array.from(element.querySelectorAll('app-grid-list')).map(
                (node) =>
                    fixture.debugElement.query(
                        (debug) => debug.nativeElement === node
                    ).componentInstance as GridStub
            );
        return { fixture, find, grids };
    }

    afterEach(() => {
        TestBed.resetTestingModule();
        localStorage.clear();
    });

    it('shows the films then the series of the list, in its order, with the chips when there are both', async () => {
        const { find, grids } = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3, 1], series: [21] }],
            },
            { 3: row(3, 40), 1: row(1, 40), 21: row(21, 50) }
        );

        expect(find('new-titles-chips')).not.toBeNull();
        expect(find('new-titles-chip-all')?.textContent).toContain('3');
        expect(find('new-titles-empty')).toBeNull();
        const [movies, series] = grids();
        expect(movies.items().map((item) => item['xtream_id'])).toEqual([3, 1]);
        expect(movies.type()).toBe('vod');
        expect(movies.auroraCards()).toBe(true);
        expect(movies.categoryNames()?.get('40')).toBe('FR | Films');
        expect(series.items().map((item) => item['xtream_id'])).toEqual([21]);
        expect(series.type()).toBe('series');
        // The subtitle names the account.
        expect(find('new-titles-subtitle')?.textContent).toContain(
            'WORKSPACE.NEW_TITLES.SUBTITLE'
        );
    });

    it('« Français seul » on: shows only what its account’s rule keeps — a list all foreign shows the empty page (C372)', async () => {
        rule.mockResolvedValue(
            (_type: string, item: { xtream_id: number }) => item.xtream_id !== 1
        );
        const list = {
            at: Date.now(),
            accounts: [{ playlistId: 'acc', movies: [3, 1], series: [21] }],
        };
        const rows = { 3: row(3, 40), 1: row(1, 40), 21: row(21, 50) };
        const { find, grids } = await render(list, rows);

        expect(rule).toHaveBeenCalledWith(
            'acc',
            expect.objectContaining({ playlistId: 'acc' })
        );
        const [movies, series] = grids();
        expect(movies.items().map((item) => item['xtream_id'])).toEqual([3]);
        expect(series.items().map((item) => item['xtream_id'])).toEqual([21]);
        expect(find('new-titles-chip-all')?.textContent).toContain('2');
        TestBed.resetTestingModule();

        rule.mockResolvedValue(() => false);
        const none = await render(list, rows);
        expect(none.find('new-titles-empty')).not.toBeNull();
        expect(none.grids()).toEqual([]);
    });

    it('a chip shows its kind only; films alone have no chips', async () => {
        const page = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [21] }],
            },
            { 3: row(3, 40), 21: row(21, 50) }
        );
        page.find('new-titles-chip-series')?.click();
        page.fixture.detectChanges();
        expect(page.find('new-titles-movies')).toBeNull();
        expect(page.grids().map((grid) => grid.type())).toEqual(['series']);
        page.find('new-titles-chip-movies')?.click();
        page.fixture.detectChanges();
        expect(page.grids().map((grid) => grid.type())).toEqual(['vod']);
        TestBed.resetTestingModule();

        const alone = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [] }],
            },
            { 3: row(3, 40) }
        );
        expect(alone.find('new-titles-chips')).toBeNull();
        expect(alone.grids().map((grid) => grid.type())).toEqual(['vod']);
        expect(alone.find('new-titles-series')).toBeNull();
    });

    it("a poster opens its sheet as the dashboard's « Nouveaux films » opens it: its account, kind, category and id", async () => {
        const { grids } = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [21] }],
            },
            { 3: row(3, 40), 21: row(21, 50) }
        );
        const [movies, series] = grids();
        movies.itemClicked.emit(movies.items()[0]);
        series.itemClicked.emit(series.items()[0]);

        expect(navigate.mock.calls).toEqual([
            [
                ['/workspace', 'xtreams', 'acc', 'vod', '40', '3'],
                { state: undefined },
            ],
            [
                ['/workspace', 'xtreams', 'acc', 'series', '50', '21'],
                { state: undefined },
            ],
        ]);
    });

    it('« Tous les films » opens Films sorted by « Ajouts récents » for this visit, never writing the saved order', async () => {
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        const { find } = await render(
            {
                at: Date.now(),
                accounts: [{ playlistId: 'acc', movies: [3], series: [] }],
            },
            { 3: row(3, 40) }
        );
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        find('new-titles-all-movies')?.click();

        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'acc', 'vod'],
            { state: { [XTREAM_CATALOG_SORT_STATE]: 'date-desc' } }
        );
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'name-asc'
        );
    });

    it('without a list, or with every title gone since: the empty page, its two ways in, and Back', async () => {
        const none = await render(null);
        expect(getContentByXtreamId).not.toHaveBeenCalled();
        expect(none.find('new-titles-empty')).not.toBeNull();
        expect(none.find('new-titles-subtitle')).toBeNull();
        expect(none.grids()).toEqual([]);
        none.find('new-titles-empty-series')?.click();
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'acc', 'series'],
            { state: { [XTREAM_CATALOG_SORT_STATE]: 'date-desc' } }
        );
        // Back is the header's pill, never a button of the page's own.
        expect(
            Array.from(none.fixture.nativeElement.querySelectorAll('button'))
                .map((node) => (node as HTMLElement).textContent ?? '')
                .filter((text) => /BACK/.test(text))
        ).toEqual([]);
        expect(register).toHaveBeenCalledTimes(1);
        registered[0].run();
        expect(back).toHaveBeenCalledTimes(1);
        expect(back.mock.calls[0][0]()).toBe('/workspace/dashboard');
        TestBed.resetTestingModule();

        const gone = await render({
            at: Date.now(),
            accounts: [{ playlistId: 'acc', movies: [8], series: [] }],
        });
        expect(gone.find('new-titles-empty')).not.toBeNull();
        expect(gone.grids()).toEqual([]);
        TestBed.resetTestingModule();

        // No Xtream account at all: no way in to offer.
        const noAccount = await render(null, {}, []);
        expect(noAccount.find('new-titles-empty')).not.toBeNull();
        expect(noAccount.find('new-titles-empty-movies')).toBeNull();
    });
});
