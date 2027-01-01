import { HtmlVideoElementSession } from '../html-video-player/html-video-element-session';
import { forgetReadSources } from '../html-video-player/html-video-read-sources';
import {
    NEED_PLAYED_SECONDS,
    neededSpeed,
} from '../html-video-player/slow-playback-watch';
import {
    canJumpNowhere,
    hasSeekableRange,
    mapVideoStatus,
    WEB_VIDEO_EVENTS,
} from '../player-controls/web-video-controls.media-helpers';
import { secondsPlayed } from '../web-video-support/hls-fatal-recovery';
import { PhoneVideo } from './phone-video';
import {
    HEARD_FROM_ANDROID,
    PLAYED_BY_ANDROID,
    type PhoneVideoConfig,
    type PhoneVideoReport,
} from './phone-video.model';

const FILM = 'http://provider.test/movie/film.mkv';

describe('PhoneVideo: the <video> of a film Android plays (4.19)', () => {
    let video: HTMLVideoElement;
    let phone: PhoneVideo;
    let events: string[];
    /** Every order, without its numbers. */
    let orders: Array<[string, Record<string, unknown>]>;
    let last: { film: number; order: number };
    let android: PhoneVideoReport;
    const tell: PhoneVideoConfig['tell'] = (
        name,
        { film, order, ...details }
    ) => {
        last = { film, order };
        orders.push([name, details]);
    };

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
        video = document.createElement('video');
        events = [];
        orders = [];
        for (const type of WEB_VIDEO_EVENTS) {
            video.addEventListener(type, () => events.push(type));
        }
        phone = new PhoneVideo({
            video,
            tell,
            tracksChanged: () => undefined,
        });
        android = {
            film: 0,
            order: 0,
            state: 'opening',
            wanted: false,
            moving: false,
            at: 0,
            duration: null,
            seekable: false,
            heldFrom: 0,
            heldTo: 0,
            width: 0,
            height: 0,
            sounds: [],
            captions: [],
        };
    });

    afterEach(() => {
        phone.remove();
        forgetReadSources();
        jest.useRealTimers();
    });

    /** Android says where it is, our last order carried out unless told. */
    function report(change: Partial<PhoneVideoReport>): void {
        android = { ...android, ...last, ...change };
        phone.hear(android);
    }

    const open = (at: number, length = 0) =>
        phone.open({ url: FILM, at, length, language: 'fr' });

    /** What the page hears of its own orders comes just after them. */
    const later = () => Promise.resolve();

    /** The events since the last time they were read. */
    const heard = () => events.splice(0);
    const told = () => orders.splice(0);

    const READ: Partial<PhoneVideoReport> = {
        state: 'ready',
        duration: 100,
        seekable: true,
        heldTo: 30,
        width: 1920,
        height: 1080,
    };

    /** A film that plays, from its beginning unless told. */
    async function playing(
        change: Partial<PhoneVideoReport> = {},
        length = 0
    ): Promise<void> {
        open(change.at ?? 0, length);
        void video.play();
        report({ ...READ, wanted: true, moving: true, ...change });
        await later();
        heard();
        told();
    }

    it('opens at its place, then says each step in a browser’s own order', async () => {
        open(42);
        expect(told()).toEqual([
            [
                'open',
                {
                    url: FILM,
                    at: 42,
                    speed: 1,
                    volume: 1,
                    language: 'fr',
                    delay: 0,
                    kept: 360,
                },
            ],
        ]);
        expect(video.currentSrc).toBe(FILM);
        expect(video.paused).toBe(true);
        expect(video.duration).toBeNaN();
        expect([video.readyState, video.networkState]).toEqual([0, 2]);
        expect(video.currentTime).toBe(42);
        expect(video.buffered.length).toBe(0);
        expect(() => video.buffered.end(0)).toThrow('No such range');

        const played = video.play();
        expect(video.paused).toBe(false);
        expect(told()).toEqual([['play', {}]]);
        await later();
        expect(heard()).toEqual(['loadstart', 'play', 'waiting']);

        report({ wanted: true, at: 42 });
        expect(heard()).toEqual([]);
        // Its app says what comes: each arrival, once, until there is a picture.
        expect(HEARD_FROM_ANDROID.has(video)).toBe(false);
        for (const [came, says] of [
            [0, []],
            [1, ['progress']],
            [1, []],
            [70_000, ['progress']],
        ] as const) {
            report({ heard: came });
            expect(heard()).toEqual(says);
        }
        expect(HEARD_FROM_ANDROID.has(video)).toBe(true);
        report({ ...READ, state: 'waiting', at: 42, heldTo: 0 });
        expect(heard()).toEqual([
            'durationchange',
            'resize',
            'loadedmetadata',
            'progress',
            'waiting',
        ]);
        expect(video.duration).toBe(100);
        expect([video.videoWidth, video.videoHeight]).toEqual([1920, 1080]);
        expect(video.readyState).toBe(1);
        expect(mapVideoStatus(video)).toBe('loading');
        expect(video.seekable.end(0)).toBe(100);

        report({ state: 'ready', moving: true, heldFrom: 42, heldTo: 60 });
        expect(heard()).toEqual([
            'progress',
            'loadeddata',
            'canplay',
            'playing',
        ]);
        await expect(played).resolves.toBeUndefined();
        expect(video.readyState).toBe(4);
        expect(mapVideoStatus(video)).toBe('playing');
        expect([video.buffered.start(0), video.buffered.end(0)]).toEqual([
            42, 60,
        ]);
        // Said once: the same report again says nothing, nor do more bytes.
        report({});
        report({ heard: 90_000 });
        expect(heard()).toEqual([]);
        await expect(video.play()).resolves.toBeUndefined();
        expect(told()).toEqual([]);
    });

    it('counts the time itself between two reports, at the film’s speed, never past its end', async () => {
        await playing({ at: 10 });
        expect(video.played.length).toBe(0);
        jest.advanceTimersByTime(1000);
        expect(heard()).toEqual(Array(4).fill('timeupdate'));
        expect(video.currentTime).toBeCloseTo(11, 5);
        expect(secondsPlayed(video)).toBeCloseTo(1, 5);

        video.playbackRate = 2;
        jest.advanceTimersByTime(1000);
        expect(video.currentTime).toBeCloseTo(13, 5);
        expect(told()).toEqual([['speed', { speed: 2 }]]);

        // Android's own place wins; and the film stops at its end.
        report({ at: 98 });
        expect(video.currentTime).toBe(98);
        jest.advanceTimersByTime(5000);
        expect(video.currentTime).toBe(100);

        report({ at: 50 });
        jest.advanceTimersByTime(500);
        video.pause();
        jest.advanceTimersByTime(5000);
        expect(video.currentTime).toBeCloseTo(51, 5);
        // 1, 2, 2 and 1: neither its jumps nor its pause; another starts anew.
        expect(secondsPlayed(video)).toBeCloseTo(6, 5);
        open(0);
        expect(secondsPlayed(video)).toBe(0);
    });

    it('says what it asks of the line, for whose fault a stutter is: a film by its weight, a channel by what came', async () => {
        const playsOn = () =>
            jest.advanceTimersByTime((NEED_PLAYED_SECONDS + 1) * 1000);
        await playing({ bytes: 125_000_000 });
        expect(neededSpeed(video)).toBeNull();
        playsOn();
        // 125 MB for its 100 s, wherever it is.
        expect(neededSpeed(video)).toBe(10);
        // Its provider does not say; nor does an app older than the page.
        for (const bytes of [0, undefined]) {
            report({ bytes });
            expect(neededSpeed(video)).toBeNull();
        }

        phone.remove();
        phone = new PhoneVideo({
            video,
            tell,
            tracksChanged: () => undefined,
            stopped: () => true,
        });
        await playing({ duration: null, seekable: false });
        playsOn();
        report({ bytes: 12_500_000, heldTo: 20 });
        expect(neededSpeed(video)).toBe(5);
    });

    it('pauses and goes on at once, whatever Android wrote before', async () => {
        await playing({ at: 10 });
        const before = { ...android };
        video.pause();
        expect(video.paused).toBe(true);
        expect(told()).toEqual([['pause', {}]]);
        await later();
        expect(heard()).toEqual(['timeupdate', 'pause']);
        phone.hear(before);
        expect(video.paused).toBe(true);
        expect(heard()).toEqual([]);

        // Pressed again before Android answered the first.
        const played = video.play();
        await later();
        report({ moving: true, wanted: true });
        await expect(played).resolves.toBeUndefined();
        expect(heard()).toEqual(['play', 'playing']);
    });

    it('a pause drops the « Lecture » that had not played yet', async () => {
        open(0);
        const played = video.play();
        video.pause();
        await expect(played).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('Android pauses it itself (a call), then goes on: the page follows', async () => {
        await playing();
        report({ wanted: false, moving: false, at: 7 });
        expect(video.paused).toBe(true);
        expect(video.currentTime).toBe(7);
        expect(heard()).toEqual(['pause']);
        report({ wanted: true, moving: true });
        expect(video.paused).toBe(false);
        expect(heard()).toEqual(['play', 'playing']);
        expect(told()).toEqual([]);
    });

    it('a jump: at its new place at once, « seeked » once a picture is there', async () => {
        await playing({ at: 10 });
        const before = { ...android, at: 11 };
        video.currentTime = 70;
        expect(video.currentTime).toBe(70);
        expect(video.seeking).toBe(true);
        expect(video.readyState).toBe(1);
        expect(told()).toEqual([['seek', { to: 70 }]]);
        await later();
        expect(heard()).toEqual(['seeking']);

        phone.hear(before);
        expect(video.currentTime).toBe(70);
        report({ state: 'waiting', moving: false, at: 70 });
        expect(video.seeking).toBe(true);
        expect(heard()).toEqual(['waiting']);
        report({ state: 'ready', moving: true, heldTo: 90 });
        expect(video.seeking).toBe(false);
        expect(heard()).toEqual([
            'progress',
            'timeupdate',
            'seeked',
            'canplay',
            'playing',
        ]);

        // Past either end, at the end.
        video.currentTime = -5;
        video.currentTime = 500;
        expect(told()).toEqual([
            ['seek', { to: 0 }],
            ['seek', { to: 100 }],
        ]);
        expect(() => {
            video.currentTime = NaN;
        }).toThrow(TypeError);
    });

    it('a film its server lets jump nowhere, and a channel, stay where they are', async () => {
        await playing({ at: 10, seekable: false });
        expect(canJumpNowhere(video)).toBe(true);
        video.currentTime = 50;
        expect(video.currentTime).toBe(10);

        await playing({ at: 3, duration: null });
        expect(video.duration).toBe(Infinity);
        expect(hasSeekableRange(video)).toBe(false);
        video.currentTime = 50;
        expect(video.currentTime).toBe(3);
        expect(told()).toEqual([]);
    });

    it('a programme watched again, that only the page knows the length of (6.5): it jumps nowhere, and ended, it is what really played', async () => {
        await playing({ at: 3, duration: null, seekable: false }, 60);
        expect(video.duration).toBe(60);
        expect(canJumpNowhere(video)).toBe(true);
        video.currentTime = 50;
        expect(video.currentTime).toBe(3);
        expect(told()).toEqual([]);

        // It goes on past what its guide said; or its provider had less of it.
        report({ at: 61 });
        expect(video.duration).toBe(61);
        report({ at: 9 });
        expect(video.duration).toBe(60);
        heard();
        report({ state: 'ended', moving: false });
        expect(video.duration).toBe(9);
        expect(heard()).toEqual([
            'durationchange',
            'timeupdate',
            'pause',
            'ended',
        ]);

        // Android's own word, when there is one.
        await playing({ at: 3 }, 60);
        expect(video.duration).toBe(100);
        expect(video.seekable.end(0)).toBe(100);
    });

    it('the resume point asked for again is not a jump; another place is, the rest said after it', async () => {
        let resumeAt = 42.3;
        video.addEventListener('loadedmetadata', () => {
            video.currentTime = resumeAt;
        });
        open(42);
        told();
        await later();
        heard();
        report({ ...READ, at: 42 });
        expect(told()).toEqual([]);
        expect(heard()).toEqual([
            'durationchange',
            'resize',
            'loadedmetadata',
            'progress',
            'loadeddata',
            'canplay',
        ]);

        resumeAt = 80;
        open(42);
        await later();
        expect(heard()).toEqual(['emptied', 'loadstart']);
        report({ ...READ, at: 42 });
        expect(told().slice(1)).toEqual([
            [
                'open',
                {
                    url: FILM,
                    at: 42,
                    speed: 1,
                    volume: 1,
                    language: 'fr',
                    delay: 0,
                    kept: 360,
                },
            ],
            ['seek', { to: 80 }],
        ]);
        // Zone.js, in these tests only, runs what comes « just after » as soon
        // as the listener ends: only the order is the same everywhere.
        await later();
        expect(heard()).toEqual([
            'durationchange',
            'resize',
            'loadedmetadata',
            'seeking',
        ]);
        report({ at: 80 });
        expect(heard()).toEqual([
            'progress',
            'timeupdate',
            'seeked',
            'loadeddata',
            'canplay',
        ]);
    });

    it('its subtitles later or sooner: its next film opens with it, and it is asked once', () => {
        // Before any film, there is nobody to tell.
        phone.setDelay(2);
        expect(told()).toEqual([]);
        open(0);
        expect(told()).toMatchObject([['open', { delay: 2 }]]);
        phone.setDelay(2);
        expect(told()).toEqual([]);
        phone.setDelay(-1);
        expect(told()).toEqual([['delay', { delay: -1 }]]);
    });

    it('a place asked for before its length is known is where it starts', () => {
        open(0);
        told();
        video.currentTime = 33;
        expect(video.currentTime).toBe(33);
        expect(video.seeking).toBe(false);
        expect(told()).toEqual([['seek', { to: 33 }]]);
    });

    it('runs dry in the middle: it waits where it is, then plays', async () => {
        await playing({ at: 10 });
        report({ state: 'waiting', moving: false, at: 30 });
        expect(heard()).toEqual(['waiting']);
        expect(mapVideoStatus(video)).toBe('loading');
        jest.advanceTimersByTime(3000);
        expect(video.currentTime).toBe(30);
        expect(heard()).toEqual([]);
        report({ state: 'ready', moving: true });
        expect(heard()).toEqual(['canplay', 'playing']);
    });

    it('ends once, paused on both sides; « Lecture » starts it over', async () => {
        await playing({ at: 99 });
        report({ state: 'ended', moving: false, at: 100 });
        expect(heard()).toEqual(['timeupdate', 'pause', 'ended']);
        expect([video.ended, video.paused]).toEqual([true, true]);
        expect(told()).toEqual([['pause', {}]]);
        report({ wanted: false });
        expect(heard()).toEqual([]);

        void video.play();
        expect(video.ended).toBe(false);
        expect(told()).toEqual([
            ['seek', { to: 0 }],
            ['play', {}],
        ]);
        report({ state: 'ready', wanted: true, moving: true, at: 0 });
        expect(video.currentTime).toBe(0);
        expect(heard()).toContain('playing');
        report({ state: 'ended', moving: false, at: 100 });
        expect(heard()).toContain('ended');

        // Its server lets it jump nowhere: its beginning is always there.
        await playing({ at: 99, seekable: false });
        report({ state: 'ended', moving: false, at: 100 });
        told();
        void video.play();
        expect(told()).toEqual([
            ['seek', { to: 0 }],
            ['play', {}],
        ]);
    });

    it('a film that cannot be opened, and one that is cut, say so once and ask for nothing more', async () => {
        open(0);
        const played = video.play();
        report({ state: 'failed', error: { code: 4, message: 'No way in' } });
        await expect(played).rejects.toMatchObject({
            name: 'NotSupportedError',
        });
        expect(video.error).toEqual({ code: 4, message: 'No way in' });
        expect([video.readyState, video.networkState]).toEqual([0, 3]);
        expect(mapVideoStatus(video)).toBe('error');
        // The page's own player may try: not a cut, nor a film already seen.
        expect(phone.refused()).toBe(true);
        open(0);
        expect(phone.refused()).toBe(false);
        report({ state: 'failed', error: { code: 2, message: 'Cut' } });
        expect(phone.refused()).toBe(false);
        await playing();
        report({ state: 'failed', error: { code: 3, message: 'Broken' } });
        expect(phone.refused()).toBe(false);
        await expect(video.play()).rejects.toMatchObject({
            name: 'NotSupportedError',
        });

        await playing({ at: 10 });
        expect(video.error).toBeNull();
        report({
            state: 'failed',
            moving: false,
            at: 12,
            error: { code: 2, message: 'Cut' },
        });
        report({});
        expect(heard()).toEqual(['error']);
        expect(video.error?.code).toBe(2);
        expect(video.networkState).toBe(1);
        expect(video.currentTime).toBe(12);

        video.currentTime = 50;
        expect(told()).toEqual([]);
    });

    describe('a channel, that whoever opened it opens again (4.24)', () => {
        const CHANNEL = { duration: null, seekable: false };
        const CUT = { code: 2, message: 'Cut' } as const;
        let stopped: jest.Mock;

        beforeEach(() => {
            phone.remove();
            stopped = jest.fn().mockReturnValue(true);
            const tracksChanged = () => undefined;
            phone = new PhoneVideo({ video, tell, tracksChanged, stopped });
        });

        it.each<[string, Partial<PhoneVideoReport>, unknown]>([
            ['cut', { state: 'failed', error: CUT }, CUT],
            ['closed by its provider', { state: 'ended' }, null],
        ])(
            '%s: the page hears nothing but its own « Lecture » and pause, until it opens again',
            async (_how, stop, why) => {
                await playing(CHANNEL);
                expect(video.currentSrc).toMatch(/^blob:\d+$/);
                jest.advanceTimersByTime(1000);
                heard();
                report({ ...stop, moving: false });
                expect(stopped.mock.calls).toEqual([[why]]);
                expect(heard()).toEqual([]);
                expect(video.error).toBeNull();
                expect([video.ended, video.paused]).toEqual([false, false]);
                expect(video.readyState).toBe(2);
                expect(secondsPlayed(video)).toBeCloseTo(1, 5);

                // What is over says nothing more.
                report({ state: 'ready', moving: true });
                jest.advanceTimersByTime(1000);
                expect(heard()).toEqual([]);
                video.pause();
                await later();
                expect(heard()).toEqual(['timeupdate', 'pause']);
                const played = video.play();
                await later();
                expect(heard()).toEqual(['play', 'waiting']);

                open(0);
                await expect(played).rejects.toMatchObject({
                    name: 'AbortError',
                });
                expect(video.readyState).toBe(0);
                heard();
                void video.play();
                report({ ...READ, ...CHANNEL, moving: true });
                expect(heard()).toContain('playing');
                expect(stopped).toHaveBeenCalledTimes(1);
            }
        );

        it('its connection let go: Android closes it, once, and its picture stays', async () => {
            await playing(CHANNEL);
            phone.letGo();
            phone.letGo();
            expect(told()).toEqual([['close', {}]]);
            jest.advanceTimersByTime(5000);
            report({ moving: true });
            expect(heard()).toEqual([]);
            expect(video.videoWidth).toBe(1920);
            expect(stopped).not.toHaveBeenCalled();
        });

        it('one nobody opens again fails as a film does', async () => {
            stopped.mockReturnValue(false);
            open(0);
            // Asked for as the page asks for one, without a « Range ».
            expect(told()).toContainEqual([
                'open',
                expect.objectContaining({ live: true }),
            ]);
            report({ state: 'failed', error: { code: 4, message: 'No' } });
            expect(heard()).toContain('error');
            expect(phone.refused()).toBe(true);
        });
    });

    it('cut in his pause: « Lecture » is said once, for the view above to open it again', async () => {
        await playing({ at: 10 });
        video.pause();
        report({
            state: 'failed',
            wanted: false,
            moving: false,
            error: { code: 2, message: 'Cut' },
        });
        await later();
        heard();
        told();

        const plays = [video.play(), video.play()].map((played) =>
            played.catch(({ name }: DOMException) => name)
        );
        await later();
        expect(video.paused).toBe(false);
        expect(heard()).toEqual(['play']);
        // Nothing here can go on: Android is asked for nothing.
        expect(told()).toEqual([]);
        video.load();
        expect(await Promise.all(plays)).toEqual(['AbortError', 'AbortError']);
    });

    it('load() lets go of the film; what Android still says of it is another film’s', async () => {
        await playing({ at: 10 });
        const before = { ...android };
        video.load();
        expect(told()).toEqual([['close', {}]]);
        expect(heard()).toEqual(['emptied']);
        phone.hear(before);
        expect(heard()).toEqual([]);
        expect([video.currentTime, video.networkState]).toEqual([0, 0]);
        expect([video.currentSrc, video.paused]).toEqual(['', true]);
        await expect(video.play()).rejects.toMatchObject({
            name: 'NotSupportedError',
        });

        open(5);
        phone.hear({ ...before, order: 1 });
        expect(video.readyState).toBe(0);
    });

    it('the sound’s volume follows the element; remove() gives the plain element back', async () => {
        // Before any film, there is nobody to tell.
        video.volume = 0.7;
        expect(told()).toEqual([]);
        await playing();
        video.volume = 0.4;
        video.muted = true;
        expect(told()).toEqual([
            ['volume', { volume: 0.4 }],
            ['volume', { volume: 0 }],
        ]);
        report({ heard: 1 });
        const marks = () =>
            [PLAYED_BY_ANDROID, HEARD_FROM_ANDROID].map((set) =>
                set.has(video)
            );
        expect(marks()).toEqual([true, true]);
        phone.remove();
        expect(marks()).toEqual([false, false]);
        expect(told()).toEqual([['close', {}]]);
        expect(Object.getOwnPropertyNames(video)).not.toEqual(
            expect.arrayContaining(['currentTime'])
        );
        expect(Object.getOwnPropertyNames(video)).not.toEqual(
            expect.arrayContaining(['play'])
        );
        heard();
        video.muted = false;
        jest.advanceTimersByTime(1000);
        expect(told()).toEqual([]);
        expect(heard()).toEqual(['volumechange']);
    });

    it('our player’s own session reads it as any film: its resume point, a jump, a cut, its end', async () => {
        const emitTimeUpdate = jest.fn();
        const emitPlaybackIssue = jest.fn();
        const emitPlaybackEnded = jest.fn();
        const session = new HtmlVideoElementSession({
            video,
            getChannelUrl: () => FILM,
            getStartTime: () => 42,
            emitTimeUpdate,
            emitPlaybackIssue,
            emitPlaybackEnded,
        });
        session.attach();
        try {
            open(42);
            session.play();
            report({ ...READ, wanted: true, moving: true, at: 42 });
            expect(orders.map(([name]) => name)).toEqual(['open', 'play']);
            jest.advanceTimersByTime(250);
            expect(emitTimeUpdate).toHaveBeenLastCalledWith({
                currentTime: 42.25,
                duration: 100,
                playing: true,
            });

            video.currentTime = 70;
            await later();
            expect(emitTimeUpdate).toHaveBeenLastCalledWith({
                currentTime: 70,
                duration: 100,
                playing: false,
            });
            expect(session.moment()).toMatchObject({ phase: 'seek' });
            report({ at: 70, moving: true });
            expect(session.moment()).toMatchObject({
                phase: 'play',
                positionSeconds: 70,
            });

            emitPlaybackIssue.mockClear();
            report({
                state: 'failed',
                moving: false,
                error: { code: 2, message: 'Cut' },
            });
            expect(emitPlaybackIssue).toHaveBeenCalledTimes(1);
            expect(emitPlaybackIssue.mock.calls[0][0]).toMatchObject({
                code: 'network-error',
            });

            session.newPlayback();
            await playing({ at: 42 });
            report({ state: 'ended', moving: false, at: 100 });
            expect(emitPlaybackEnded).toHaveBeenCalledTimes(1);
        } finally {
            session.destroy();
        }
    });
});
