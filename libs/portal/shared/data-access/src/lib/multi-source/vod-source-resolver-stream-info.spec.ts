import { TestBed } from '@angular/core/testing';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import type {
    VodSourceCandidate,
    XtreamSerieEpisode,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import {
    VOD_SOURCE_AHEAD_FRESH_MS,
    VOD_SOURCE_ANSWER_FRESH_MS,
    VodSourceResolverService,
    readStreamInfo,
    readVideoNalLengthSize,
} from './vod-source-resolver.service';

/**
 * Xtream panels disagree about the shape of `info.video` / `info.audio`.
 *
 * The declared shape is a string array and that is what the mock server and
 * many panels send; others send the ffprobe object. Reading only one of them
 * loses the provider's codec on every response of the other kind.
 *
 * What the array shape carries is a CODEC and nothing else — no language — so
 * it can never feed the "dub may differ" warning. That is the honest outcome
 * rather than a gap: a codec cannot tell one dub from another.
 */
describe('readStreamInfo', () => {
    it('reads the declared array shape', () => {
        expect(readStreamInfo(['H.264'])).toEqual({ codec_name: 'H.264' });
        expect(readStreamInfo(['AAC'])).toEqual({ codec_name: 'AAC' });
    });

    it('reads the ffprobe object shape, dimensions included', () => {
        expect(
            readStreamInfo({ codec_name: 'hevc', width: 3840, height: 2160 })
        ).toEqual({ codec_name: 'hevc', width: 3840, height: 2160 });
    });

    it('skips blank entries rather than stating an empty codec', () => {
        expect(readStreamInfo(['', '   ', 'H.264'])).toEqual({
            codec_name: 'H.264',
        });
    });

    it('trims, since the value is published as a fact', () => {
        expect(readStreamInfo([' H.264 '])).toEqual({ codec_name: 'H.264' });
    });

    it('finds no language in the declared array shape', () => {
        // The shape the repo's own mock sends. It states a codec, so the dub
        // warning stays silent on every source that arrives this way — which
        // is most of them, and is correct: AAC says nothing about which dub
        // this is.
        const audio = readStreamInfo(['AAC']);

        expect(audio?.language).toBeUndefined();
        expect(audio?.tags?.language).toBeUndefined();
    });

    it('reads the language out of ffprobe tags when a panel sends them', () => {
        expect(
            readStreamInfo({ codec_name: 'ac3', tags: { language: 'rus' } })
                ?.tags?.language
        ).toBe('rus');
        // Some panels hoist it out of `tags`.
        expect(
            readStreamInfo({ codec_name: 'ac3', language: 'eng' })?.language
        ).toBe('eng');
    });

    it('says nothing when the provider said nothing', () => {
        // Empty beats wrong: an absent codec must not become a stated one.
        expect(readStreamInfo([])).toBeUndefined();
        expect(readStreamInfo(['', ' '])).toBeUndefined();
        expect(readStreamInfo(undefined)).toBeUndefined();
        expect(readStreamInfo(null)).toBeUndefined();
        expect(readStreamInfo('H.264')).toBeUndefined();
    });
});

/**
 * 3R-DBZ-NAL-3-OCTETS: the scan's `nal_length_size` of an H.264 picture —
 * a string in the ffprobe object (Dragon Ball Z, episode 1: "3"). The
 * norm (ISO 14496-15) allows 1, 2 or 4; 3 is what Chromium never decodes.
 */
describe('readVideoNalLengthSize', () => {
    it('reads the size of an H.264 picture, string or number', () => {
        expect(
            readVideoNalLengthSize({ codec_name: 'h264', nal_length_size: '3' })
        ).toBe(3);
        expect(
            readVideoNalLengthSize({ codec_name: 'H264', nal_length_size: 4 })
        ).toBe(4);
        expect(
            readVideoNalLengthSize({ codec_name: 'h264', nal_length_size: '1' })
        ).toBe(1);
    });

    it('says nothing of a size out of 1-4 or not a whole number', () => {
        for (const size of ['0', '5', '2.5', 'x', '', null, true, {}]) {
            expect(
                readVideoNalLengthSize({
                    codec_name: 'h264',
                    nal_length_size: size,
                })
            ).toBeUndefined();
        }
    });

    it('says nothing of another codec, nor of a shape without the size', () => {
        expect(
            readVideoNalLengthSize({ codec_name: 'hevc', nal_length_size: '4' })
        ).toBeUndefined();
        expect(readVideoNalLengthSize({ codec_name: 'h264' })).toBeUndefined();
        expect(readVideoNalLengthSize(['H.264'])).toBeUndefined();
        expect(readVideoNalLengthSize(null)).toBeUndefined();
        expect(readVideoNalLengthSize(undefined)).toBeUndefined();
        expect(readVideoNalLengthSize('h264')).toBeUndefined();
    });
});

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
    const getSeriesInfo = jest.fn();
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
                {
                    provide: XtreamApiService,
                    useValue: { getVodInfo, getSeriesInfo },
                },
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
                        constructEpisodeUrl: (
                            { username }: { username: string },
                            { id, container_extension }: XtreamSerieEpisode
                        ) =>
                            `http://synthetic.test/${username}/${id}.${container_extension}`,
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

    it('says a film’s picture and its number without a word when the account cannot', async () => {
        const film = { contentId: 902, playlistId: 'playlist-2' };
        const states = (info: unknown) => {
            now += VOD_SOURCE_ANSWER_FRESH_MS;
            getVodInfo.mockResolvedValueOnce({ ...ANSWER, info });
            return resolver.stated(film);
        };
        expect(
            await states({
                tmdb_id: '438631',
                video: { height: '800', width: 1920 },
            })
        ).toEqual({ height: 800, tmdbId: 438631, width: 1920 });
        expect(getVodInfo).toHaveBeenLastCalledWith(
            expect.objectContaining({ username: 'user' }),
            902,
            { suppressErrorLog: true }
        );
        const nothing = { height: null, tmdbId: null, width: null };
        expect(await states({ tmdb_id: 0, video: ['h264'] })).toEqual(nothing);
        expect(await states([])).toEqual(nothing);

        now += VOD_SOURCE_ANSWER_FRESH_MS;
        const warn = jest.spyOn(console, 'warn').mockReturnValue(undefined);
        getVodInfo.mockRejectedValueOnce(new Error('down'));
        expect(await resolver.stated(film)).toBeNull();
        getPlaylist.mockResolvedValueOnce(null);
        expect(await resolver.stated(film)).toBeNull();
        expect(warn).not.toHaveBeenCalled();
    });

    // « Changer de source tout seul » for the series (Hugo, 31 Dec 2026).
    it('gives the files of another copy of a series by their numbers, none by guess', async () => {
        const file = (id: number, episode_num: string, extension = 'mkv') => ({
            id: String(id),
            season: '1',
            episode_num,
            container_extension: extension,
        });
        const info = { name: 'Synthetic series' };
        getSeriesInfo.mockReset().mockResolvedValue({
            info,
            // Two under number 2; number 3 names no file.
            episodes: {
                '1': [file(71, '1'), file(72, '2'), file(73, '2')],
                '2': null,
                '3': [file(74, '3', '')],
            },
        });
        const copy = await resolver.series(COPY);
        expect(getSeriesInfo).toHaveBeenCalledWith(
            expect.objectContaining({ username: 'user', password: 'old' }),
            902,
            { suppressErrorLog: true }
        );
        expect(copy).toMatchObject({ playlist: ACCOUNT, info });
        expect(copy?.episodeAt(1, 1)).toEqual({
            episode: file(71, '1'),
            streamUrl: 'http://synthetic.test/user/71.mkv',
        });
        for (const number of [2, 3, 4])
            expect(copy?.episodeAt(1, number)).toBeNull();

        // Its account does not answer, or is no more: without a word.
        const warn = jest.spyOn(console, 'warn').mockReturnValue(undefined);
        getSeriesInfo.mockRejectedValueOnce(new Error('down'));
        expect(await resolver.series(COPY)).toBeNull();
        getPlaylist.mockResolvedValueOnce(null);
        expect(await resolver.series(COPY)).toBeNull();
        expect(warn).not.toHaveBeenCalled();
    });
});
