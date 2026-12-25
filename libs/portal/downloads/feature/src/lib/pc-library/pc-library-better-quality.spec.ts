import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type StatedVodFacts,
    VodSourceResolverService,
} from '@iptvnator/portal/shared/data-access';
import type { PcLibraryFilm } from '@iptvnator/portal/shared/util';
import { XtreamHiddenTitlesService } from '@iptvnator/portal/xtream/data-access';
import {
    announceContentLanguageChange,
    CatalogTitleMatchService,
} from '@iptvnator/services';
import {
    PcLibraryService,
    type PcLibraryTmdb,
    PcLibraryTmdbService,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type {
    CatalogTitleMatch,
    PcLibraryFile,
} from '@iptvnator/shared/interfaces';
import { pcLibraryQuality, pcLibraryWanted } from './pc-library-better-quality';
import { PcLibraryBetterQualityService } from './pc-library-better-quality.service';

const NAME = 'Dune : Première partie';
const TMDB: PcLibraryTmdb = {
    originalTitle: 'Dune',
    title: NAME,
    tmdbId: 438631,
    year: 2021,
};
const DVD = [720, 576] as const;
const HD_READY = [1280, 536] as const;
const FULL_HD = [1920, 800] as const;

const film = (
    [width, height]: readonly [number, number] = DVD,
    title = 'Dune Part One'
): PcLibraryFilm => ({
    file: {
        id: title,
        kind: 'film',
        modifiedAt: 1,
        playsHere: true,
        sizeBytes: 1,
        title,
        videoSize: { height, width },
    },
    key: title,
    kind: 'film',
    title,
});
const copy = (
    xtreamId: number,
    catalogTitle: string,
    catalogCategoryName = 'VOD - ACTION',
    more: Partial<CatalogTitleMatch> = {}
): CatalogTitleMatch => ({
    catalogCategoryName,
    catalogTitle,
    categoryId: 7,
    playlistId: 'his',
    playlistName: 'IPTV',
    queryTitle: NAME,
    trailingYear: null,
    type: 'movie',
    xtreamId,
    ...more,
});
const size = (
    [width, height]: readonly [number, number],
    tmdbId: number | null = null
): StatedVodFacts => ({ height, tmdbId, width });

describe('PcLibraryBetterQualityService', () => {
    /** His catalogue, and what his provider says of each film, by number. */
    let catalog: CatalogTitleMatch[];
    let says: Record<number, StatedVodFacts | null>;
    const matchTitles = jest.fn();
    const stated = jest.fn();
    /** The other files of his disk, and what TMDB told of each. */
    const disk = signal<readonly PcLibraryFile[]>([]);
    let pages: Record<string, PcLibraryTmdb>;
    let service: PcLibraryBetterQualityService;

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        catalog = [];
        says = {};
        disk.set([]);
        pages = {};
        matchTitles
            .mockReset()
            .mockImplementation(async (titles: string[]) =>
                catalog.filter(({ queryTitle }) => titles.includes(queryTitle))
            );
        stated
            .mockReset()
            .mockImplementation(
                async ({ contentId }: { contentId: number }) =>
                    says[contentId] ?? null
            );
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: CatalogTitleMatchService,
                    useValue: { isAvailable: true, matchTitles },
                },
                { provide: VodSourceResolverService, useValue: { stated } },
                {
                    provide: PcLibraryService,
                    useValue: { contents: () => ({ files: disk() }) },
                },
                {
                    provide: PcLibraryTmdbService,
                    useValue: {
                        known: ({ key }: PcLibraryTmdbTitle) =>
                            pages[key] ?? null,
                    },
                },
            ],
        });
        service = TestBed.inject(PcLibraryBetterQualityService);
    });

    afterEach(() => jest.useRealTimers());

    async function offered(
        its = film(),
        tmdb: PcLibraryTmdb | null = TMDB
    ): Promise<string | null> {
        const wanted = pcLibraryWanted(its, tmdb);
        const better = wanted && (await service.offer(wanted));
        return (
            better &&
            `${better.match.xtreamId} ${better.quality}${better.stated ? '' : ' ?'}`
        );
    }
    const asked = () => stated.mock.calls.map(([{ contentId }]) => contentId);

    it.each([
        [[1920, 800], 1080, '1080p'],
        [[1440, 1080], 1080, '1440×1080'],
        [[1280, 536], 720, '720p'],
        [[720, 576], 576, '576p'],
        [[720, 304], 405, '720×304'],
    ] as const)(
        'counts the black bars of a file of %j',
        ([width, height], lines, quality) => {
            expect(pcLibraryWanted(film([width, height]), TMDB)).toMatchObject({
                lines,
                titles: [NAME, 'Dune', 'Dune Part One'],
                year: 2021,
            });
            expect(pcLibraryQuality({ height, width })).toBe(quality);
        }
    );

    it('looks for nothing above a 4K file, nor above one whose picture was not read', () => {
        expect(pcLibraryWanted(film([3840, 1600]), TMDB)).toBeNull();
        const unread = film();
        const { videoSize: _unread, ...file } = unread.file;
        expect(pcLibraryWanted({ ...unread, file }, TMDB)).toBeNull();
    });

    it('looks above his best file of a film he keeps twice, told by its number, else by its name', async () => {
        const kept = (
            picture: readonly [number, number],
            title: string,
            page?: PcLibraryTmdb
        ) => {
            disk.set([
                film().file,
                { ...film(picture, title).file, id: 'autre' },
            ]);
            pages = page ? { autre: page } : {};
        };
        catalog = [
            copy(1, `FR - ${NAME} (2021)`),
            copy(2, `FR - ${NAME} (2021)`, 'VOD - FRENCH 4K'),
        ];
        says = { 1: size(FULL_HD), 2: size([1920, 1080]) };
        kept([3840, 1600], 'Dune 2021', TMDB);
        expect(await offered()).toBeNull();
        expect(service.badge(film(), TMDB)).toBeNull();
        kept([3840, 1600], 'Dune Part One');
        expect(await offered()).toBeNull();
        // Kept in 1080p: only more than that would be better.
        kept(FULL_HD, 'Dune 2021', TMDB);
        expect(await offered()).toBeNull();
        expect(asked()).toEqual([2]);
        // His other file of that name is another film.
        kept([3840, 1600], 'Dune Part One', { title: 'Dune', tmdbId: 841 });
        expect(await offered()).toBe('2 1080p');
    });

    it('believes his provider over a name, and stops asking once nothing can be better', async () => {
        catalog = [
            copy(1, `FR - ${NAME} (2021)`),
            copy(2, `FR - ${NAME} (2021)`, 'VOD - FRENCH 4K'),
            copy(3, `FR - ${NAME} (2021) HD`),
        ];
        // It says nothing of the 4K one, as of every 4K film seen.
        says = { 1: size(FULL_HD), 3: size(FULL_HD) };
        expect(await offered()).toBe('2 4K ?');
        expect(asked()).toEqual([2]);

        // Written « 4K », and it is not.
        stated.mockClear();
        says = { ...says, 2: size([1920, 1080]) };
        expect(await offered(film(HD_READY))).toBe('2 1080p');
        expect(asked()).toEqual([2]);

        // « HD » is said of many a 1080p film.
        stated.mockClear();
        catalog = catalog.filter(({ xtreamId }) => xtreamId !== 2);
        says = { 1: size(FULL_HD), 3: size(FULL_HD) };
        expect(await offered(film([1200, 500]))).toBe('3 1080p');
        expect(asked()).toEqual([3]);

        // The first is no better here: the next is asked.
        stated.mockClear();
        says = { 1: size(FULL_HD), 3: size(DVD) };
        expect(await offered(film([960, 540]))).toBe('1 1080p');
        expect(asked()).toEqual([3, 1]);
    });

    it('asks nothing for a 1080p file that no copy is announced above', async () => {
        catalog = [
            copy(1, `FR - ${NAME} (2021)`),
            copy(2, `FR - ${NAME} (2021) FHD`, 'VOD - FRENCH 4K'),
        ];
        says = { 1: size(FULL_HD), 2: size(FULL_HD) };
        expect(await offered(film(FULL_HD))).toBeNull();
        expect(asked()).toEqual([]);
    });

    it('offers only the same film: by its year, else by its TMDB number', async () => {
        const undated = (tmdbId: number | null) => {
            catalog = [copy(1, `FR - ${NAME}`)];
            says = { 1: size(FULL_HD, tmdbId) };
            announceContentLanguageChange();
        };
        undated(438631);
        expect(await offered()).toBe('1 1080p');
        undated(841);
        expect(await offered()).toBeNull();
        undated(null);
        expect(await offered()).toBeNull();
        // Its own number unknown, no answer could tell: none is asked.
        undated(438631);
        stated.mockClear();
        expect(
            await offered(film(), { ...TMDB, tmdbId: undefined })
        ).toBeNull();
        expect(asked()).toEqual([]);

        catalog = [
            copy(1, `FR - ${NAME} (1984)`),
            copy(2, `FR - ${NAME} (2021)`),
        ];
        says = { 1: size(FULL_HD), 2: size(FULL_HD, 841) };
        announceContentLanguageChange();
        expect(await offered()).toBeNull();
        expect(asked()).toEqual([2]);
    });

    it('leaves out a series, another language and a film only subtitled', async () => {
        catalog = [
            copy(1, `FR - ${NAME} (2021)`, undefined, { type: 'series' }),
            copy(2, `EN - ${NAME} (2021)`),
            copy(3, `${NAME} (2021)`, 'EU | GERMANY 4K'),
            copy(4, `FR - ${NAME} (2021) VOSTFR`),
        ];
        says = {
            1: size(FULL_HD),
            2: size(FULL_HD),
            3: size(FULL_HD),
            4: size(FULL_HD),
        };
        expect(await offered()).toBeNull();
        expect(asked()).toEqual([]);
    });

    it('proposes no film he hid by hand, whatever its copy is named, until he shows it again', async () => {
        catalog = [copy(1, `FR - ${NAME} (2021)`, 'VOD - FRENCH 4K')];
        const answers = async () => [
            await offered(),
            service.badge(film(), TMDB),
        ];
        expect(await answers()).toEqual(['1 4K ?', '4K']);
        const titles = TestBed.inject(XtreamHiddenTitlesService);
        titles.hide('vod', 'EN - Dune (2021)');
        expect(await answers()).toEqual([null, null]);
        titles.unhideAll('vod');
        titles.hide('vod', 'EN - Dune (1984)');
        expect(await answers()).toEqual(['1 4K ?', '4K']);
    });

    it('asks four copies at most, those announced best first, once in five minutes', async () => {
        catalog = [1, 2, 3, 4, 5].map((id) => copy(id, `${NAME} (2021)`));
        says = { 5: size(FULL_HD) };
        expect(await offered()).toBeNull();
        expect(await offered()).toBeNull();
        expect(asked()).toEqual([1, 2, 3, 4]);

        // His provider was away: it is asked again later.
        jest.advanceTimersByTime(5 * 60 * 1000);
        says = { 1: size(FULL_HD) };
        expect(await offered()).toBe('1 1080p');
        expect(asked()).toEqual([1, 2, 3, 4, 1]);

        announceContentLanguageChange();
        stated.mockClear();
        catalog.push(copy(6, `${NAME} (2021) FHD`));
        says = { 6: size(FULL_HD) };
        expect(await offered()).toBe('6 1080p');
        expect(asked()).toEqual([6]);
    });

    it('marks the cards from the names alone, asked together, then as the sheet found', async () => {
        const its = film(HD_READY);
        catalog = [
            copy(1, `FR - ${NAME} (2021)`),
            copy(2, `FR - ${NAME} (2021)`, 'VOD - FRENCH 4K'),
        ];
        const wall = Array.from({ length: 60 }, (_, at) =>
            film(DVD, `Film ${at}`)
        );
        const drawn = () => [
            service.badge(its, TMDB),
            ...wall.map((other) => service.badge(other, null)),
        ];
        expect(new Set(drawn())).toEqual(new Set([null]));
        drawn();
        await jest.advanceTimersByTimeAsync(50);
        expect(drawn()[0]).toBe('4K');
        // Sixty films a search: his catalogue takes 200 titles at once.
        expect(matchTitles.mock.calls.map(([titles]) => titles.length)).toEqual(
            [62, 1]
        );
        expect(stated).not.toHaveBeenCalled();
        // A name without a year is not sure to be the same film.
        catalog = [copy(2, `FR - ${NAME}`, 'VOD - FRENCH 4K')];
        announceContentLanguageChange();
        service.badge(its, TMDB);
        await jest.advanceTimersByTimeAsync(50);
        expect(service.badge(its, TMDB)).toBeNull();

        says = { 2: size([3840, 1600], 438631) };
        expect(await offered(its)).toBe('2 4K');
        expect(service.badge(its, TMDB)).toBe('4K');
    });
});
