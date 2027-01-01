import {
    classifyShakaPlaybackIssue,
    createPlaybackDiagnostic,
    createPlaybackSourceMetadata,
    InlinePlaybackPlayer,
    MpegTsPlaybackEngineDetails,
    MpegTsPlaybackEngineType,
    type PlaybackDiagnostic,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    SHAKA_ERROR_CATEGORY,
    SHAKA_ERROR_CODE,
    SHAKA_ERROR_SEVERITY,
    ShakaPlaybackDisposition,
} from '@iptvnator/playback/util';
import {
    AUDIO_RELAY_SILENCE_SECONDS,
    HtmlVideoAudioRelay,
} from '../html-video-player/html-video-audio-relay';
import { forgetSoundlessFilms } from '../html-video-player/html-video-audio-relay-sound';
import {
    forgetNoPictureFilms,
    NO_PICTURE_GRACE_MS,
    NO_PICTURE_POLL_MS,
} from '../html-video-player/html-video-no-picture';
import { emitMpegTsPlaybackError } from '../html-video-player/html-video-player-diagnostics';
import {
    forgetPhoneFilms,
    headersOf,
    isToCount,
    PHONE_FILMS_KEPT,
    PhoneFilms,
} from './phone-films';
import type { FilmHeaders } from './phone-video.model';

const FILM = 'http://provider.test/movie/film.mkv';

