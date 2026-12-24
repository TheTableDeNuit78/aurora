import type {
    AudioRelaySubtitleTrack,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import {
    FILM_SUBTITLES_READ_INTERVAL_MS,
    WebVideoFilmSubtitles,
    isRetiredFilmSubtitleTrack,
} from './web-video-film-subtitles';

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
    let video: {
        addTextTrack: jest.Mock<FakeTextTrack, [string, string, string]>;
        ownerDocument: Document;
    };
    let warn: jest.Mock;
    let subtitles: WebVideoFilmSubtitles;

    beforeEach(() => {
        jest.useFakeTimers();
        document.documentElement.lang = 'fr';
        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
        video = {
            addTextTrack: jest.fn(
                (_kind: string, label: string, language: string) =>
                    new FakeTextTrack(label, language)
            ),
            ownerDocument: document,
        };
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
