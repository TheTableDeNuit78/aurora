import { ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DownloadsService } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '../web-player-view/playing-streams.service';
import { FILM_KEPT_MS, FilmAhead } from './film-ahead';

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
            ahead.ask(film());
            // Clicked twice: on its way already.
            ahead.ask(film());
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

    it('is neither emptied nor asked again by the player that takes it, then lives as any other', async () => {
        ahead.ask(film());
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
        ahead.ask(film({ startTime: 1601 }));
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
        ahead.ask(film());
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
        ahead.ask(film());
        // Chromium says it on the <source>, and it does not bubble.
        elements[0].querySelector('source')?.dispatchEvent(new Event('error'));

        expect(loaded).toStrictEqual([EPISODE, undefined]);
        expect(taken(EPISODE)).toBeNull();
        // Refused: it held no place.
        expect(stopped).toEqual([]);
    });

    it('gives the place back, and says it: another film clicked, another one played, or no player at all', () => {
        jest.useFakeTimers();
        ahead.ask(film());
        ahead.ask(film({ streamUrl: NEXT }));
        expect(loaded).toStrictEqual([EPISODE, undefined, NEXT]);
        expect(stopped).toEqual([EPISODE]);

        expect(taken(EPISODE)).toBeNull();
        expect(loaded).toStrictEqual([EPISODE, undefined, NEXT, undefined]);
        expect(stopped).toEqual([EPISODE, NEXT]);

        ahead.ask(film());
        jest.advanceTimersByTime(FILM_KEPT_MS - 1);
        expect(loaded).toHaveLength(5);
        jest.advanceTimersByTime(1);
        expect(loaded.slice(4)).toStrictEqual([EPISODE, undefined]);
        expect(stopped).toEqual([EPISODE, NEXT, EPISODE]);

        // Taken, it is its player's: nothing drops it any more.
        ahead.ask(film());
        expect(taken(EPISODE)).not.toBeNull();
        jest.advanceTimersByTime(FILM_KEPT_MS);
        expect(loaded).toHaveLength(7);
        expect(stopped).toHaveLength(3);

        // The same episode from another second: asked again, from there.
        ahead.ask(film());
        ahead.ask(film({ startTime: 90 }));
        expect(loaded.slice(7)).toStrictEqual([EPISODE, undefined, EPISODE]);
        expect(stopped).toHaveLength(4);
    });

    it.each<[string, Partial<ResolvedPortalPlayback>]>([
        ['a channel', { isLive: true }],
        ['a list hls.js reads', { streamUrl: 'https://x.example/1.m3u8' }],
        ['a stream mpegts.js reads', { streamUrl: 'https://x.example/1.ts' }],
        ['a file of this PC', { localFile: 'C:/films/1001.mp4' }],
    ])('asks for nothing ahead: %s', (_, more) => {
        ahead.ask(film(more));
        expect(loaded).toEqual([]);
    });

    it('asks for nothing while this app reads: a player, the small one included, or a download', () => {
        playing = [NEXT];
        ahead.ask(film());
        playing = [];
        downloads = [{ status: 'completed' }, { status: 'downloading' }];
        ahead.ask(film());
        expect(loaded).toEqual([]);

        // Waiting, or done, it holds no place.
        downloads = [{ status: 'completed' }, { status: 'queued' }];
        ahead.ask(film());
        expect(loaded).toEqual([EPISODE]);
    });

    describe('on the PC', () => {
        const relay = { openAudioRelay: jest.fn(), closeAudioRelay: jest.fn() };

        it('waits for no header at the first film of the session, once prepared', async () => {
            setElectron({ setUserAgent: jest.fn().mockResolvedValue(true) });
            // What the slot holds is not known yet.
            ahead.ask(film());
            expect(loaded).toEqual([]);

            ahead.prepare();
            await new Promise((answered) => setTimeout(answered));
            // A header to set goes first: the player's own request has it.
            ahead.ask(film({ userAgent: 'MAG250' }));
            expect(loaded).toEqual([]);
            ahead.ask(film());
            expect(loaded).toEqual([EPISODE]);
        });

        it('leaves to the sound relay a film it takes before its file loads', () => {
            Object.defineProperty(HTMLVideoElement.prototype, 'audioTracks', {
                configurable: true,
                value: [],
            });
            setElectron(relay);
            ahead.ask(film({ videoNalLengthSize: 3 }));
            expect(loaded).toEqual([]);

            ahead.ask(film());
            expect(loaded).toEqual([EPISODE]);
        });

        it('leaves to its player a film whose sounds the element does not list', () => {
            // jsdom's own element has a list, empty.
            Object.defineProperty(HTMLVideoElement.prototype, 'audioTracks', {
                configurable: true,
                value: undefined,
            });
            setElectron(relay);
            ahead.ask(film());
            expect(loaded).toEqual([]);
        });
    });
});