describe('PhoneFilms: which films Android’s player takes (4.19)', () => {
    /** Where the view above wants the film. */
    const WANTED = 42;
    let video: HTMLVideoElement;
    /** What the element says of itself. */
    let element: Record<string, unknown>;
    let film: string | null;
    let headers: FilmHeaders;
    let audioCodec: string | null;
    let videoNalLengthSize: number | null;
    let there: boolean;
    /** Who has the film now. */
    let by: 'page' | 'phone' | null;
    let refused: boolean;
    let live: boolean;
    let askPlace: jest.Mock;
    let play: jest.Mock;
    let say: jest.Mock;
    let films: PhoneFilms;

    beforeEach(() => {
        video = document.createElement('video');
        element = { readyState: 0, currentTime: 0 };
        for (const name of [
            'readyState',
            'currentTime',
            'audioTracks',
            'videoWidth',
            'webkitAudioDecodedByteCount',
            'webkitVideoDecodedByteCount',
        ]) {
            Object.defineProperty(video, name, { get: () => element[name] });
        }
        film = FILM;
        headers = {};
        audioCodec = null;
        videoNalLengthSize = null;
        there = true;
        by = null;
        refused = live = false;
        askPlace = jest.fn().mockResolvedValue('free');
        say = jest.fn();
        // As the player does, at each start of a film.
        play = jest.fn((at?: number) => {
            films.opens(at);
            by = films.takes() ? 'phone' : 'page';
            refused = false;
            element = { readyState: 0, currentTime: 0 };
        });
        films = new PhoneFilms({
            phone: {
                isThere: () => there,
                plays: () => by === 'phone',
                refused: () => refused,
            },
            video: () => video,
            film: () => film,
            headers: () => headers,
            isLive: () => live,
            audioCodec: () => audioCodec,
            videoNalLengthSize: () => videoNalLengthSize,
            startTime: () => WANTED,
            askPlace: () => askPlace,
            play,
            say,
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        forgetPhoneFilms();
        forgetSoundlessFilms();
        forgetNoPictureFilms();
    });

    const metadata = createPlaybackSourceMetadata({
        url: FILM,
        player: InlinePlaybackPlayer.Html5,
    });
    const failure = (code: PlaybackDiagnosticCode) =>
        createPlaybackDiagnostic({
            code,
            source: PlaybackDiagnosticSource.Native,
            metadata,
        });
    const UNREADABLE = failure(PlaybackDiagnosticCode.UnsupportedContainer);

    /** The account answers in its own time. */
    const answered = () => new Promise((resolve) => setTimeout(resolve));

    // Its page played one sound of a film, and listed neither the others nor
    // its subtitles (Hugo, 29 Dec 2026).
    it('counts the languages of an .mkv once, and takes the one the page would not list whole', async () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const filmLanguages = jest.fn();
        const app = { tell: jest.fn(), player: true };
        page.AuroraPhone = { ...app, filmLanguages };
        const counts = (sounds: number, subtitles: number, address?: string) =>
            filmLanguages.mockResolvedValueOnce({ sounds, subtitles, address });
        /** For so many seconds of silence (`PhoneFilmSilence`). */
        const count = () => films.countsFirst(12);
        const counted = async () => {
            const said = await count();
            return said && 'more' in said ? said.more : said;
        };
        try {
            by = 'page';
            counts(1, 0, '/film?u=1');
            // The page goes on where they were read.
            await expect(count()).resolves.toEqual({
                more: false,
                address: '/film?u=1',
            });
            expect(filmLanguages).toHaveBeenLastCalledWith(FILM, 12);
            expect(count()).toBeNull();

            // Its provider says nothing, or the app could not tell: asked
            // again the next time.
            film = 'http://provider.test/movie/2.mkv?token=a.b';
            const silence = { silent: true };
            filmLanguages.mockResolvedValueOnce(silence);
            await expect(counted()).resolves.toBe(silence);
            filmLanguages.mockResolvedValueOnce(null);
            await expect(counted()).resolves.toBe(false);
            filmLanguages.mockRejectedValueOnce(new Error('gone'));
            await expect(counted()).resolves.toBe(false);
            counts(1, 1);
            await expect(counted()).resolves.toBe(true);
            film = 'http://provider.test/movie/3.mkv';
            counts(2, 0);
            await expect(counted()).resolves.toBe(true);

            expect(films.playWhole('languages')).toBe(true);
            expect(play).toHaveBeenLastCalledWith(WANTED);
            expect(by).toBe('phone');
            // Chosen again, Android has it at once.
            films.opens();
            expect(films.takes()).toBe(true);
            // It cannot open it: the page plays it, and nothing more is asked.
            refused = true;
            expect(films.makesUpFor(UNREADABLE)).toBe(true);
            expect(by).toBe('page');
            expect(count()).toBeNull();
            // Clicked again, the page may ask for it ahead (`FilmAhead`).
            expect(isToCount(film)).toBe(false);

            // Nor of any other: a channel, another container, a film kept
            // here, an app from before, a browser.
            film = 'http://provider.test/movie/4.mkv';
            live = true;
            expect(count()).toBeNull();
            live = false;
            for (const other of [
                'http://provider.test/movie/film.mp4',
                'http://provider.test/a.mkv/film.mp4?name=b.mkv',
                'blob:http://127.0.0.1/film.mkv',
            ]) {
                film = other;
                expect(count()).toBeNull();
            }
            film = 'http://provider.test/movie/4.mkv';
            page.AuroraPhone = app;
            expect(count()).toBeNull();
            there = false;
            page.AuroraPhone = { ...app, filmLanguages };
            expect(count()).toBeNull();
            expect(filmLanguages).toHaveBeenCalledTimes(6);
        } finally {
            delete page.AuroraPhone;
        }
    });

    it('takes the ones announced with a sound or a picture the page cannot read, and nothing else', () => {
        expect(films.takes()).toBe(false);
        audioCodec = 'aac';
        expect(films.takes()).toBe(false);
        audioCodec = 'dts';
        expect(films.takes()).toBe(true);

        // A channel's list; then a browser, or an app without a player.
        film = null;
        expect(films.takes()).toBe(false);
        film = FILM;
        there = false;
        expect(films.takes()).toBe(false);
        there = true;
        jest.spyOn(video, 'canPlayType').mockReturnValue('probably');
        expect(films.takes()).toBe(false);

        // Dragon Ball Z.
        videoNalLengthSize = 3;
        expect(films.takes()).toBe(true);
        videoNalLengthSize = null;

        // A programme kept on the phone (6.5): the page jumps nowhere in it.
        const kept = `http://127.0.0.1:41000/kept/${'0a'.repeat(16)}/17`;
        for (const [url, isAndroids] of [
            [`${kept}.mkv`, false],
            [`${kept}.ts`, true],
            ['http://provider.test/movie/film.ts', false],
        ] as const) {
            film = url;
            expect([url, films.takes()]).toEqual([url, isAndroids]);
        }
    });

    it.each([
        PlaybackDiagnosticCode.MediaDecodeError,
        PlaybackDiagnosticCode.BrowserAccessError,
    ])(
        'one the page cannot read (%s) opens again with Android where it was, its place asked for first',
        async (code) => {
            play();
            expect([by, films.startTime()]).toEqual(['page', WANTED]);
            element = { readyState: 4, currentTime: 62 };
            expect(films.makesUpFor(failure(code))).toBe(true);
            expect(askPlace).toHaveBeenCalledTimes(1);
            expect(play).toHaveBeenCalledTimes(1);
            await answered();
            expect(play).toHaveBeenLastCalledWith(62);
            expect([by, films.startTime()]).toEqual(['phone', 62]);
            expect(say).not.toHaveBeenCalled();

            // Opened again from its page: where the page says, by Android at once.
            play();
            expect([by, films.startTime()]).toEqual(['phone', WANTED]);

            // Android cannot either: it is said, and tried no more.
            refused = true;
            expect(films.makesUpFor(UNREADABLE)).toBe(false);
            expect(play).toHaveBeenCalledTimes(3);
            expect(films.takes()).toBe(false);
        }
    );

    it.each(['full', 'unreachable'])(
        'its place not free (%s): nothing opens, and its failure is said',
        async (place) => {
            askPlace.mockResolvedValue(place);
            play();
            expect(films.makesUpFor(UNREADABLE)).toBe(true);
            await answered();
            expect(play).toHaveBeenCalledTimes(1);
            expect(say.mock.calls).toEqual([[UNREADABLE]]);
            expect(films.takes()).toBe(false);
        }
    );

    it('one the page was reading when Chromium refused its sound holds that place itself: Android has it, nothing asked nor said', async () => {
        const { FormatUnsupported, MediaMseError } =
            MpegTsPlaybackEngineDetails;
        const told = jest.fn((issue: PlaybackDiagnostic) =>
            films.makesUpFor(issue)
        );
        const fails = (details: MpegTsPlaybackEngineDetails) =>
            emitMpegTsPlaybackError(
                FILM,
                { type: MpegTsPlaybackEngineType.Media, details, info: {} },
                told
            );
        askPlace.mockResolvedValue('full');
        play();
        // No video at all: a server that refuses may answer a page of text.
        fails(FormatUnsupported);
        await answered();
        expect([askPlace, say].map(({ mock }) => mock.calls.length)).toEqual([
            1, 1,
        ]);
        expect(by).toBe('page');

        fails(MediaMseError);
        expect(told.mock.results.map(({ value }) => value)).toEqual([
            true,
            true,
        ]);
        // Never inside the engine's own event: it still reads what it got.
        expect(play).toHaveBeenCalledTimes(1);
        await answered();
        expect(play).toHaveBeenLastCalledWith(WANTED);
        expect(by).toBe('phone');
        expect(askPlace).toHaveBeenCalledTimes(1);
        expect(say).toHaveBeenCalledTimes(1);
    });

    it('something else opened before the account answered: that film is forgotten', async () => {
        play();
        films.makesUpFor(UNREADABLE);
        film = 'http://provider.test/movie/other.mkv';
        play();
        await answered();
        expect(play).toHaveBeenCalledTimes(2);
        expect(say).not.toHaveBeenCalled();
    });

    it('a cut is no reason to change players, nor an answer without a byte', () => {
        const cut = failure(PlaybackDiagnosticCode.NetworkError);
        const empty = { ...UNREADABLE, sourceAnsweredEmpty: true as const };
        play();
        expect(films.makesUpFor(cut)).toBe(false);
        expect(films.makesUpFor(empty)).toBe(false);
        audioCodec = 'dts';
        play();
        expect(by).toBe('phone');
        expect(films.makesUpFor(cut)).toBe(false);
        expect(askPlace).not.toHaveBeenCalled();
        expect(play).toHaveBeenCalledTimes(2);
    });

    // APK-MOBILE.md, 4.23: Shaka has one word for a server that lets no page read it, and for one out of reach.
    it('a DASH that never answered the page is Android’s to ask, its place first; refused, or cut once it was read, it is not', async () => {
        const { BAD_HTTP_STATUS, HTTP_ERROR } = SHAKA_ERROR_CODE;
        const stops = (code: number) =>
            classifyShakaPlaybackIssue(
                {
                    code,
                    category: SHAKA_ERROR_CATEGORY.NETWORK,
                    severity: SHAKA_ERROR_SEVERITY.CRITICAL,
                },
                metadata,
                ShakaPlaybackDisposition.Terminal
            ) as PlaybackDiagnostic;
        play();
        expect(films.makesUpFor(stops(BAD_HTTP_STATUS))).toBe(false);
        element = { readyState: 4, currentTime: 62 };
        expect(films.makesUpFor(stops(HTTP_ERROR))).toBe(false);
        expect(askPlace).not.toHaveBeenCalled();

        element = { readyState: 0, currentTime: 0 };
        expect(films.makesUpFor(stops(HTTP_ERROR))).toBe(true);
        expect(askPlace).toHaveBeenCalledTimes(1);
        await answered();
        expect(play).toHaveBeenLastCalledWith(WANTED);
        expect(by).toBe('phone');

        // Out of Android's reach too: that is said, and nothing opens again.
        const cut = failure(PlaybackDiagnosticCode.NetworkError);
        expect(films.makesUpFor(cut)).toBe(false);
        expect(play).toHaveBeenCalledTimes(2);
    });

    it('a channel is taken once it was seen mute, never for what is announced, and at its present', () => {
        live = true;
        audioCodec = 'dts';
        play();
        expect([by, films.mayTake()]).toEqual(['page', true]);
        element = { readyState: 4, currentTime: 62 };
        expect(films.playWhole('sound')).toBe(true);
        expect(play).toHaveBeenLastCalledWith(0);
        expect([by, films.mayTake()]).toEqual(['phone', false]);
        // The page just let it go; the next time, nobody had it.
        expect([films.startTime(), films.changedHands()]).toEqual([0, true]);
        play();
        expect([by, films.changedHands()]).toEqual(['phone', false]);
    });

    it('one Android cannot open goes back to the page, once', () => {
        audioCodec = 'dts';
        play();
        refused = true;
        expect(films.makesUpFor(UNREADABLE)).toBe(true);
        expect(play).toHaveBeenLastCalledWith(WANTED);
        expect(by).toBe('page');

        // Mute there, as before; and unreadable there too, it is said.
        expect(films.playWhole('sound')).toBe(false);
        expect(films.makesUpFor(UNREADABLE)).toBe(false);
        play();
        expect(by).toBe('page');
    });

    // APK-MOBILE.md, 4.22: no page can send them.
    it('one whose provider wants headers is Android’s at once, a channel too; only what it holds may send it to the page', () => {
        headers = { 'User-Agent': 'MAG250' };
        for (const isLive of [true, false]) {
            live = isLive;
            play();
            expect(by).toBe('phone');
            // Android showed nothing of it: the page would be refused.
            expect(films.takesBack()).toBe(false);
        }
        expect(films.makesUpFor(UNREADABLE)).toBe(false);
        expect(play).toHaveBeenCalledTimes(2);

        refused = true;
        expect(films.makesUpFor(UNREADABLE)).toBe(true);
        expect(by).toBe('page');
        expect(askPlace).not.toHaveBeenCalled();
    });

    const REFERER = 'https://tv.test/watch?on=1';
    it.each<[string, Parameters<typeof headersOf>[0], FilmHeaders]>([
        ['nothing', undefined, {}],
        ['nothing but blanks', { 'user-agent': ' ', referrer: '' }, {}],
        [
            'all three',
            {
                'user-agent': ' MAG250 ',
                referrer: REFERER,
                origin: 'https://box.test',
            },
            {
                'User-Agent': 'MAG250',
                Referer: REFERER,
                Origin: 'https://box.test',
            },
        ],
        [
            'a « Referer », its « Origin » with it',
            { referrer: REFERER },
            { Referer: REFERER, Origin: 'https://tv.test' },
        ],
        ['one that is no address', { referrer: 'tv' }, { Referer: 'tv' }],
        ['another one hidden inside', { 'user-agent': 'a\r\nCookie: b' }, {}],
    ])('its headers, from a list that says %s', (_, said, sent) => {
        expect(headersOf(said)).toEqual(sent);
    });

    it('remembers so many films, the oldest forgotten', async () => {
        const url = (i: number) => `http://provider.test/movie/${i}.mkv`;
        for (let i = 0; i <= PHONE_FILMS_KEPT; i += 1) {
            film = url(i);
            play();
            films.makesUpFor(UNREADABLE);
            await answered();
        }
        film = url(0);
        expect(films.takes()).toBe(false);
        film = url(1);
        expect(films.takes()).toBe(true);
    });

    describe('one the page plays without its sound, or its picture', () => {
        let relay: HtmlVideoAudioRelay;

        beforeEach(() => {
            relay = new HtmlVideoAudioRelay({
                video,
                getStartTime: () => films.startTime(),
                onChange: () => undefined,
                play: () => undefined,
                // The phone app has no PC behind it.
                bridge: () => null,
                playElsewhere: (missing) => films.playWhole(missing),
            });
            relay.attach();
            play();
            relay.watch({ url: FILM });
        });

        afterEach(() => relay.destroy());

        const readAt = (currentTime: number, more = {}) => {
            element = { readyState: 4, currentTime, ...more };
            video.dispatchEvent(new Event('loadedmetadata'));
        };
        const goesOnTo = (currentTime: number) => {
            element['currentTime'] = currentTime;
            video.dispatchEvent(new Event('timeupdate'));
        };

        it('goes to Android as soon as it is read without a sound, and only where Android has a player', () => {
            there = false;
            readAt(WANTED, { audioTracks: { length: 0 } });
            expect(play).toHaveBeenCalledTimes(1);
            there = true;
            expect(films.takes()).toBe(false);

            readAt(WANTED, { audioTracks: { length: 0 } });
            expect(play).toHaveBeenLastCalledWith(WANTED);
            expect(by).toBe('phone');
            // Its next start too.
            play();
            expect(by).toBe('phone');
        });

        it('goes there after a few silent seconds, where the element lists no sound', () => {
            readAt(WANTED, {
                webkitAudioDecodedByteCount: 0,
                webkitVideoDecodedByteCount: 9000,
            });
            const heardBy = WANTED + AUDIO_RELAY_SILENCE_SECONDS;
            goesOnTo(heardBy - 1);
            expect(play).toHaveBeenCalledTimes(1);
            goesOnTo(heardBy);
            expect(play).toHaveBeenLastCalledWith(heardBy);
            expect(by).toBe('phone');
        });

        it('goes there when its picture never comes', () => {
            jest.useFakeTimers();
            video.getVideoPlaybackQuality = () => ({
                creationTime: 0,
                corruptedVideoFrames: 0,
                droppedVideoFrames: 0,
                totalVideoFrames: 0,
            });
            let bytes = 0;
            element = {
                readyState: 1,
                currentTime: WANTED,
                audioTracks: { length: 1 },
                videoWidth: 640,
                get webkitVideoDecodedByteCount() {
                    return (bytes += 1);
                },
            };
            video.dispatchEvent(new Event('loadedmetadata'));
            jest.advanceTimersByTime(NO_PICTURE_GRACE_MS);
            expect(play).toHaveBeenCalledTimes(1);
            jest.advanceTimersByTime(2 * NO_PICTURE_POLL_MS);
            expect(play).toHaveBeenLastCalledWith(WANTED);
            expect(by).toBe('phone');
        });
    });
});
