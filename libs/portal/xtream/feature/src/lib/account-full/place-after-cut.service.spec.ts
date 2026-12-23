import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import {
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import { PlaceAfterCutService } from './place-after-cut.service';

const FILM = 'http://x.example:8080/movie/u/p%40ss/9.mkv';

/** 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B): may a film just cut start again? */
describe('PlaceAfterCutService', () => {
    const getAccountInfo = jest.fn();
    const downloads = signal<{ status: string; url: string }[]>([]);
    /** What this app stopped, and what his PC did once asked. */
    let stopped: string[];
    let elsewhere: string[];
    const refreshElsewhereStops = jest.fn();

    beforeEach(() => {
        downloads.set([]);
        getAccountInfo.mockReset();
        stopped = [];
        elsewhere = [];
        refreshElsewhereStops.mockReset().mockResolvedValue(undefined);
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                { provide: DownloadsService, useValue: { downloads } },
                {
                    provide: PlayingStreamsService,
                    useValue: { stoppedWithin: () => stopped },
                },
                {
                    provide: PlayingAnywhereService,
                    useValue: {
                        elsewhereStoppedWithin: () => elsewhere,
                        refreshElsewhereStops,
                    },
                },
            ],
        });
    });

    const ask = (userInfo: unknown, streamUrl = FILM, letGo?: boolean) => {
        getAccountInfo.mockResolvedValue({ user_info: userInfo });
        return TestBed.inject(PlaceAfterCutService).ask({
            streamUrl,
            userAgent: 'VLC',
            letGo,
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

    // APK-MOBILE.md, 3.19: the provider counts a stream five minutes more.
    it('takes this app’s own stops out for a channel it let go, never for a cut one', async () => {
        const full = { active_cons: '1', max_connections: '1' };
        const channel = 'http://x.example:8080/live/u/p%40ss/7.ts';
        stopped = [channel];
        await expect(ask(full, channel, true)).resolves.toBe('free');
        expect(refreshElsewhereStops).not.toHaveBeenCalled();
        await expect(ask(full, channel)).resolves.toBe('full');
        expect(refreshElsewhereStops).not.toHaveBeenCalled();

        // Somebody else as well: one more than ours.
        const two = { active_cons: '2', max_connections: '1' };
        await expect(ask(two, channel, true)).resolves.toBe('full');
        // Another account's stop is nobody's place here.
        stopped = ['http://y.example/live/a/b/7.ts'];
        await expect(ask(full, channel, true)).resolves.toBe('full');
    });

    it('asks his PC for its stops before it says « full » of a channel let go', async () => {
        refreshElsewhereStops.mockImplementation(async () => {
            elsewhere = [FILM];
        });
        await expect(
            ask({ active_cons: '1', max_connections: '1' }, FILM, true)
        ).resolves.toBe('free');
        expect(refreshElsewhereStops).toHaveBeenCalledTimes(1);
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
});
