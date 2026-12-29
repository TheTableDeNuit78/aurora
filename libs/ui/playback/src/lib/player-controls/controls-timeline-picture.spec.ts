import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ComingFilmRest } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { ControlsTimeline } from './controls-timeline';
import { ControlsTimelineLabel } from './controls-timeline-label';
import { ControlsTimelinePicture } from './controls-timeline-picture';
import { PLAYER_TITLE_SOURCE } from './controls-title-memory';
import { LOCAL_FRAMES_REST_MS, LOCAL_FRAME_LATE_MS } from './local-film-frames';
import { PLAYER_COMING_FILM } from './player-coming-film.component';
import { createEmptyControlsState } from './player-controls-defaults';
import type { PlayerControlsState } from './player-controls.model';
import { PlayerTimelineComponent } from './player-timeline.component';
import {
    SEEN_PICTURES_KEPT_MS,
    SEEN_PICTURES_LIMIT,
    SeenFilmPictures,
} from './seen-film-pictures';

const STREAM = 'https://provider.example/movie/u/p/1.mkv';
const ON_DISK = `http://127.0.0.1:4100/film/${'a'.repeat(24)}/film.mkv`;
/** The same film's picture, with the sound the relay converts. */
const RELAYED = 'http://127.0.0.1:4200/relay/1.mp4';
const FILM_SECONDS = 6000;

/** What jsdom keeps to itself, or never does, of a video. */
interface FakeVideo extends HTMLVideoElement {
    currentSrc: string;
    readyState: number;
    seeking: boolean;
    videoWidth: number;
    videoHeight: number;
}

function asFake(video: HTMLVideoElement, readyState: number): FakeVideo {
    const values = {
        currentSrc: '',
        currentTime: 0,
        readyState,
        seeking: false,
        videoWidth: 1920,
        videoHeight: 800,
    };
    for (const [name, value] of Object.entries(values)) {
        Object.defineProperty(video, name, { value, writable: true });
    }
    return video as FakeVideo;
}

