import { TestBed } from '@angular/core/testing';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import type {
    VodSourceCandidate,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import {
    VOD_SOURCE_AHEAD_FRESH_MS,
    VOD_SOURCE_ANSWER_FRESH_MS,
    VodSourceResolverService,
} from './vod-source-resolver.service';

const COPY: VodSourceCandidate = {
    id: 'playlist-2:xtream:902',
    playlistId: 'playlist-2',
    playlistName: 'Playlist 2',
    portalType: 'xtream',
    contentId: 902,
    rawTitle: 'Synthetic film',
    matchConfidence: 'exact',
    year: 1999,
};
const ACCOUNT = {
    id: 'playlist-2',
    serverUrl: 'http://synthetic.test',
    username: 'user',
    password: 'old',
};
const ANSWER = {
    info: {},
    movie_data: { stream_id: 902, container_extension: 'mkv' },
};
const settle = () => new Promise((resolve) => setTimeout(resolve));

/**
 * 5-FICHES-AUTRE-VERSION-AVANT-LE-CLIC-F4: « Play here » on another version
 * plays what its account said before the click, and never asks it twice.
 */
describe('VodSourceResolverService', () => {
    const getPlaylist = jest.fn();
    const getVodInfo = jest.fn();
    let now = 0;
    let resolver: VodSourceResolverService;

    beforeEach(() => {
        now = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        getPlaylist.mockReset().mockResolvedValue(ACCOUNT);
        getVodInfo.mockReset().mockResolvedValue(ANSWER);
        TestBed.configureTestingModule({
            providers: [
                { provide: XTREAM_DATA_SOURCE, useValue: { getPlaylist } },
                { provide: XtreamApiService, useValue: { getVodInfo } },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        constructVodUrl: (
                            _credentials: unknown,
                            { movie_data: file }: XtreamVodDetails
                        ) =>
                            file?.container_extension
                                ? `http://synthetic.test/${file.stream_id}.${file.container_extension}`
                                : '',
                    },
                },
            ],
        });
        resolver = TestBed.inject(VodSourceResolverService);
    });

    afterEach(() => jest.restoreAllMocks());

    it('plays a version just checked without asking its account again, for a minute', async () => {
        const checked = await resolver.resolve(COPY);
        const played = await resolver.resolve(COPY, { startTime: 12 });
        expect(played?.playback).toEqual({
            ...checked?.playback,
            startTime: 12,
        });
        expect(played?.playback.streamUrl).toBe(
            'http://synthetic.test/902.mkv'
        );
        expect(getVodInfo).toHaveBeenCalledTimes(1);

        now += VOD_SOURCE_ANSWER_FRESH_MS;
        await resolver.resolve(COPY);
        expect(getVodInfo).toHaveBeenCalledTimes(2);
    });

    it('gives the click what was asked before it, on its way: the account and its row read once', async () => {
        let land: (answer: unknown) => void = () => undefined;
        getVodInfo.mockReturnValue(new Promise((resolve) => (land = resolve)));
        // The pointer rests on the button, then presses it.
        resolver.askAhead(COPY);
        resolver.askAhead(COPY);
        const played = resolver.resolve(COPY);
        await settle();
        land(ANSWER);

        expect((await played)?.playback.streamUrl).toBe(
            'http://synthetic.test/902.mkv'
        );
        expect(getVodInfo).toHaveBeenCalledTimes(1);
        expect(getPlaylist).toHaveBeenCalledTimes(1);
        // Taken once: the row of the account is read again after it.
        await resolver.resolve(COPY);
        expect(getPlaylist).toHaveBeenCalledTimes(2);
    });

    it('asks again an account that failed before the click, or named no file', async () => {
        getVodInfo.mockRejectedValueOnce(new Error('down'));
        resolver.askAhead(COPY);
        await settle();
        expect(await resolver.resolve(COPY)).not.toBeNull();
        expect(getVodInfo).toHaveBeenCalledTimes(2);

        now += VOD_SOURCE_ANSWER_FRESH_MS;
        getVodInfo.mockResolvedValueOnce({ info: [] });
        expect(await resolver.resolve(COPY)).toBeNull();
        expect(await resolver.resolve(COPY)).not.toBeNull();
        expect(getVodInfo).toHaveBeenCalledTimes(4);
    });

    it('never plays a version with an account edited since it was asked', async () => {
        resolver.askAhead(COPY);
        await settle();
        getPlaylist.mockResolvedValue({ ...ACCOUNT, password: 'new' });
        now += VOD_SOURCE_AHEAD_FRESH_MS;
        await resolver.resolve(COPY);
        expect(getVodInfo).toHaveBeenCalledTimes(2);
        expect(getVodInfo).toHaveBeenLastCalledWith(
            expect.objectContaining({ password: 'new' }),
            902
        );
    });
});
