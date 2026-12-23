import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import {
    PlaceAfterCutService,
    xtreamAccountOfStream,
} from './place-after-cut.service';

const FILM = 'http://x.example:8080/movie/u/p%40ss/9.mkv';

/** 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B): may a film just cut start again? */
describe('PlaceAfterCutService', () => {
    const getAccountInfo = jest.fn();
    const downloads = signal<{ status: string; url: string }[]>([]);

    beforeEach(() => {
        downloads.set([]);
        getAccountInfo.mockReset();
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                { provide: DownloadsService, useValue: { downloads } },
            ],
        });
    });

    const ask = (userInfo: unknown, streamUrl = FILM) => {
        getAccountInfo.mockResolvedValue({ user_info: userInfo });
        return TestBed.inject(PlaceAfterCutService).ask({
            streamUrl,
            userAgent: 'VLC',
        });
    };

    it('asks the account the address carries, once, never the film', async () => {
        await expect(
            ask({ active_cons: '0', max_connections: '1' })
        ).resolves.toBe('free');
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://x.example:8080',
                username: 'u',
                password: 'p@ss',
                userAgent: 'VLC',
            },
            expect.objectContaining({ suppressErrorLog: true })
        );
    });

    it.each([
        // One place, one taken: whoever cut the film.
        ['full', { active_cons: '1', max_connections: '1' }],
        ['free', { active_cons: '1', max_connections: '2' }],
        ['full', { active_cons: 2, max_connections: 2 }],
        // The plan or the count unsaid: nothing to go by.
        ['unknown', { active_cons: '1', max_connections: '0' }],
        ['unknown', { max_connections: '1' }],
    ])('says « %s » for %j', async (place, userInfo) => {
        await expect(ask(userInfo)).resolves.toBe(place);
    });

    it('counts a download of this account as ours, not another one', async () => {
        const full = { active_cons: '1', max_connections: '1' };
        downloads.set([
            { status: 'downloading', url: 'http://y.example/movie/a/b/1.mkv' },
            { status: 'paused', url: FILM },
        ]);
        await expect(ask(full)).resolves.toBe('full');
        downloads.set([{ status: 'downloading', url: FILM }]);
        await expect(ask(full)).resolves.toBe('free');
    });

    it('says « unreachable » when the provider gives nothing', async () => {
        await expect(ask(undefined)).resolves.toBe('unreachable');
        getAccountInfo.mockRejectedValue(new Error('down'));
        await expect(
            TestBed.inject(PlaceAfterCutService).ask({ streamUrl: FILM })
        ).resolves.toBe('unreachable');
    });

    it.each([
        'https://example.com/films/42.mkv',
        'http://x.example/movie/u/p',
        'file:///D:/movie/u/p/9.mkv',
        '',
    ])('asks nothing for an address without an account: %s', async (url) => {
        await expect(ask({}, url)).resolves.toBe('unknown');
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('reads an episode, a replay and a server under a path', () => {
        for (const [url, serverUrl] of [
            ['http://x.example/series/u/p/3.mp4', 'http://x.example'],
            [
                'http://x.example/timeshift/u/p/60/2026-12-22:20-00/7.ts',
                'http://x.example',
            ],
            ['https://x.example/tv/movie/u/p/3.mp4', 'https://x.example/tv'],
        ])
            expect(xtreamAccountOfStream({ streamUrl: url })).toEqual(
                expect.objectContaining({
                    serverUrl,
                    username: 'u',
                    password: 'p',
                })
            );
    });
});
