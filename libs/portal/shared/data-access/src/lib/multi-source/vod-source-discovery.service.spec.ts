import { TestBed } from '@angular/core/testing';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';

import { VodSourceDiscoveryService } from './vod-source-discovery.service';

function createService(): VodSourceDiscoveryService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    return TestBed.inject(VodSourceDiscoveryService);
}

/**
 * Discovery talks to a foreign playlist, and Xtream carries the account in the
 * URL — so anything it fails on has to go through the redacting logger before
 * it reaches the console.
 */
describe('VodSourceDiscoveryService — failure logging', () => {
    const CREDENTIAL_URL =
        'http://portal.example.com:8080/player_api.php' +
        '?username=alice&password=hunter2&action=get_vod_info';

    let warnSpy: jest.SpyInstance;
    let service: VodSourceDiscoveryService;

    beforeEach(() => {
        warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* captured */
        });
        service = createService();
    });

    afterEach(() => {
        warnSpy.mockRestore();
        delete (window as { electron?: unknown }).electron;
    });

    it('never lets a portal error carry credentials to the console', async () => {
        (window as { electron?: unknown }).electron = {
            dbFindTitleSources: jest
                .fn()
                .mockRejectedValue(
                    new Error(`Request to ${CREDENTIAL_URL} failed`)
                ),
        };

        await expect(
            service.discover({
                title: 'Dune',
                currentPlaylistId: 'playlist-1',
            })
        ).resolves.toEqual({ sources: [] });

        expect(warnSpy).toHaveBeenCalled();
        const logged = loggedText();
        expect(logged).not.toContain('hunter2');
        expect(logged).not.toContain('alice');
        // Still useful: the failure is reported, only the account is not.
        expect(logged).toContain('VOD source discovery failed');
    });

    /**
     * What a console would actually show.
     *
     * `JSON.stringify` on an Error yields `{}` — its message and stack are
     * non-enumerable — so stringifying the call list would hide a raw error's
     * credentials and quietly pass whatever this asserts.
     */
    function loggedText(): string {
        return warnSpy.mock.calls
            .flat()
            .map((arg) => {
                if (arg instanceof Error) {
                    return `${arg.message}\n${arg.stack ?? ''}`;
                }
                return typeof arg === 'string' ? arg : JSON.stringify(arg);
            })
            .join('\n');
    }
});

describe('VodSourceDiscoveryService — candidate mapping', () => {
    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('derives the category language and quality, leaving conflicts and noise empty', async () => {
        (window as { electron?: unknown }).electron = {
            dbFindTitleSources: jest
                .fn()
                .mockResolvedValue([
                    row(1, ['EN | Netflix', 'EN | 4K']),
                    row(2, ['EN | Netflix', 'DE | Cinema']),
                    row(3, ['TOP | 250']),
                    row(4, undefined),
                ]),
        };
        const service = createService();

        const result = await service.discover({
            title: 'Dune',
            currentPlaylistId: 'playlist-0',
        });

        expect(result.sources.map((source) => source.categoryLanguage)).toEqual(
            ['EN', null, null, null]
        );
        // « VOD - 4K » says it when the title does not: a guess, as from it.
        expect(result.sources.map((source) => source.quality)).toEqual([
            { value: '2160p', provenance: 'parsed' },
            undefined,
            undefined,
            undefined,
        ]);
    });

    function row(id: number, categoryNames: string[] | undefined) {
        return {
            playlistId: `playlist-${id}`,
            playlistName: `Portal ${id}`,
            categoryId: id,
            xtreamId: 100 + id,
            title: 'Dune',
            posterUrl: null,
            matchConfidence: 'exact' as const,
            year: null,
            categoryNames,
        };
    }
});

// The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): nothing
// withholds the worker's answer any more.
describe('VodSourceDiscoveryService without the parental lock', () => {
    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('asks the worker for every titled request', async () => {
        const dbFindTitleSources = jest.fn().mockResolvedValue([]);
        (window as { electron?: unknown }).electron = { dbFindTitleSources };

        const result = await createService().discover({
            title: 'Dune',
            currentPlaylistId: 'playlist-0',
        });

        expect(result.sources).toEqual([]);
        expect(dbFindTitleSources).toHaveBeenCalledTimes(1);
    });

    // C614 A: the worker offers the copies « N'afficher que le français »
    // hides beside the film open in the playlist — it has to know which one.
    it('tells the worker which film is open in its playlist', async () => {
        const dbFindTitleSources = jest.fn().mockResolvedValue([]);
        (window as { electron?: unknown }).electron = { dbFindTitleSources };

        await createService().discover({
            title: 'Dune',
            currentPlaylistId: 'playlist-0',
            currentContentId: 501,
        });
        await createService().discover({
            title: 'Dune',
            currentPlaylistId: 'playlist-0',
        });
        await createService().discover({
            title: 'Foundation',
            kind: 'series',
            currentPlaylistId: 'playlist-0',
            currentContentId: 501,
        });

        expect(
            dbFindTitleSources.mock.calls.map(([request]) => request)
        ).toEqual([
            {
                title: 'Dune',
                year: null,
                excludePlaylistId: 'playlist-0',
                keepContentId: null,
                currentContentId: 501,
            },
            {
                title: 'Dune',
                year: null,
                excludePlaylistId: 'playlist-0',
                keepContentId: null,
                currentContentId: null,
            },
            {
                title: 'Foundation',
                kind: 'series',
                year: null,
                excludePlaylistId: 'playlist-0',
                keepContentId: null,
                currentContentId: 501,
            },
        ]);
    });
});

// The phone app has no database (4.34): the lists it keeps answer.
describe('VodSourceDiscoveryService — the phone app', () => {
    const page = globalThis as { AuroraPhone?: object };
    const request = { title: 'Dune', currentPlaylistId: 'playlist-1' };
    const findFilmSources = jest.fn();

    beforeEach(() => {
        findFilmSources.mockReset().mockResolvedValue([
            {
                playlistId: 'playlist-2',
                playlistName: 'Autre',
                categoryId: 201,
                xtreamId: 7,
                title: 'FR - Dune 4K',
                posterUrl: null,
                matchConfidence: 'exact',
                year: null,
                categoryNames: ['FR | Films'],
            },
        ]);
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                { provide: XTREAM_DATA_SOURCE, useValue: { findFilmSources } },
            ],
        });
    });

    afterEach(() => {
        delete page.AuroraPhone;
    });

    it('offers the copies found in the lists it keeps', async () => {
        page.AuroraPhone = { tell: jest.fn() };
        const service = TestBed.inject(VodSourceDiscoveryService);

        expect(service.isAvailable).toBe(true);
        const { sources } = await service.discover(request);

        expect(findFilmSources.mock.calls).toEqual([[request]]);
        expect(sources).toEqual([
            expect.objectContaining({
                id: 'playlist-2:xtream:7',
                contentId: 7,
                categoryLanguage: 'FR',
            }),
        ]);
    });

    it('asks nothing in a browser', async () => {
        const service = TestBed.inject(VodSourceDiscoveryService);

        expect(service.isAvailable).toBe(false);
        await expect(service.discover(request)).resolves.toMatchObject({
            sources: [],
        });
        expect(findFilmSources).not.toHaveBeenCalled();
    });
});
