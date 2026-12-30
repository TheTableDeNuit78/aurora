import { ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DownloadsService } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    forgetSoundlessFilms,
    rememberSoundlessFilm,
} from '../html-video-player/html-video-audio-relay-sound';
import { PlayingStreamsService } from '../web-player-view/playing-streams.service';
import { FILM_KEPT_MS, FilmAhead, REQUEST_LEAVES_MS } from './film-ahead';

const EPISODE = 'https://xtream.example/series/1001.mp4';
const NEXT = 'https://xtream.example/series/1002.mp4';

function film(
    more: Partial<ResolvedPortalPlayback> = {}
): ResolvedPortalPlayback {
    return { streamUrl: EPISODE, title: 'Episode 1', ...more };
}

/** The player's own element, as Angular draws it. */
function drawn(): { host: HTMLElement; own: ElementRef<HTMLVideoElement> } {
    const host = document.createElement('div');
    host.innerHTML = '<video id="video-player" autoplay _ngcontent-c1></video>';
    const own = host.querySelector('video') as HTMLVideoElement;
    return { host, own: new ElementRef(own) };
}

function setElectron(bridge: Record<string, unknown> | null): void {
    const page = window as unknown as { electron?: unknown };
    if (bridge) page.electron = bridge;
    else delete page.electron;
}