describe('the film above the bar (idea 36)', () => {
    /** What each drawing was made from, and where that video was. */
    let drawn: { from: FakeVideo; at: number }[];
    /** The videos made off the page. */
    let made: FakeVideo[];
    /** Whom each of them tells that its first frame is there. */
    let firstFrames: Map<HTMLVideoElement, () => void>;
    let load: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers();
        drawn = [];
        made = [];
        firstFrames = new Map();
        load = jest
            .spyOn(HTMLMediaElement.prototype, 'load')
            .mockImplementation(() => undefined);
        jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
            drawImage: (from: FakeVideo) =>
                drawn.push({ from, at: from.currentTime }),
        } as never);
        const create = document.createElement.bind(document);
        jest.spyOn(document, 'createElement').mockImplementation(
            (name: string) => {
                const element = create(name);
                if (name === 'video') {
                    const video = asFake(element as HTMLVideoElement, 0);
                    video.requestVideoFrameCallback = (listen) =>
                        firstFrames.set(video, listen as () => void).size;
                    made.push(video);
                }
                return element;
            }
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    function bar(
        options: { src?: string; film?: string; key?: string | null } = {}
    ) {
        const surface = document.createElement('div');
        surface.innerHTML = '<video></video>';
        const video = asFake(
            surface.firstElementChild as HTMLVideoElement,
            HTMLMediaElement.HAVE_ENOUGH_DATA
        );
        video.currentSrc = options.src ?? STREAM;
        const state = signal<PlayerControlsState>({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: FILM_SECONDS,
        });
        const canSeek = signal(true);
        const pointerSeconds = signal<number | null>(null);
        const rest = signal<ComingFilmRest | null>(null);
        const key = signal(options.key ?? 'a film');
        const resolvedPlayback = signal({
            streamUrl: options.film ?? video.currentSrc,
            title: 'A film',
        });
        const timeline = new ControlsTimeline(state);
        const injector = createEnvironmentInjector(
            [
                { provide: PLAYER_COMING_FILM, useValue: { rest } },
                ...(options.key === null
                    ? []
                    : [
                          {
                              provide: PLAYER_TITLE_SOURCE,
                              useValue: {
                                  playbackSessionKey: key,
                                  resolvedPlayback,
                              },
                          },
                      ]),
            ],
            TestBed.inject(EnvironmentInjector)
        );
        const { picture } = injector.runInContext(
            () =>
                new ControlsTimelinePicture({
                    state,
                    canSeek,
                    timeline,
                    timelineLabel: { pointerSeconds },
                    playerSurface: signal(surface),
                })
        );
        return {
            canSeek,
            injector,
            key,
            rest,
            timeline,
            video,
            /** Its first data is there: it is about to show. */
            open: () => {
                TestBed.tick();
                video.dispatchEvent(new Event('loadeddata'));
            },
            /** The film plays there. */
            playAt: (seconds: number, change = {}) => {
                video.currentTime = seconds;
                state.update((before) => ({
                    ...before,
                    ...change,
                    positionSeconds: seconds,
                }));
                TestBed.tick();
            },
            /** The pointer goes there, or leaves. */
            pointAt: (seconds: number | null) => {
                pointerSeconds.set(seconds);
                TestBed.tick();
                return picture();
            },
            picture,
        };
    }

    describe('of a film that streams', () => {
        it('shows what was already seen, one picture every ten seconds, and nothing elsewhere', () => {
            const film = bar();
            // Resumed, it is still on its way there. One point of it, never
            // shown nor emptied: the first picture froze the film that plays.
            film.video.seeking = true;
            film.open();
            expect(drawn).toEqual([{ from: film.video, at: 0 }]);
            const [point] = jest.mocked(HTMLCanvasElement.prototype.getContext)
                .mock.contexts;
            expect(point).toMatchObject({ width: 16, height: 9 });
            expect(film.picture()).toBeNull();
            film.video.seeking = false;
            drawn = [];

            film.playAt(4);
            film.playAt(8);
            film.playAt(12);
            expect(drawn.map(({ from, at }) => [from, at])).toEqual([
                [film.video, 4],
                [film.video, 12],
            ]);

            const first = film.pointAt(9.9);
            expect(first).toMatchObject({ width: 192, height: 80 });
            expect([first?.canvas.width, first?.canvas.height]).toEqual([
                240, 100,
            ]);
            const second = film.pointAt(10);
            expect(second).not.toBeNull();
            expect(second).not.toBe(first);
            expect(film.pointAt(25)).toBeNull();
            expect(film.pointAt(null)).toBeNull();

            // Under the pointer already, the film gets there.
            film.pointAt(25);
            film.playAt(21);
            expect(film.picture()).not.toBeNull();
            // Nothing of it was asked for anywhere.
            expect(made).toEqual([]);
        });

        it('takes nothing from a video that shows another moment, or no film', () => {
            const film = bar();
            film.video.seeking = true;
            film.playAt(4);
            film.video.seeking = false;
            film.video.readyState = HTMLMediaElement.HAVE_METADATA;
            film.playAt(5);
            film.video.readyState = HTMLMediaElement.HAVE_CURRENT_DATA;
            film.playAt(6, { isLive: true });
            film.open();
            film.canSeek.set(false);
            film.playAt(7, { isLive: false });
            expect(drawn).toEqual([]);

            const unnamed = bar({ key: null });
            unnamed.playAt(4);
            expect(drawn).toEqual([]);

            film.canSeek.set(true);
            film.playAt(8);
            expect(drawn).toHaveLength(1);
        });

        it('shows nothing on a phone', () => {
            const original = window.matchMedia;
            window.matchMedia = (() => ({ matches: true })) as never;
            try {
                const film = bar();
                film.open();
                film.playAt(4);
                expect(film.pointAt(4)).toBeNull();
                expect(drawn).toEqual([]);
            } finally {
                window.matchMedia = original;
            }
        });

        it('follows a drag, and not the keyboard: the film itself is there', () => {
            const film = bar();
            film.playAt(4);
            expect(film.picture()).toBeNull();
            film.timeline.scrubPosition.set(3);
            expect(film.picture()).not.toBeNull();
        });

        it('forgets the film at the next one, or five minutes after its player closed', () => {
            const film = bar();
            film.playAt(4);
            const seen = film.pointAt(4);
            film.injector.destroy();

            // The same one, back in time.
            jest.advanceTimersByTime(SEEN_PICTURES_KEPT_MS - 1);
            const again = bar();
            expect(again.pointAt(4)).toBe(seen);
            again.playAt(5);
            jest.advanceTimersByTime(SEEN_PICTURES_KEPT_MS);
            expect(again.picture()).toBe(seen);

            again.key.set('another film');
            expect(again.picture()).toBeNull();
            // The film before is still in the player: not the new one's.
            again.playAt(15);
            expect(again.pointAt(15)).toBeNull();
            again.video.currentSrc = `${STREAM}?another`;
            again.playAt(25);
            expect(seen?.canvas.width).toBe(0);
            const other = again.pointAt(25);
            expect(other).not.toBeNull();

            again.injector.destroy();
            jest.advanceTimersByTime(SEEN_PICTURES_KEPT_MS);
            expect(other?.canvas.width).toBe(0);
        });

        it('holds a bounded number of them: full, one of two goes and each lasts twice as long', () => {
            const pictures = TestBed.inject(SeenFilmPictures);
            const video = asFake(document.createElement('video'), 4);
            const at = (slot: number) => pictures.at('long', slot * 10);
            for (let slot = 0; slot < SEEN_PICTURES_LIMIT; slot++) {
                pictures.take('long', slot * 10, () => video);
            }
            const [first, second, third] = [at(0), at(1), at(2)];
            expect(new Set([first, second, third]).size).toBe(3);

            pictures.take('long', SEEN_PICTURES_LIMIT * 10, () => video);
            expect(at(0)).toBe(first);
            expect(at(1)).toBe(first);
            expect(second?.canvas.width).toBe(0);
            expect(at(2)).toBe(third);
            expect(third?.canvas.width).toBe(240);
            expect(at(SEEN_PICTURES_LIMIT)).not.toBeNull();
        });
    });

    describe('of a film on the disk', () => {
        const firstFrame = (video: FakeVideo) => firstFrames.get(video)?.();
        /** The second video's file opens, or it reaches where it was sent. */
        const opened = (video: FakeVideo, framed = true) => {
            video.readyState = HTMLMediaElement.HAVE_METADATA;
            video.dispatchEvent(new Event('loadedmetadata'));
            if (framed) firstFrame(video);
        };
        const arrived = (video: FakeVideo) => {
            video.readyState = HTMLMediaElement.HAVE_CURRENT_DATA;
            video.dispatchEvent(new Event('seeked'));
        };

        it('shows any moment: a second video, muted and off the page, goes there', () => {
            const film = bar({ src: ON_DISK });
            film.playAt(4);
            // What was seen is not kept: the file has it all.
            expect(drawn).toEqual([]);
            expect(made).toEqual([]);

            expect(film.pointAt(3000.7)).toBeNull();
            const [second] = made;
            expect(second.muted).toBe(true);
            expect(second.isConnected).toBe(false);
            expect(second.querySelector('source')?.src).toBe(ON_DISK);
            opened(second, false);
            expect(second.currentTime).toBe(3000);

            // The pointer goes on: the first one still comes, then the last.
            film.pointAt(3100);
            film.pointAt(3200);
            expect(second.currentTime).toBe(3000);
            // It is there before its first frame: drawn then, it was black.
            arrived(second);
            expect(drawn).toEqual([]);
            firstFrame(second);
            const first = film.picture();
            expect(first).toMatchObject({ width: 192, height: 80 });
            expect(second.currentTime).toBe(3200);
            arrived(second);
            expect(film.picture()).not.toBe(first);
            expect(first?.canvas.width).toBe(0);
            expect(drawn.map(({ from, at }) => [from, at])).toEqual([
                [second, 3000],
                [second, 3200],
            ]);
            // Within the same second, nothing more to ask.
            film.pointAt(3200.4);
            second.currentTime = 0;
            film.pointAt(3200.8);
            expect(second.currentTime).toBe(0);
            expect(made).toHaveLength(1);
        });

        it('leaves the time alone when the picture is late, and still goes to the next place', () => {
            const film = bar({ src: ON_DISK });
            film.pointAt(100);
            opened(made[0]);
            arrived(made[0]);
            expect(film.pointAt(200)).not.toBeNull();
            jest.advanceTimersByTime(LOCAL_FRAME_LATE_MS);
            expect(film.picture()).toBeNull();

            film.pointAt(300);
            expect(made[0].currentTime).toBe(300);
            // The pointer goes on while that one is late too: never its
            // picture above another time.
            film.pointAt(400);
            expect(made[0].currentTime).toBe(300);
            jest.advanceTimersByTime(LOCAL_FRAME_LATE_MS);
            expect(made[0].currentTime).toBe(400);
            // The end of the seek to 300, told once 400 was asked for.
            made[0].seeking = true;
            arrived(made[0]);
            film.pointAt(500);
            expect(film.picture()).toBeNull();
            expect(made[0].currentTime).toBe(400);
            made[0].seeking = false;
            arrived(made[0]);
            expect(made[0].currentTime).toBe(500);
            arrived(made[0]);
            expect(film.picture()).not.toBeNull();
            expect(drawn.map(({ at }) => at)).toEqual([100, 400, 500]);

            // Late, and the pointer still there: it shows once it comes.
            film.pointAt(600);
            jest.advanceTimersByTime(LOCAL_FRAME_LATE_MS);
            expect(film.picture()).toBeNull();
            arrived(made[0]);
            expect(film.picture()).not.toBeNull();

            // A video whose first frame never says it is there.
            const silent = bar({ src: ON_DISK });
            silent.pointAt(100);
            opened(made[1], false);
            arrived(made[1]);
            jest.advanceTimersByTime(LOCAL_FRAME_LATE_MS - 1);
            expect(silent.picture()).toBeNull();
            jest.advanceTimersByTime(1);
            expect(silent.picture()).not.toBeNull();
            silent.pointAt(200);
            const before = silent.picture();
            arrived(made[1]);
            expect(silent.picture()).not.toBe(before);
        });

        it('closes the file ten seconds after the pointer left, or with the player', () => {
            const film = bar({ src: ON_DISK });
            film.pointAt(100);
            opened(made[0]);
            arrived(made[0]);
            film.pointAt(null);
            jest.advanceTimersByTime(LOCAL_FRAMES_REST_MS - 1);
            // Back in time, the same one: never the picture of before.
            expect(film.pointAt(200)).toBeNull();
            jest.advanceTimersByTime(LOCAL_FRAMES_REST_MS);
            expect(made).toHaveLength(1);
            expect(made[0].querySelector('source')).not.toBeNull();

            film.pointAt(null);
            load.mockClear();
            jest.advanceTimersByTime(LOCAL_FRAMES_REST_MS);
            expect(made[0].querySelector('source')).toBeNull();
            expect(load.mock.contexts).toEqual([made[0]]);

            film.pointAt(300);
            expect(made).toHaveLength(2);
            film.injector.destroy();
            expect(made[1].querySelector('source')).toBeNull();
        });

        it('reads the file while the relay gives its sound; one it cannot read, it does not insist and shows what was seen', () => {
            const film = bar({ src: RELAYED, film: ON_DISK });
            film.playAt(4);
            film.pointAt(100);
            expect(made[0].querySelector('source')?.src).toBe(ON_DISK);
            opened(made[0]);
            arrived(made[0]);
            expect(film.picture()).not.toBeNull();
            expect(drawn[1]).toEqual({ from: made[0], at: 100 });

            made[0].querySelector('source')?.dispatchEvent(new Event('error'));
            expect(film.pointAt(200)).toBeNull();
            expect(film.pointAt(4)).not.toBeNull();
            expect(made).toHaveLength(1);

            // Another player than the page's own video.
            const elsewhere = bar({ film: ON_DISK });
            elsewhere.video.remove();
            elsewhere.pointAt(100);
            expect(made).toHaveLength(1);
        });

        it('stays with the part already there while the film still downloads', () => {
            const film = bar({ src: ON_DISK });
            film.rest.set({ arrived: 0.5, stopped: false });
            film.pointAt(FILM_SECONDS * 0.51);
            expect(made).toEqual([]);
            film.pointAt(FILM_SECONDS * 0.49);
            expect(made).toHaveLength(1);
        });
    });

    it('sits above the time, and the label moves by its width to stay inside the player', () => {
        TestBed.configureTestingModule({
            imports: [PlayerTimelineComponent, TranslateModule.forRoot()],
        });
        const state = signal<PlayerControlsState>({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: 400,
        });
        const timeline = new ControlsTimeline(state);
        const label = new ControlsTimelineLabel({
            duration: timeline.duration,
            interactive: signal(true),
        });
        const fixture = TestBed.createComponent(PlayerTimelineComponent);
        const host = fixture.nativeElement as HTMLElement;
        const query = (id: string) =>
            host.querySelector<HTMLElement>(
                `[data-test-id="player-controls-timeline-${id}"]`
            );
        for (const [name, value] of Object.entries({
            timeline,
            label,
            seekable: true,
            canSeek: true,
        })) {
            fixture.componentRef.setInput(name, value);
        }
        jest.spyOn(
            HTMLElement.prototype,
            'getBoundingClientRect'
        ).mockReturnValue({ left: 0, right: 800, width: 800 } as DOMRect);
        jest.spyOn(
            HTMLElement.prototype,
            'offsetWidth',
            'get'
        ).mockImplementation(() => (query('picture') ? 202 : 40));
        label.pointerSeconds.set(0);
        fixture.detectChanges();
        expect(query('picture')).toBeNull();
        expect(query('label')?.textContent?.trim()).toBe('0:00');

        label.pointerSeconds.set(400);
        const canvas = document.createElement('canvas');
        fixture.componentRef.setInput('picture', {
            canvas,
            width: 192,
            height: 80,
        });
        fixture.detectChanges();
        const picture = query('picture');
        expect(picture?.firstElementChild).toBe(canvas);
        expect(picture?.style.width).toBe('192px');
        expect(picture?.style.height).toBe('80px');
        expect(picture?.nextElementSibling?.textContent?.trim()).toBe('6:40');
        // 8 px in from the player's right edge.
        expect(query('label')?.style.left).toBe(`${800 - 8 - 202}px`);

        // The same place, its picture gone: the label is placed again.
        fixture.componentRef.setInput('picture', null);
        fixture.detectChanges();
        expect(query('label')?.style.left).toBe(`${800 - 8 - 40}px`);
        fixture.destroy();
    });
});
