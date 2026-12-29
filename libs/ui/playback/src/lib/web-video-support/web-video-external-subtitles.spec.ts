import {
    EXTERNAL_SUBTITLE_TRACK_ID_BASE,
    WebVideoExternalSubtitles,
} from './web-video-external-subtitles';
import type { ExternalSubtitleFile } from './external-subtitle-cues.util';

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

    constructor(public label: string) {}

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

const SRT_FILE: ExternalSubtitleFile = {
    name: 'movie.srt',
    format: 'srt',
    content: [
        '1',
        '00:00:01,000 --> 00:00:03,000',
        'Hello',
        '',
        '2',
        '00:00:10,000 --> 00:00:12,000',
        'World',
        '',
    ].join('\n'),
};

describe('WebVideoExternalSubtitles', () => {
    let video: { addTextTrack: jest.Mock };
    let deselectEngineSubtitles: jest.Mock;
    let refresh: jest.Mock;
    let session: WebVideoExternalSubtitles;

    beforeEach(() => {
        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
        video = {
            addTextTrack: jest.fn(
                (_kind: string, label: string) => new FakeTextTrack(label)
            ),
        };
        deselectEngineSubtitles = jest.fn();
        refresh = jest.fn();
        session = new WebVideoExternalSubtitles({
            getVideo: () => video as unknown as HTMLVideoElement,
            deselectEngineSubtitles,
            refresh,
        });
    });

    afterEach(() => {
        delete (globalThis as { VTTCue?: unknown }).VTTCue;
    });

    function lastTrack(): FakeTextTrack {
        return video.addTextTrack.mock.results.at(-1)?.value as FakeTextTrack;
    }

    it('creates a native track, adds cues, and selects the file', () => {
        expect(session.addFromFile(SRT_FILE)).toBe(true);

        const track = lastTrack();
        expect(video.addTextTrack).toHaveBeenCalledWith(
            'subtitles',
            'movie.srt'
        );
        expect(track.mode).toBe('showing');
        expect(track.added.map((cue) => [cue.startTime, cue.endTime])).toEqual([
            [1, 3],
            [10, 12],
        ]);
        expect(deselectEngineSubtitles).toHaveBeenCalled();
        expect(session.getTracks()).toEqual([
            {
                id: EXTERNAL_SUBTITLE_TRACK_ID_BASE,
                label: 'movie.srt',
                selected: true,
            },
        ]);
        expect(session.ownsTrack(track as unknown as TextTrack)).toBe(true);
    });

    it('rejects files that yield no usable cue', () => {
        expect(
            session.addFromFile({
                name: 'broken.srt',
                format: 'srt',
                content: 'no cues here',
            })
        ).toBe(false);
        expect(session.hasTracks()).toBe(false);
    });

    it('re-times owned cues when the delay changes and keeps originals exact', () => {
        session.addFromFile(SRT_FILE);
        const track = lastTrack();

        session.setDelay(2.5);
        expect(track.added.map((cue) => [cue.startTime, cue.endTime])).toEqual([
            [3.5, 5.5],
            [12.5, 14.5],
        ]);

        // Negative delay keeps real cue times: negative values are legal and
        // simply never active. Clamping to [0, ~0] would stack every pre-roll
        // cue simultaneously at t=0.
        session.setDelay(-2);
        expect(track.added[0].startTime).toBe(-1);
        expect(track.added[0].endTime).toBe(1);

        session.setDelay(0);
        expect(track.added.map((cue) => [cue.startTime, cue.endTime])).toEqual([
            [1, 3],
            [10, 12],
        ]);
    });

    it('stretches the file shown when it was made for another frame rate, under the delay, each file keeping its own (idea 19)', () => {
        // Nothing loaded, or nothing shown: nothing to choose.
        expect(session.getFrameRate()).toBeUndefined();
        session.setFrameRate('25');
        const oneHour = {
            ...SRT_FILE,
            content: '1\n01:00:00,000 --> 01:00:02,000\nUne heure\n',
        };
        session.addFromFile(oneHour);
        const first = lastTrack();
        expect(session.getFrameRate()).toBe('film');

        // Written on the frame 90 000 of a film at 25 (3600 s): that frame
        // passes at 90 000 × 1001 / 24 000 = 3753.75 s on a film at 23.976.
        session.setFrameRate('25');
        expect(session.getFrameRate()).toBe('25');
        expect(first.added[0].startTime).toBeCloseTo(3753.75, 9);
        expect(first.added[0].endTime).toBeCloseTo(3755.835416667, 9);

        // The delay comes on top, not stretched.
        session.setDelay(-1.5);
        expect(first.added[0].startTime).toBeCloseTo(3752.25, 9);

        // Another file starts as the film; the first one keeps its choice.
        session.addFromFile({ ...oneHour, name: 'other.srt' });
        const second = lastTrack();
        expect(session.getFrameRate()).toBe('film');
        expect(second.added[0].startTime).toBe(3598.5);
        // The other way round: 86 313.69 frames at 23.976, read at 25.
        session.setFrameRate('23.976');
        expect(second.added[0].startTime).toBeCloseTo(3451.047452547, 6);
        expect(first.added[0].startTime).toBeCloseTo(3752.25, 9);
        session.select(EXTERNAL_SUBTITLE_TRACK_ID_BASE);
        expect(session.getFrameRate()).toBe('25');

        // Back to the film's: every second is the very one of the file.
        session.setDelay(0);
        session.setFrameRate('film');
        expect(first.added.map((cue) => [cue.startTime, cue.endTime])).toEqual([
            [3600, 3602],
        ]);

        session.deselectAll();
        expect(session.getFrameRate()).toBeUndefined();
    });

    it('shows the words only while asked, each line at its own second, a later file too; then the file as it was (idea 18)', () => {
        const withSounds: ExternalSubtitleFile = {
            name: 'sounds.srt',
            format: 'srt',
            content: [
                '1',
                '00:00:01,000 --> 00:00:03,000',
                '[musique douce]',
                '',
                '2',
                '00:00:10,000 --> 00:00:12,000',
                'JEAN : Bonjour.',
                '',
            ].join('\n'),
        };
        const drawn = (track: FakeTextTrack) =>
            track.added.map((cue) => [cue.startTime, cue.endTime, cue.text]);
        session.addFromFile(withSounds);
        const track = lastTrack();
        const asInTheFile = [
            [1, 3, '[musique douce]'],
            [10, 12, 'JEAN : Bonjour.'],
        ];
        expect(drawn(track)).toEqual(asInTheFile);

        session.setDialogueOnly(true);
        expect(drawn(track)).toEqual([[10, 12, 'Bonjour.']]);
        expect(track.mode).toBe('showing');
        // The first line is gone: the delay still moves the right one.
        session.setDelay(1);
        expect(drawn(track)).toEqual([[11, 13, 'Bonjour.']]);
        session.setDelay(0);

        session.addFromFile({ ...withSounds, name: 'later.srt' });
        expect(drawn(lastTrack())).toEqual([[10, 12, 'Bonjour.']]);

        session.setDialogueOnly(false);
        expect(drawn(track)).toEqual(asInTheFile);
        expect(drawn(lastTrack())).toEqual(asInTheFile);
    });

    it('keeps exactly one external track showing and deselects on demand', () => {
        session.addFromFile(SRT_FILE);
        const first = lastTrack();
        session.addFromFile({ ...SRT_FILE, name: 'other.srt' });
        const second = lastTrack();

        expect(first.mode).toBe('hidden');
        expect(second.mode).toBe('showing');

        session.select(EXTERNAL_SUBTITLE_TRACK_ID_BASE);
        expect(first.mode).toBe('showing');
        expect(second.mode).toBe('hidden');

        session.deselectAll();
        expect(first.mode).toBe('hidden');
        expect(second.mode).toBe('hidden');
    });

    it('clear() disables tracks, removes cues, and resets the delay', () => {
        session.addFromFile(SRT_FILE);
        const track = lastTrack();
        session.setDelay(1);

        session.clear();

        expect(track.mode).toBe('disabled');
        expect(track.added).toHaveLength(0);
        expect(session.hasTracks()).toBe(false);
        expect(session.getDelay()).toBe(0);
        // addTextTrack tracks cannot leave the element: ownership must
        // survive clear() so the native enumeration keeps excluding them
        // instead of listing ghost tracks on the next source.
        expect(session.ownsTrack(track as unknown as TextTrack)).toBe(true);
    });

    it('keeps the external track showing when engine deselect disables all tracks (hls.js)', () => {
        // hls.js reacts to `subtitleTrack = -1` by disabling every
        // subtitle-kind TextTrack on the element. select() must deselect the
        // engine BEFORE setting its own modes so its writes win.
        deselectEngineSubtitles.mockImplementation(() => {
            for (const result of video.addTextTrack.mock.results) {
                (result.value as FakeTextTrack).mode = 'disabled';
            }
        });

        expect(session.addFromFile(SRT_FILE)).toBe(true);
        expect(lastTrack().mode).toBe('showing');
    });

    it('reports selection separately from loaded files', () => {
        session.addFromFile(SRT_FILE);
        expect(session.hasTracks()).toBe(true);
        expect(session.hasSelectedTrack()).toBe(true);

        session.deselectAll();
        expect(session.hasTracks()).toBe(true);
        expect(session.hasSelectedTrack()).toBe(false);
    });

    it('silences and retains ownership of a track whose attach fails mid-file', () => {
        const failingTrack = new FakeTextTrack('broken.srt');
        let added = 0;
        failingTrack.addCue = (cue: FakeVTTCue) => {
            added += 1;
            if (added > 1) {
                throw new Error('addCue rejected');
            }
            failingTrack.added.push(cue);
        };
        video.addTextTrack.mockReturnValueOnce(failingTrack);

        expect(session.addFromFile({ ...SRT_FILE, name: 'broken.srt' })).toBe(
            false
        );

        expect(session.hasTracks()).toBe(false);
        // The half-populated track is silenced, emptied, and stays owned so
        // the native enumeration cannot surface it as a phantom engine track.
        expect(failingTrack.mode).toBe('disabled');
        expect(failingTrack.added).toHaveLength(0);
        expect(session.ownsTrack(failingTrack as unknown as TextTrack)).toBe(
            true
        );
    });

    it("places a relayed film's file lines at their second of the film less the relay's start, and moves them with it (3R-SOUS-TITRES-FICHIER-FILM-RELAYE-DECALES-F5)", () => {
        // The relay took the film back at 25 min: the element counts from 1500.
        let start = 1500;
        session = new WebVideoExternalSubtitles({
            getVideo: () => video as unknown as HTMLVideoElement,
            deselectEngineSubtitles,
            refresh,
            timelineOffset: () => start,
        });
        const film: ExternalSubtitleFile = {
            name: 'film.srt',
            format: 'srt',
            content: [
                '1',
                '00:25:10,000 --> 00:25:12,000',
                'Vingt-cinq',
                '',
                '2',
                '00:40:05,000 --> 00:40:07,000',
                'Quarante',
                '',
            ].join('\n'),
        };
        const times = () =>
            lastTrack().added.map((cue) => [cue.startTime, cue.endTime]);

        expect(session.addFromFile(film)).toBe(true);
        // Before: 1510 on the element, the film's 50:10.
        expect(times()).toEqual([
            [10, 12],
            [905, 907],
        ]);

        // A jump to 40 min: the element starts again at 0 = the film's 2400.
        start = 2400;
        session.syncTimeline();
        expect(times()).toEqual([
            [-890, -888],
            [5, 7],
        ]);

        // The panel's delay on top, then the film given back to the element.
        session.setDelay(1.5);
        expect(times()).toEqual([
            [-888.5, -886.5],
            [6.5, 8.5],
        ]);
        start = 0;
        session.syncTimeline();
        expect(times()).toEqual([
            [1511.5, 1513.5],
            [2406.5, 2408.5],
        ]);
    });

    it('leaves the lines alone when the start did not move, and a later file takes the current start', () => {
        let start = 600;
        session = new WebVideoExternalSubtitles({
            getVideo: () => video as unknown as HTMLVideoElement,
            deselectEngineSubtitles,
            refresh,
            timelineOffset: () => start,
        });
        session.addFromFile(SRT_FILE);
        const first = lastTrack();
        const writes: number[] = [];
        for (const cue of first.added) {
            let value = cue.startTime;
            Object.defineProperty(cue, 'startTime', {
                get: () => value,
                set: (next: number) => {
                    writes.push(next);
                    value = next;
                },
            });
        }
        session.syncTimeline();
        expect(writes).toEqual([]);

        // A relay that moved while no event reached the files: the next file
        // re-reads it, and both stay on one start.
        start = 700;
        session.addFromFile({ ...SRT_FILE, name: 'other.srt' });
        expect(lastTrack().added.map((cue) => cue.startTime)).toEqual([
            -699, -690,
        ]);
        expect(first.added.map((cue) => cue.startTime)).toEqual([-699, -690]);

        // An unreadable start counts as the element's own clock.
        start = Number.NaN;
        session.syncTimeline();
        expect(first.added.map((cue) => cue.startTime)).toEqual([1, 10]);
    });

    it('fails closed when the runtime lacks addTextTrack or VTTCue', () => {
        delete (globalThis as { VTTCue?: unknown }).VTTCue;
        expect(session.addFromFile(SRT_FILE)).toBe(false);
        expect(session.hasTracks()).toBe(false);
    });
});