describe('FilmAhead (5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4)', () => {
    let ahead: FilmAhead;
    /** What each `load()` asked for, `undefined` for an emptied element. */
    let loaded: (string | undefined)[];
    let elements: HTMLMediaElement[];
    /** What the players of this app read, and its downloads. */
    let playing: string[];
    let downloads: { status: string }[];
    /** The streams this app says it held, then closed. */
    let stopped: string[];
    /** Those a press holds; `-` before the ones it ended. */
    let held: string[];

    /** A click whose start stands to the end. */
    const ask = (playback: ResolvedPortalPlayback): void =>
        void ahead.start(
            playback,
            () => true,
            () => undefined
        );

    /** The player drawn for `url` takes the film; null: it keeps its own. */
    const taken = (url: string): HTMLVideoElement | null => {
        const { own } = drawn();
        const video = ahead.take(url, own, true);
        return video === own ? null : video.nativeElement;
    };

    beforeEach(() => {
        loaded = [];
        elements = [];
        playing = [];
        downloads = [];
        stopped = [];
        held = [];
        jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(
            function (this: HTMLMediaElement) {
                elements.push(this);
                loaded.push(this.querySelector('source')?.src);
            }
        );
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlayingStreamsService,
                    useValue: {
                        playingUrls: () => playing,
                        begin: (url: string) => () => void stopped.push(url),
                        beginAhead: (url: string) => {
                            held.push(url);
                            return () => void held.push(`-${url}`);
                        },
                        refused: (url: string) => void held.push(`x${url}`),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { downloads: () => downloads },
                },
            ],
        });
        ahead = TestBed.inject(FilmAhead);
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        setElectron(null);
        delete (HTMLVideoElement.prototype as { audioTracks?: unknown })
            .audioTracks;
    });

    it.each([true, false])(
        'gives the player the film asked in the click, asked once, dressed as its own element (shared controls: %s)',
        (sharedControls) => {
            ask(film());
            // Clicked twice: on its way already.
            ask(film());
            // Silent until a player takes it.
            expect((elements[0] as HTMLVideoElement).autoplay).toBe(false);

            const { host, own } = drawn();
            const video = ahead.take(
                EPISODE,
                own,
                sharedControls
            ).nativeElement;

            expect(video).toBe(elements[0]);
            expect(host.children).toHaveLength(1);
            expect(host.firstElementChild).toBe(video);
            expect(video.id).toBe('video-player');
            expect(video.autoplay).toBe(true);
            expect(video.hasAttribute('_ngcontent-c1')).toBe(true);
            expect(video.hasAttribute('preload')).toBe(false);
            expect(video.controls).toBe(!sharedControls);
            expect(video.hasAttribute('disableremoteplayback')).toBe(
                sharedControls
            );
            expect(loaded).toEqual([EPISODE]);
            // Its player's, which says itself when it stops.
            expect(stopped).toEqual([]);
            // Taken once: the same episode again is asked by its player.
            expect(taken(EPISODE)).toBeNull();
        }
    );

    it('has its player drawn once its request has left, never in the task that asks', async () => {
        jest.useFakeTimers();
        const draw = jest.fn();
        const start = (playback = film()) =>
            ahead.start(playback, () => true, draw);
        const first = start();
        expect(draw).not.toHaveBeenCalled();
        elements[0].dispatchEvent(new Event('loadstart'));
        await first;
        expect(draw).toHaveBeenCalledTimes(1);

        // Nothing said: its player does not wait for ever.
        taken(EPISODE);
        const silent = start();
        jest.advanceTimersByTime(REQUEST_LEAVES_MS - 1);
        await Promise.resolve();
        expect(draw).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        await silent;
        expect(draw).toHaveBeenCalledTimes(2);

        // Refused: its player asks again, and says that answer.
        taken(EPISODE);
        const refused = start();
        elements[2].dispatchEvent(new Event('error'));
        await refused;
        expect(draw).toHaveBeenCalledTimes(3);

        // Nothing to ask ahead: drawn there and then.
        expect(start(film({ isLive: true }))).toBeUndefined();
        expect(draw).toHaveBeenCalledTimes(4);
    });

    it('goes at once when its start no longer stands, unless a newer one waits for it', async () => {
        const older = jest.fn();
        const newer = jest.fn();
        let stands = true;
        const first = ahead.start(film(), () => stands, older);
        stands = false;
        const second = ahead.start(film(), () => true, newer);
        elements[0].dispatchEvent(new Event('loadstart'));
        await Promise.all([first, second]);
        expect(loaded).toEqual([EPISODE]);
        expect(newer).toHaveBeenCalledTimes(1);

        // Its page left, or its player closed, before it was drawn.
        taken(EPISODE);
        const left = ahead.start(film(), () => stands, older);
        elements[1].dispatchEvent(new Event('loadstart'));
        await left;
        expect(loaded).toStrictEqual([EPISODE, EPISODE, undefined]);
        expect(stopped).toEqual([EPISODE]);

        // The film of a newer click is not this one's to drop.
        const replaced = ahead.start(film(), () => stands, older);
        ask(film({ streamUrl: NEXT }));
        await replaced;
        expect(loaded.slice(3)).toStrictEqual([EPISODE, undefined, NEXT]);
        expect(older).not.toHaveBeenCalled();
    });

    it('is neither emptied nor asked again by the player that takes it, then lives as any other', async () => {
        ask(film());
        const video = taken(EPISODE) as HTMLVideoElement;
        ahead.clear(video);
        ahead.load(video, EPISODE, 'video/mp4');
        expect(loaded).toEqual([EPISODE]);
        expect(video.childElementCount).toBe(1);

        await Promise.resolve();
        ahead.clear(video);
        expect(video.childElementCount).toBe(0);
        ahead.load(video, NEXT, 'video/mp4');
        expect(loaded).toEqual([EPISODE, NEXT]);
    });

    it('says again, in order, what the film said before its player listened', async () => {
        const events = [
            'loadstart',
            'loadedmetadata',
            'seeking',
            'seeked',
            'canplay',
        ];
        ask(film({ startTime: 1601 }));
        for (const event of events) elements[0].dispatchEvent(new Event(event));
        // Where it resumes, by itself.
        expect(elements[0].currentTime).toBe(1601);
        const video = taken(EPISODE);
        const heard: string[] = [];
        for (const event of events)
            video?.addEventListener(event, () => heard.push(event));
        expect(heard).toEqual([]);

        await Promise.resolve();
        expect(heard).toEqual(events);
        // Its own events from here on, each once.
        video?.dispatchEvent(new Event('canplay'));
        await Promise.resolve();
        expect(heard).toHaveLength(events.length + 1);
    });

    it('says nothing of a film its player replaced at once', async () => {
        ask(film());
        elements[0].dispatchEvent(new Event('loadedmetadata'));
        const video = taken(EPISODE);
        const heard = jest.fn();
        video?.addEventListener('loadedmetadata', heard);
        // The sound relay's stream, say.
        video?.replaceChildren(document.createElement('source'));

        await Promise.resolve();
        expect(heard).not.toHaveBeenCalled();
    });

    it('leaves a film refused before its player to be asked again', () => {
        ask(film());
        // Chromium says it on the <source>, and it does not bubble.
        elements[0].querySelector('source')?.dispatchEvent(new Event('error'));

        expect(loaded).toStrictEqual([EPISODE, undefined]);
        expect(taken(EPISODE)).toBeNull();
        // Refused: it held no place.
        expect(stopped).toEqual([]);
    });

    it('gives the place back, and says it: another film clicked, another one played, or no player at all', () => {
        jest.useFakeTimers();
        ask(film());
        ask(film({ streamUrl: NEXT }));
        expect(loaded).toStrictEqual([EPISODE, undefined, NEXT]);
        expect(stopped).toEqual([EPISODE]);

        expect(taken(EPISODE)).toBeNull();
        expect(loaded).toStrictEqual([EPISODE, undefined, NEXT, undefined]);
        expect(stopped).toEqual([EPISODE, NEXT]);

        ask(film());
        jest.advanceTimersByTime(FILM_KEPT_MS - 1);
        expect(loaded).toHaveLength(5);
        jest.advanceTimersByTime(1);
        expect(loaded.slice(4)).toStrictEqual([EPISODE, undefined]);
        expect(stopped).toEqual([EPISODE, NEXT, EPISODE]);

        // Taken, it is its player's: nothing drops it any more.
        ask(film());
        expect(taken(EPISODE)).not.toBeNull();
        jest.advanceTimersByTime(FILM_KEPT_MS);
        expect(loaded).toHaveLength(7);
        expect(stopped).toHaveLength(3);

        // The same episode from another second: asked again, from there.
        ask(film());
        ask(film({ startTime: 90 }));
        expect(loaded.slice(7)).toStrictEqual([EPISODE, undefined, EPISODE]);
        expect(stopped).toHaveLength(4);
    });

    // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4
    describe('asked as a button goes down', () => {
        const free = () => true;

        it('gives the click’s own start the film on its way: one request, one place, its player’s in the end', async () => {
            jest.useFakeTimers();
            const letGo = ahead.press(film({ startTime: 90 }), free);
            elements[0].dispatchEvent(new Event('loadstart'));
            const draw = jest.fn();
            const start = ahead.start(
                film({ startTime: 90 }),
                () => true,
                draw
            );
            // The button let go: a start waits for its film.
            letGo?.();
            await start;
            expect(draw).toHaveBeenCalledTimes(1);
            expect(taken(EPISODE)).toBe(elements[0]);
            expect(loaded).toEqual([EPISODE]);
            expect(held).toEqual([EPISODE]);
            // Given back a while later: nothing, once its player took it up.
            jest.advanceTimersByTime(FILM_KEPT_MS);
            expect(held).toEqual([EPISODE, `-${EPISODE}`]);
            expect(loaded).toEqual([EPISODE]);
            expect(stopped).toEqual([]);
        });

        it('goes at once with its place when the button is let go without its click, or after a while', () => {
            jest.useFakeTimers();
            ahead.press(film(), free)?.();
            expect(loaded).toStrictEqual([EPISODE, undefined]);
            expect(held).toEqual([EPISODE, `-${EPISODE}`]);

            ahead.press(film(), free);
            jest.advanceTimersByTime(FILM_KEPT_MS);
            expect(loaded).toHaveLength(4);
            expect(held).toHaveLength(4);
            // Counted by its own place alone.
            expect(stopped).toEqual([]);
        });

        it('takes a place last, once nothing else refuses the film, and none when there is none', () => {
            const place = jest.fn(() => false);
            expect(ahead.press(film({ isLive: true }), place)).toBeNull();
            playing = [NEXT];
            expect(ahead.press(film(), place)).toBeNull();
            expect(place).not.toHaveBeenCalled();

            playing = [];
            expect(ahead.press(film(), place)).toBeNull();
            expect(place).toHaveBeenCalledTimes(1);
            expect(loaded).toEqual([]);
            expect(held).toEqual([]);
        });

        it('refused, held no place', () => {
            ahead.press(film(), free);
            elements[0]
                .querySelector('source')
                ?.dispatchEvent(new Event('error'));
            expect(held).toEqual([EPISODE, `x${EPISODE}`, `-${EPISODE}`]);
            expect(taken(EPISODE)).toBeNull();
        });
    });

    // 5-EPISODE-VOISIN-DEMANDE-APRES-LE-DESSIN-F2
    describe('for the film its page plays already', () => {
        const THIRD = 'https://xtream.example/series/1003.mp4';
        const SAID = ['emptied', 'timeupdate', 'ratechange'];
        let heard: string[];

        /** The player of `EPISODE` on screen, reading `address`. */
        const reader = (address = EPISODE): HTMLVideoElement => {
            const { host, own } = drawn();
            document.body.append(host);
            const video = own.nativeElement;
            for (const event of SAID)
                video.addEventListener(event, () => heard.push(event));
            ahead.load(video, address, 'video/mp4');
            video.currentTime = 1601;
            playing = [EPISODE];
            return video;
        };
        const says = (video: HTMLVideoElement): void =>
            SAID.forEach((event) => video.dispatchEvent(new Event(event)));
        const next = (
            streamUrl = NEXT,
            stands = () => true,
            draw: () => void = () => undefined
        ) => ahead.start(film({ streamUrl }), stands, draw, EPISODE);

        beforeEach(() => (heard = []));
        afterEach(() => document.body.replaceChildren());

        it('lets go of it first, then asks for the next one, in the click; its player hears nothing of it', async () => {
            const video = reader();
            const draw = jest.fn();
            const start = next(NEXT, () => true, draw);
            expect(loaded).toStrictEqual([EPISODE, undefined, NEXT]);
            expect(elements[1]).toBe(video);
            expect(elements[2]).not.toBe(video);
            // The emptied element's 0 is not where the episode was left.
            says(video);
            expect(heard).toEqual([]);

            expect(draw).not.toHaveBeenCalled();
            elements[2].dispatchEvent(new Event('loadstart'));
            await start;
            expect(draw).toHaveBeenCalledTimes(1);
            expect(taken(NEXT)).toBe(elements[2]);
            ahead.gone(video);
            expect(loaded).toHaveLength(3);
        });

        it('asks for the last one alone when he goes past several', async () => {
            const video = reader();
            let first = true;
            const older = next(NEXT, () => first);
            first = false;
            void next(THIRD);
            await older;
            // Never the one before again in between.
            expect(loaded).toStrictEqual([
                EPISODE,
                undefined,
                NEXT,
                undefined,
                THIRD,
            ]);
            expect(stopped).toEqual([NEXT]);
            says(video);
            expect(heard).toEqual([]);
            expect(taken(THIRD)).toBe(elements[4]);
        });

        it.each([
            ['loadstart', true],
            ['loadstart', false],
            ['error', true],
        ])(
            'goes on where it was when the next one is dropped (%s, playing: %s)',
            async (said, plays) => {
                const play = jest
                    .spyOn(HTMLMediaElement.prototype, 'play')
                    .mockResolvedValue(undefined);
                const video = reader();
                Object.defineProperty(video, 'paused', { value: !plays });
                video.playbackRate = 1.5;
                let stands = true;
                const start = next(NEXT, () => stands);
                // As `load()` leaves them.
                video.currentTime = 0;
                video.playbackRate = 1;
                stands = false;
                elements[2].dispatchEvent(new Event(said));
                await start;

                expect(loaded.slice(2)).toStrictEqual([
                    NEXT,
                    undefined,
                    EPISODE,
                ]);
                expect(elements[4]).toBe(video);
                expect(video.currentTime).toBe(1601);
                expect(video.playbackRate).toBe(1.5);
                expect(play).toHaveBeenCalledTimes(plays ? 1 : 0);
                // Its player hears it again.
                heard = [];
                says(video);
                expect(heard).toEqual(SAID);
            }
        );

        it('stays closed when its player went meanwhile', async () => {
            const video = reader();
            let stands = true;
            const start = next(NEXT, () => stands);
            stands = false;
            ahead.gone(video);
            elements[2].dispatchEvent(new Event('loadstart'));
            await start;
            expect(loaded.slice(2)).toStrictEqual([NEXT, undefined]);
        });

        it.each<[string, () => unknown, string | undefined]>([
            ['the sound relay reads it', () => reader('/relay/1'), EPISODE],
            [
                'another player reads too',
                () => [reader(), (playing = [EPISODE, THIRD])],
                EPISODE,
            ],
            ['another page plays it', () => reader(), THIRD],
            ['its page plays nothing', () => reader(), undefined],
            ['its player went', () => ahead.gone(reader()), EPISODE],
        ])('touches nothing, drawn at once: %s', (_, prepare, replaced) => {
            prepare();
            const draw = jest.fn();
            void ahead.start(
                film({ streamUrl: NEXT }),
                () => true,
                draw,
                replaced
            );
            expect(loaded).toHaveLength(1);
            expect(draw).toHaveBeenCalledTimes(1);
        });
    });

    it.each<[string, Partial<ResolvedPortalPlayback>]>([
        ['a channel', { isLive: true }],
        ['a list hls.js reads', { streamUrl: 'https://x.example/1.m3u8' }],
        ['a stream mpegts.js reads', { streamUrl: 'https://x.example/1.ts' }],
        ['a file of this PC', { localFile: 'C:/films/1001.mp4' }],
    ])('asks for nothing ahead: %s', (_, more) => {
        ask(film(more));
        expect(loaded).toEqual([]);
    });

    it('asks for nothing while this app reads: a player, the small one included, or a download', () => {
        playing = [NEXT];
        ask(film());
        playing = [];
        downloads = [{ status: 'completed' }, { status: 'downloading' }];
        ask(film());
        expect(loaded).toEqual([]);

        // Waiting, or done, it holds no place.
        downloads = [{ status: 'completed' }, { status: 'queued' }];
        ask(film());
        expect(loaded).toEqual([EPISODE]);
    });

    // APK-MOBILE.md, 4.19: one player reads a film, the page's or Android's.
    it('in the phone app, asks where its player will, and never for a film Android’s player takes', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const film_ = (url: string, sound: string | null) =>
            sound === 'vorbis' ? `${url}?read=${sound}` : url;
        const app = { tell: jest.fn(), player: true, film: film_ };
        page.AuroraPhone = app;
        try {
            ask(film({ audioCodec: 'ac3' }));
            ask(film({ videoNalLengthSize: 3 }));
            // The page cannot send what its provider wants (4.22).
            ask(film({ userAgent: 'MAG250' }));
            // Seen without a sound earlier in the session.
            rememberSoundlessFilm(EPISODE);
            ask(film());
            expect(loaded).toEqual([]);

            forgetSoundlessFilms();
            ask(film({ audioCodec: 'vorbis' }));
            expect(loaded).toEqual([`${EPISODE}?read=vorbis`]);
            expect(taken(EPISODE)).toBe(elements[0]);

            // Its sounds come first: only its player knows the one wanted.
            page.AuroraPhone = { ...app, filmTracks: jest.fn() };
            ask(film({ audioCodec: 'vorbis' }));
            expect(loaded).toHaveLength(1);
            // A portal's Cookie is no reason: Android is not told of it.
            ask(film({ audioCodec: 'aac', headers: { Cookie: 'a=1' } }));
            expect(loaded.slice(1)).toEqual([EPISODE]);

            // Its languages are counted first: Android's may open it.
            const mkv = film({ streamUrl: EPISODE.replace('.mp4', '.mkv') });
            page.AuroraPhone = { ...app, filmLanguages: jest.fn() };
            ask(mkv);
            expect(loaded).not.toContain(mkv.streamUrl);
            page.AuroraPhone = app;
            ask(mkv);
            expect(loaded).toContain(mkv.streamUrl);
        } finally {
            forgetSoundlessFilms();
            delete page.AuroraPhone;
        }
    });

    describe('on the PC', () => {
        const relay = { openAudioRelay: jest.fn(), closeAudioRelay: jest.fn() };

        it('waits for no header at the first film of the session, once prepared', async () => {
            setElectron({ setUserAgent: jest.fn().mockResolvedValue(true) });
            // What the slot holds is not known yet.
            ask(film());
            expect(loaded).toEqual([]);

            ahead.prepare();
            await new Promise((answered) => setTimeout(answered));
            // A header to set goes first: the player's own request has it.
            ask(film({ userAgent: 'MAG250' }));
            expect(loaded).toEqual([]);
            ask(film());
            expect(loaded).toEqual([EPISODE]);
        });

        it('leaves to the sound relay a film it takes before its file loads', () => {
            Object.defineProperty(HTMLVideoElement.prototype, 'audioTracks', {
                configurable: true,
                value: [],
            });
            setElectron(relay);
            ask(film({ videoNalLengthSize: 3 }));
            expect(loaded).toEqual([]);

            ask(film());
            expect(loaded).toEqual([EPISODE]);
        });

        it('leaves to its player a film whose sounds the element does not list', () => {
            // jsdom's own element has a list, empty.
            Object.defineProperty(HTMLVideoElement.prototype, 'audioTracks', {
                configurable: true,
                value: undefined,
            });
            setElectron(relay);
            ask(film());
            expect(loaded).toEqual([]);
        });
    });
});
