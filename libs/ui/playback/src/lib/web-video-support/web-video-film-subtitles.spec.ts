import type {
    AudioRelaySubtitlePicture,
    AudioRelaySubtitleTrack,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import { SubtitlePictureLayer } from './subtitle-picture-layer';
import { type FilmView, subtitlePicturePlace } from './subtitle-picture-place';
import {
    FILM_SUBTITLES_READ_INTERVAL_MS,
    WebVideoFilmSubtitles,
    isRetiredFilmSubtitleTrack,
} from './web-video-film-subtitles';
import { WebVideoNativeTextTracks } from './web-video-native-text-tracks';
import {
    addPictureCue,
    markPictureSubtitleTrack,
    pictureOfCue,
} from './web-video-subtitle-pictures';

class FakeVTTCue {
    constructor(
        public startTime: number,
        public endTime: number,
        public text: string
    ) {}
}

class FakeTextTrack {
    kind = 'subtitles';
    mode: TextTrackMode = 'hidden';
    readonly added: FakeVTTCue[] = [];

    constructor(
        public label: string,
        public language: string
    ) {}

    addCue(cue: FakeVTTCue): void {
        this.added.push(cue);
    }

    removeCue(cue: FakeVTTCue): void {
        const index = this.added.indexOf(cue);
        if (index >= 0) {
            this.added.splice(index, 1);
        }
    }
}

const TRACKS: AudioRelaySubtitleTrack[] = [
    { index: 0, language: 'fre', title: '' },
    { index: 2, language: 'eng', title: 'SDH' },
];

/** The [startTime, endTime] of the lines still on the track. */
function cueTimes(track: FakeTextTrack): number[][] {
    return track.added.map((cue) => [cue.startTime, cue.endTime]);
}

function readMock() {
    return jest.fn<
        Promise<AudioRelaySubtitlesUpdate | null>,
        [string, number]
    >();
}

function deferred() {
    let resolve: (value: AudioRelaySubtitlesUpdate | null) => void = () =>
        undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<AudioRelaySubtitlesUpdate | null>((ok, ko) => {
        resolve = ok;
        reject = ko;
    });
    return { promise, resolve, reject };
}

const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe('WebVideoFilmSubtitles', () => {
    const lang = document.documentElement.lang;
    let video: EventTarget & {
        addTextTrack: jest.Mock<FakeTextTrack, [string, string, string]>;
        ownerDocument: Document;
    };
    let warn: jest.Mock;
    let subtitles: WebVideoFilmSubtitles;

    beforeEach(() => {
        jest.useFakeTimers();
        document.documentElement.lang = 'fr';
        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
        video = Object.assign(new EventTarget(), {
            addTextTrack: jest.fn(
                (_kind: string, label: string, language: string) =>
                    new FakeTextTrack(label, language)
            ),
            ownerDocument: document,
        });
        warn = jest.fn();
        subtitles = new WebVideoFilmSubtitles({
            video: video as unknown as HTMLVideoElement,
            warn,
        });
    });

    afterEach(() => {
        subtitles.stop();
        jest.useRealTimers();
        document.documentElement.lang = lang;
        delete (globalThis as { VTTCue?: unknown }).VTTCue;
    });

    function createdTracks(): FakeTextTrack[] {
        return video.addTextTrack.mock.results.map(
            (result) => result.value as FakeTextTrack
        );
    }

    it('puts each line on its language track at the film second minus the start, again at each jump, and lets the tracks go at the end', async () => {
        const read = jest
            .fn()
            .mockResolvedValueOnce({
                tracks: TRACKS,
                cues: [
                    {
                        track: 0,
                        startSeconds: 61.005,
                        endSeconds: 62.005,
                        text: 'Bonjour 61',
                    },
                    {
                        track: 2,
                        startSeconds: 70,
                        endSeconds: 71,
                        text: 'Hello 70',
                    },
                ],
                next: 2,
            })
            .mockResolvedValue({ tracks: TRACKS, cues: [], next: 2 });

        subtitles.start('tok', 60, read);
        await flush();

        expect(video.addTextTrack.mock.calls).toEqual([
            ['subtitles', 'Français', 'fr'],
            ['subtitles', 'Anglais · SDH', 'en'],
        ]);
        expect(read).toHaveBeenNthCalledWith(1, 'tok', 0);
        const [french, english] = createdTracks();
        expect(cueTimes(french)).toEqual([
            [expect.closeTo(1.005, 3), expect.closeTo(2.005, 3)],
        ]);

        // One read at a time, a second after the previous one answered.
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS - 1);
        expect(read).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        await flush();
        expect(read).toHaveBeenNthCalledWith(2, 'tok', 2);

        // Both shown: one that is not waits (the delay spec, idea 19).
        french.mode = 'showing';
        english.mode = 'showing';
        subtitles.setOffset(30); // a jump back
        expect(cueTimes(french)).toEqual([
            [expect.closeTo(31.005, 3), expect.closeTo(32.005, 3)],
        ]);
        subtitles.setOffset(65); // a jump past the French line
        expect(cueTimes(french)).toEqual([]);
        expect(cueTimes(english)).toEqual([
            [expect.closeTo(5, 3), expect.closeTo(6, 3)],
        ]);
        french.mode = 'hidden';
        english.mode = 'hidden';

        subtitles.stop();
        expect(french.mode).toBe('disabled');
        expect(cueTimes(french)).toEqual([]);
        expect(isRetiredFilmSubtitleTrack(french as unknown as TextTrack)).toBe(
            true
        );
        expect(english.mode).toBe('disabled');
        expect(cueTimes(english)).toEqual([]);

        // A second film with French again: the same track, no new one.
        subtitles.start(
            'tok2',
            0,
            jest.fn().mockResolvedValue({
                tracks: [{ index: 0, language: 'fre', title: '' }],
                cues: [],
                next: 0,
            })
        );
        await flush();
        expect(video.addTextTrack).toHaveBeenCalledTimes(2);
        expect(isRetiredFilmSubtitleTrack(french as unknown as TextTrack)).toBe(
            false
        );
        expect(french.mode).toBe('hidden');
        expect(
            isRetiredFilmSubtitleTrack(english as unknown as TextTrack)
        ).toBe(true);
    });

    it('stops reading at the stop, and throws away an answer that comes after it', async () => {
        const pending = deferred();
        const read = readMock().mockReturnValueOnce(pending.promise);

        subtitles.start('tok', 0, read);
        subtitles.stop();
        pending.resolve({
            tracks: TRACKS,
            cues: [{ track: 0, startSeconds: 1, endSeconds: 2, text: 'Hi' }],
            next: 1,
        });
        await flush();
        jest.advanceTimersByTime(5 * FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();

        expect(read).toHaveBeenCalledTimes(1);
        expect(video.addTextTrack).not.toHaveBeenCalled();
    });

    it('throws away the answer of a film another one replaced', async () => {
        const first = deferred();
        const firstRead = readMock().mockReturnValueOnce(first.promise);
        const secondRead = readMock().mockResolvedValue({
            tracks: [{ index: 0, language: 'eng', title: '' }],
            cues: [],
            next: 0,
        });

        subtitles.start('one', 0, firstRead);
        subtitles.start('two', 0, secondRead);
        first.resolve({ tracks: TRACKS, cues: [], next: 0 });
        await flush();

        expect(video.addTextTrack.mock.calls).toEqual([
            ['subtitles', 'Anglais', 'en'],
        ]);
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();
        expect(firstRead).toHaveBeenCalledTimes(1);
        expect(secondRead).toHaveBeenCalledTimes(2);
    });

    it('waits for a slow read before asking again', async () => {
        const slow = deferred();
        const read = readMock()
            .mockReturnValueOnce(slow.promise)
            .mockResolvedValue({ tracks: [], cues: [], next: 0 });

        subtitles.start('tok', 0, read);
        jest.advanceTimersByTime(10 * FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();
        expect(read).toHaveBeenCalledTimes(1);

        slow.resolve({ tracks: [], cues: [], next: 0 });
        await flush();
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('reads no more once the relay answers that its session is closed', async () => {
        const read = readMock().mockResolvedValue(null);

        subtitles.start('tok', 0, read);
        await flush();
        jest.advanceTimersByTime(5 * FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();

        expect(read).toHaveBeenCalledTimes(1);
    });

    it('warns once when reads fail, and keeps reading a second apart', async () => {
        const read = readMock()
            .mockRejectedValueOnce(new Error('no handler'))
            .mockRejectedValueOnce(new Error('no handler'))
            .mockResolvedValue({
                tracks: [{ index: 0, language: 'fre', title: '' }],
                cues: [],
                next: 0,
            });

        subtitles.start('tok', 0, read);
        await flush();
        expect(warn).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();
        expect(read).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();

        expect(read).toHaveBeenCalledTimes(3);
        expect(video.addTextTrack.mock.calls).toEqual([
            ['subtitles', 'Français', 'fr'],
        ]);
    });

    it('skips a line of a track the film does not list, and shows a line sent twice once', async () => {
        const line = {
            track: 0,
            startSeconds: 10,
            endSeconds: 12,
            text: 'Oui',
        };
        const read = readMock()
            .mockResolvedValueOnce({
                tracks: [{ index: 0, language: 'fre', title: '' }],
                cues: [
                    line,
                    { track: 7, startSeconds: 10, endSeconds: 12, text: 'Ja' },
                ],
                next: 2,
            })
            .mockResolvedValue({
                tracks: [{ index: 0, language: 'fre', title: '' }],
                cues: [line],
                next: 3,
            });

        subtitles.start('tok', 0, read);
        await flush();
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();

        expect(read).toHaveBeenNthCalledWith(2, 'tok', 2);
        const [french] = createdTracks();
        expect(video.addTextTrack).toHaveBeenCalledTimes(1);
        expect(cueTimes(french)).toEqual([[10, 12]]);
    });

    it('places the lines that came before the track listing once it comes, asked for again within 250 ms', async () => {
        const read = readMock()
            .mockResolvedValueOnce({
                tracks: null,
                cues: [
                    { track: 0, startSeconds: 15, endSeconds: 16, text: 'A' },
                ],
                next: 1,
            })
            .mockResolvedValue({
                tracks: [{ index: 0, language: 'fre', title: '' }],
                cues: [],
                next: 1,
            });

        subtitles.start('tok', 10, read);
        await flush();
        expect(video.addTextTrack).not.toHaveBeenCalled();
        jest.advanceTimersByTime(250);
        await flush();

        expect(cueTimes(createdTracks()[0])).toEqual([[5, 6]]);
        // Listed: a second apart again.
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS - 1);
        expect(read).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(1);
        expect(read).toHaveBeenCalledTimes(3);
    });

    it('reads again as the relay picture comes, then every 250 ms for 5 s while a film subtitle shows', async () => {
        const tracks = [{ index: 0, language: 'fre', title: '' }];
        const read = readMock().mockResolvedValue({
            tracks,
            cues: [],
            next: 0,
        });
        subtitles.start('tok', 600, read);
        await flush();
        const [french] = createdTracks();
        jest.advanceTimersByTime(300);
        expect(read).toHaveBeenCalledTimes(1);

        // The line under way is there with the picture, not a read later.
        read.mockResolvedValueOnce({
            tracks,
            cues: [{ track: 0, startSeconds: 599, endSeconds: 602, text: 'A' }],
            next: 1,
        });
        video.dispatchEvent(new Event('loadeddata'));
        await flush();
        expect(read).toHaveBeenCalledTimes(2);
        expect(cueTimes(french)).toEqual([[0, 2]]);

        // No subtitle shows: a second apart, as before.
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS - 1);
        expect(read).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(1);
        await flush();
        expect(read).toHaveBeenCalledTimes(3);

        // A jump with the French shown: 20 quick reads, then a second apart.
        french.mode = 'showing';
        subtitles.setOffset(900);
        video.dispatchEvent(new Event('loadeddata'));
        await flush();
        expect(read).toHaveBeenCalledTimes(4);
        for (let i = 0; i < 20; i += 1) {
            jest.advanceTimersByTime(250);
            await flush();
        }
        expect(read).toHaveBeenCalledTimes(24);
        jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS - 1);
        expect(read).toHaveBeenCalledTimes(24);
        jest.advanceTimersByTime(1);
        await flush();
        expect(read).toHaveBeenCalledTimes(25);

        subtitles.stop();
        video.dispatchEvent(new Event('loadeddata'));
        expect(read).toHaveBeenCalledTimes(25);
    });

    it('starts a line already playing at the relay start from 0', async () => {
        const read = readMock().mockResolvedValue({
            tracks: [{ index: 0, language: 'fre', title: '' }],
            cues: [{ track: 0, startSeconds: 98, endSeconds: 103, text: 'B' }],
            next: 1,
        });

        subtitles.start('tok', 100, read);
        await flush();

        expect(cueTimes(createdTracks()[0])).toEqual([[0, 3]]);
    });

    it('names a track by its language, keeping a title only when it says more', async () => {
        const read = readMock().mockResolvedValue({
            tracks: [
                { index: 0, language: 'fre', title: 'French' },
                { index: 1, language: 'ger', title: 'Forced' },
                { index: 2, language: 'und', title: 'Commentaires' },
                { index: 3, language: 'eng', title: 'Subtitle 4' },
                { index: 4, language: '', title: '' },
            ],
            cues: [],
            next: 0,
        });

        subtitles.start('tok', 0, read);
        await flush();

        expect(video.addTextTrack.mock.calls).toEqual([
            ['subtitles', 'Français', 'fr'],
            ['subtitles', 'Allemand · Forced', 'de'],
            ['subtitles', 'Commentaires', ''],
            ['subtitles', 'Anglais', 'en'],
            ['subtitles', '', ''],
        ]);
    });

    it('takes back a retired track only with the same name and language, and never one this film took', async () => {
        subtitles.start(
            'one',
            0,
            readMock().mockResolvedValue({
                tracks: [{ index: 0, language: 'fre', title: '' }],
                cues: [],
                next: 0,
            })
        );
        await flush();
        const [french] = createdTracks();
        subtitles.stop();

        subtitles.start(
            'two',
            0,
            readMock().mockResolvedValue({
                tracks: [
                    { index: 0, language: 'fre', title: 'SDH' },
                    { index: 1, language: 'fre', title: '' },
                    { index: 2, language: 'fre', title: '' },
                ],
                cues: [],
                next: 0,
            })
        );
        await flush();

        expect(video.addTextTrack.mock.calls).toEqual([
            ['subtitles', 'Français', 'fr'],
            ['subtitles', 'Français · SDH', 'fr'],
            ['subtitles', 'Français', 'fr'],
        ]);
        expect(isRetiredFilmSubtitleTrack(french as unknown as TextTrack)).toBe(
            false
        );
    });

    it('puts a picture on a track of its own as an empty line, and moves only its end once that is known (idea 17)', async () => {
        const line = {
            track: 1,
            startSeconds: 61,
            endSeconds: 71,
            text: '',
            picture: BLURAY,
        };
        const tracks: AudioRelaySubtitleTrack[] = [
            { index: 0, language: 'fre', title: '' },
            { index: 1, language: 'fre', title: '', picture: 'bluray' },
        ];
        const read = readMock()
            .mockResolvedValueOnce({ tracks, cues: [line], next: 1 })
            .mockResolvedValueOnce({
                tracks,
                cues: [
                    { ...line, endSeconds: 64 },
                    // What the phone's server gives is checked: no picture.
                    {
                        ...line,
                        startSeconds: 80,
                        endSeconds: 81,
                        picture: { ...BLURAY, id: 8, planeWidth: 0 },
                    },
                ],
                next: 3,
            })
            .mockResolvedValue({ tracks, cues: [], next: 3 });
        subtitles.start('tok', 60, read, RELAY);
        await flush();

        const [text, pictures] = createdTracks();
        const menu = new WebVideoNativeTextTracks({
            video: {
                textTracks: [text, pictures],
            } as unknown as HTMLVideoElement,
            showCaptions: () => false,
            refresh: jest.fn(),
        });
        menu.bind();
        expect(menu.getSubtitleTracks().map((one) => one.picture)).toEqual([
            undefined,
            true,
        ]);
        const [cue] = pictures.added;
        const pictureOf = (one: FakeVTTCue) =>
            pictureOfCue(one as unknown as TextTrackCue);
        expect(cue.text).toBe('');
        expect(pictureOf(cue)).toEqual({
            ...BLURAY,
            url: `${RELAY}/subtitle/7.png`,
        });
        expect(cueTimes(pictures)).toEqual([[1, 11]]);

        await jest.advanceTimersByTimeAsync(FILM_SUBTITLES_READ_INTERVAL_MS);
        // The same line: what shows it never blinks.
        expect(pictures.added).toEqual([cue]);
        expect(cueTimes(pictures)).toEqual([[1, 4]]);

        // A jump keeps the end that was told last (shown: one that is not
        // waits, idea 19).
        pictures.mode = 'showing';
        subtitles.setOffset(62);
        expect(cueTimes(pictures)).toEqual([[0, 2]]);
        expect(pictureOf(pictures.added[0])?.id).toBe(7);

        // A track of text never takes a retired one of pictures back.
        subtitles.stop();
        subtitles.start(
            'two',
            0,
            readMock().mockResolvedValue({
                tracks: [tracks[1]],
                cues: [],
                next: 0,
            })
        );
        await flush();
        expect(createdTracks()).toHaveLength(2);
        const retired = [text, pictures].map((track) =>
            isRetiredFilmSubtitleTrack(track as unknown as TextTrack)
        );
        expect(retired).toEqual([true, false]);
    });

    it('fails closed when the runtime lacks addTextTrack or VTTCue', async () => {
        const read = readMock().mockResolvedValue({
            tracks: TRACKS,
            cues: [],
            next: 0,
        });
        delete (globalThis as { VTTCue?: unknown }).VTTCue;

        expect(() => subtitles.start('tok', 0, read)).not.toThrow();
        await flush();
        expect(read).not.toHaveBeenCalled();

        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
        const bare = new WebVideoFilmSubtitles({
            video: { ownerDocument: document } as unknown as HTMLVideoElement,
        });
        expect(() => bare.start('tok', 0, read)).not.toThrow();
        await flush();
        expect(read).not.toHaveBeenCalled();
        expect(() => bare.setOffset(10)).not.toThrow();
        expect(() => bare.stop()).not.toThrow();
    });
});

const RELAY = 'http://127.0.0.1:4000/audio-relay/tok';

/** A line at the foot of a Blu-ray's screen, in the middle. */
const BLURAY: AudioRelaySubtitlePicture = {
    id: 7,
    planeWidth: 1920,
    planeHeight: 1080,
    x: 660,
    y: 950,
    width: 600,
    height: 80,
};
/** The same on a DVD's. */
const DVD: AudioRelaySubtitlePicture = {
    ...BLURAY,
    planeWidth: 720,
    planeHeight: 576,
    x: 60,
    y: 480,
    height: 50,
};

describe('subtitlePicturePlace — a subtitle that is a picture (idea 17)', () => {
    /** A <video> as large as the player. */
    const view = (
        width: number,
        height: number,
        ratio: number,
        fit = 'contain',
        cut = 0,
        sides = 0
    ): FilmView => ({
        room: { width, height },
        video: { left: 0, top: 0, width, height },
        ratio,
        fit,
        cut: { height: cut, width: sides },
    });

    it.each<
        [
            where: string,
            picture: AudioRelaySubtitlePicture,
            film: FilmView,
            place: [left: number, top: number, width: number, height: number],
        ]
    >([
        [
            'in the bar below a film whose own bars were cut off the file',
            BLURAY,
            view(960, 540, 2.4),
            [330, 475, 300, 40],
        ],
        [
            'at the size it has on a film cut on its sides',
            BLURAY,
            view(960, 540, 4 / 3),
            [330, 475, 300, 40],
        ],
        [
            'inside the player when the film goes past it',
            BLURAY,
            view(960, 540, 2.4, 'cover'),
            [277.5, 486, 405, 54],
        ],
        [
            'as enlarged as the film',
            BLURAY,
            view(1280, 720, 16 / 9, 'cover', (1 - 16 / 9 / 2.39) / 2),
            [371.13, 648.3, 537.75, 71.7],
        ],
        [
            'as enlarged as a film without the bars on its sides',
            BLURAY,
            view(960, 540, 16 / 9, 'cover', 0, 0.125),
            [280, 486.67, 400, 53.33],
        ],
        [
            'as stretched as the film',
            BLURAY,
            view(960, 540, 4 / 3, 'fill'),
            [280, 475, 400, 40],
        ],
        [
            'smaller when it is wider than a phone held upright',
            BLURAY,
            view(400, 800, 16 / 9, 'cover'),
            [0, 709.63, 400, 53.33],
        ],
        [
            'on a wide DVD',
            DVD,
            view(1600, 900, 2.35),
            [133.33, 750, 1333.33, 78.13],
        ],
        ['on a 4:3 DVD', DVD, view(1600, 900, 4 / 3), [300, 750, 1000, 78.13]],
        [
            'beside the bars of a forced shape',
            BLURAY,
            {
                ...view(960, 540, 2.4, 'fill'),
                video: { left: 120, top: 0, width: 720, height: 540 },
            },
            [367.5, 486, 225, 54],
        ],
    ])('goes %s', (_where, picture, film, [left, top, width, height]) => {
        const place = subtitlePicturePlace(picture, film);
        const found = [place.left, place.top, place.width, place.height];
        [left, top, width, height].forEach((wanted, at) =>
            expect(found[at]).toBeCloseTo(wanted, 1)
        );
        expect(place.below).toBeCloseTo(film.room.height - top - height, 1);
    });
});

/** A track whose lines are due when the test says so. */
class SpeakingTrack extends EventTarget {
    readonly kind = 'subtitles';
    mode: TextTrackMode = 'hidden';
    readonly cues: VTTCue[] = [];
    activeCues: VTTCue[] = [];

    addCue(cue: VTTCue): void {
        this.cues.push(cue);
    }

    due(...cues: VTTCue[]): void {
        this.activeCues = cues;
        this.dispatchEvent(new Event('cuechange'));
    }
}

describe('SubtitlePictureLayer — the picture over the film (idea 17)', () => {
    let tracks: SpeakingTrack[] & EventTarget;
    let video: HTMLVideoElement;
    let image: HTMLImageElement;
    let layer: SubtitlePictureLayer;
    /** The pictures waited for, in order, and how each wait ends. */
    let waits: { ready: () => void; gone: () => void }[];
    const proto = HTMLImageElement.prototype as { decode?: unknown };
    const decode = proto.decode;

    const url = (id: number) => `${RELAY}/subtitle/${id}.png`;
    const shown = () => (image.hidden ? null : image.src);
    const fixed = (target: object, values: Record<string, unknown>) => {
        for (const [name, value] of Object.entries(values))
            Object.defineProperty(target, name, { value, configurable: true });
    };

    function addTrack(pictures = true): SpeakingTrack {
        const track = new SpeakingTrack();
        if (pictures) markPictureSubtitleTrack(track as unknown as TextTrack);
        tracks.push(track);
        tracks.dispatchEvent(new Event('addtrack'));
        return track;
    }

    function addLine(track: SpeakingTrack, id: number, start: number): VTTCue {
        const cue = addPictureCue(
            track as unknown as TextTrack,
            FakeVTTCue as unknown as typeof VTTCue,
            {
                track: 0,
                startSeconds: start,
                endSeconds: start + 2,
                text: '',
                picture: { ...BLURAY, id },
            },
            0,
            RELAY
        );
        if (!cue) throw new Error('the line was refused');
        return cue;
    }

    function show(track: SpeakingTrack): void {
        for (const one of tracks)
            one.mode = one === track ? 'showing' : 'hidden';
        tracks.dispatchEvent(new Event('change'));
    }

    beforeEach(() => {
        waits = [];
        proto.decode = () =>
            new Promise<void>((ready, gone) => waits.push({ ready, gone }));
        // An array that speaks, as a TextTrackList does.
        const list = new EventTarget();
        tracks = Object.assign([] as SpeakingTrack[], {
            addEventListener: list.addEventListener.bind(list),
            removeEventListener: list.removeEventListener.bind(list),
            dispatchEvent: list.dispatchEvent.bind(list),
        });
        const room = document.createElement('div');
        video = document.createElement('video');
        image = document.createElement('img');
        image.hidden = true;
        room.append(video, image);
        fixed(room, { clientWidth: 960, clientHeight: 540 });
        fixed(video, {
            textTracks: tracks,
            videoWidth: 1920,
            videoHeight: 800,
            offsetWidth: 960,
            offsetHeight: 540,
            currentTime: 0,
        });
        layer = new SubtitlePictureLayer(video, image);
        layer.attach();
    });

    afterEach(() => {
        layer.destroy();
        if (decode) proto.decode = decode;
        else delete proto.decode;
    });

    it('shows the picture of the line due at its place, until the line ends', async () => {
        const track = addTrack();
        const line = addLine(track, 7, 10);
        show(track);
        track.due(line);
        expect(shown()).toBeNull();

        waits[0].ready();
        await flush();
        expect(shown()).toBe(url(7));
        const { left, top, width, height } = image.style;
        expect([left, top, width, height].map(parseFloat)).toEqual([
            330, 475, 300, 40,
        ]);
        expect(image.style.getPropertyValue('--picture-below')).toBe('25px');

        track.due();
        expect(shown()).toBeNull();
    });

    it('keeps a line on screen until the next one, read ahead, is ready', async () => {
        const track = addTrack();
        const first = addLine(track, 1, 10);
        const second = addLine(track, 2, 12);
        addLine(track, 3, 14);
        const made = jest.spyOn(document, 'createElement');
        const read = () =>
            made.mock.results.map(
                ({ value }) => (value as HTMLImageElement).src
            );
        show(track);
        expect(read()).toEqual([url(1)]);
        fixed(video, { currentTime: 10 });
        track.due(first);
        waits[0].ready();
        await flush();
        expect(read()).toEqual([url(1), url(2)]);

        // Both at once: the end of the first one is still a guess.
        fixed(video, { currentTime: 12 });
        track.due(first, second);
        expect(shown()).toBe(url(1));
        waits[1].ready();
        await flush();
        expect(shown()).toBe(url(2));
        expect(read()).toEqual([url(1), url(2), url(3)]);
        made.mockRestore();
    });

    it('shows nothing of a picture the relay no longer keeps, nor of one ready too late', async () => {
        const track = addTrack();
        const lines = [1, 2, 3].map((id) => addLine(track, id, id * 10));
        show(track);
        track.due(lines[0]);
        waits[0].ready();
        await flush();

        track.due(lines[1]);
        waits[1].gone();
        await flush();
        expect(shown()).toBeNull();

        track.due(lines[2]);
        track.due();
        waits[2].ready();
        await flush();
        expect(shown()).toBeNull();
    });

    it('follows the track that shows, and never one of text', async () => {
        const text = addTrack(false);
        const french = addTrack();
        const english = addTrack();
        french.activeCues = [addLine(french, 1, 10)];
        english.activeCues = [addLine(english, 2, 10)];

        show(french);
        show(english);
        waits[1].ready();
        waits[0].ready();
        await flush();
        expect(shown()).toBe(url(2));

        show(text);
        expect(shown()).toBeNull();
    });

    it('takes its place once the size of the film is known, and again when its format changes', async () => {
        const track = addTrack();
        const line = addLine(track, 1, 10);
        fixed(video, { videoWidth: 0, videoHeight: 0 });
        show(track);
        track.due(line);
        waits[0].ready();
        await flush();
        expect(shown()).toBeNull();

        fixed(video, { videoWidth: 1920, videoHeight: 1080 });
        video.dispatchEvent(new Event('loadedmetadata'));
        expect(shown()).toBe(url(1));
        expect(parseFloat(image.style.width)).toBe(300);

        // The picture button: 10 % of the film out above, and below.
        video.style.setProperty('--picture-cut', '10%');
        video.dataset['pictureFormat'] = 'zoom';
        fixed(video, { offsetHeight: 270 });
        await flush();
        expect(parseFloat(image.style.width)).toBeCloseTo(187.5, 1);
    });

    it('lets go of everything when the player closes', async () => {
        const track = addTrack();
        const line = addLine(track, 1, 10);
        show(track);
        track.due(line);
        layer.destroy();
        waits[0].ready();
        await flush();
        expect(shown()).toBeNull();

        track.due(line);
        expect(waits).toHaveLength(1);
    });
});
