import type { AudioRelaySubtitlesUpdate } from '@iptvnator/shared/interfaces';
import { EXTERNAL_SUBTITLE_TRACK_ID_BASE } from './web-video-external-subtitles';
import { WebVideoFilmSubtitles } from './web-video-film-subtitles';
import { WebVideoSourceTracks } from './web-video-source-tracks';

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
        public language = ''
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

const SRT_FILE = {
    name: 'movie.srt',
    format: 'srt' as const,
    content: ['1', '00:00:01,000 --> 00:00:03,000', 'Hello', ''].join('\n'),
};

function createFakeVideo() {
    return {
        textTracks: {
            length: 0,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        },
        addTextTrack: jest.fn(
            (_kind: string, label: string) => new FakeTextTrack(label)
        ),
    } as unknown as HTMLVideoElement;
}

describe('WebVideoSourceTracks external subtitle integration', () => {
    let tracks: WebVideoSourceTracks;

    beforeEach(() => {
        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
        tracks = new WebVideoSourceTracks({
            video: createFakeVideo(),
            showCaptions: () => false,
        });
        tracks.setSource({ kind: 'native' });
    });

    afterEach(() => {
        tracks.destroy();
        delete (globalThis as { VTTCue?: unknown }).VTTCue;
    });

    it('advances the source generation on every source change', () => {
        const initial = tracks.getSourceGeneration();
        tracks.setSource({ kind: 'mpegts' });
        expect(tracks.getSourceGeneration()).toBe(initial + 1);
        tracks.clearSource();
        expect(tracks.getSourceGeneration()).toBe(initial + 2);
    });

    it('offers delay adjustment only while an external track is selected', () => {
        expect(tracks.canAdjustSubtitleDelay()).toBe(false);

        expect(tracks.addExternalSubtitleFile(SRT_FILE)).toBe(true);
        expect(tracks.canAdjustSubtitleDelay()).toBe(true);

        // Turning subtitles off deselects the external track; the delay UI
        // must retire with it — otherwise it is enabled yet visually inert.
        tracks.setSubtitleTrack(-1);
        expect(tracks.canAdjustSubtitleDelay()).toBe(false);

        tracks.setSubtitleTrack(EXTERNAL_SUBTITLE_TRACK_ID_BASE);
        expect(tracks.canAdjustSubtitleDelay()).toBe(true);
    });

    it('drops loaded external files with the source they corrected', () => {
        tracks.addExternalSubtitleFile(SRT_FILE);
        expect(tracks.getSubtitleTracks()).toHaveLength(1);

        tracks.setSource({ kind: 'native' });
        expect(tracks.getSubtitleTracks()).toHaveLength(0);
        expect(tracks.canAdjustSubtitleDelay()).toBe(false);
    });

    it("moves a loaded file with the relay's start at each loadstart of the element, and lets go of the element when destroyed (3R-SOUS-TITRES-FICHIER-FILM-RELAYE-DECALES-F5)", () => {
        const made: FakeTextTrack[] = [];
        const video = Object.assign(new EventTarget(), {
            textTracks: {
                length: 0,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            addTextTrack: jest.fn((_kind: string, label: string) => {
                const track = new FakeTextTrack(label);
                made.push(track);
                return track;
            }),
        });
        const listening = jest.spyOn(video, 'addEventListener');
        const leaving = jest.spyOn(video, 'removeEventListener');
        let start = 0;
        const relayed = new WebVideoSourceTracks({
            video: video as unknown as HTMLVideoElement,
            showCaptions: () => false,
            timelineOffset: () => start,
        });
        relayed.setSource({ kind: 'native' });
        expect(relayed.addExternalSubtitleFile(SRT_FILE)).toBe(true);
        const times = () =>
            made[0].added.map((cue) => [cue.startTime, cue.endTime]);
        expect(times()).toEqual([[1, 3]]);

        // The relay took the film at 0.5 s: its lines wait for the element
        // to restart, then sit at their second of the film less 0.5.
        start = 0.5;
        expect(times()).toEqual([[1, 3]]);
        video.dispatchEvent(new Event('loadstart'));
        expect(times()).toEqual([[0.5, 2.5]]);

        // Its metadata said a keyframe before that second: the lines follow.
        start = 0.25;
        video.dispatchEvent(new Event('loadeddata'));
        expect(times()).toEqual([[0.75, 2.75]]);

        relayed.destroy();
        for (const event of ['loadstart', 'loadeddata']) {
            const listener = listening.mock.calls.find(
                ([type]) => type === event
            )?.[1];
            expect(listener).toBeDefined();
            expect(leaving).toHaveBeenCalledWith(event, listener);
        }
    });

    it('listens to no loadstart when no relay can move the clock', () => {
        const video = Object.assign(createFakeVideo(), {
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        });
        const plain = new WebVideoSourceTracks({
            video,
            showCaptions: () => false,
        });
        expect(video.addEventListener).not.toHaveBeenCalledWith(
            'loadstart',
            expect.anything()
        );
        plain.destroy();
    });

    it("takes a shown file's drawn line away when the element is emptied, leaves a hidden one, and lets go of the element when destroyed (3R-SOUS-TITRES-COLLES-REPRISE-HLS-F5)", () => {
        const made: FakeTextTrack[] = [];
        const given = new Map<FakeTextTrack, TextTrackMode[]>();
        const video = Object.assign(new EventTarget(), {
            textTracks: {
                length: 0,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
            addTextTrack: jest.fn((_kind: string, label: string) => {
                const track = new FakeTextTrack(label);
                // Every mode the track is given, in order.
                const modes: TextTrackMode[] = [];
                let mode = track.mode;
                Object.defineProperty(track, 'mode', {
                    get: () => mode,
                    set: (next: TextTrackMode) => {
                        mode = next;
                        modes.push(next);
                    },
                });
                given.set(track, modes);
                made.push(track);
                return track;
            }),
        });
        const listening = jest.spyOn(video, 'addEventListener');
        const leaving = jest.spyOn(video, 'removeEventListener');
        const live = new WebVideoSourceTracks({
            video: video as unknown as HTMLVideoElement,
            showCaptions: () => false,
        });
        live.setSource({ kind: 'mpegts' });
        expect(live.addExternalSubtitleFile(SRT_FILE)).toBe(true);
        expect(
            live.addExternalSubtitleFile({ ...SRT_FILE, name: 'other.srt' })
        ).toBe(true);
        const [hidden, shown] = made;
        expect([hidden.mode, shown.mode]).toEqual(['hidden', 'showing']);
        given.get(hidden)?.splice(0);
        given.get(shown)?.splice(0);

        // mpegts.js brings the cut channel back on a new engine: the element
        // is emptied, the line it showed must not stay drawn.
        video.dispatchEvent(new Event('emptied'));
        expect(given.get(shown)).toEqual(['hidden', 'showing']);
        expect(given.get(hidden)).toEqual([]);
        expect([hidden.mode, shown.mode]).toEqual(['hidden', 'showing']);

        live.destroy();
        const listener = listening.mock.calls.find(
            ([type]) => type === 'emptied'
        )?.[1];
        expect(listener).toBeDefined();
        expect(leaving).toHaveBeenCalledWith('emptied', listener);
    });

    it('lists a relayed film track while its film plays, and no longer once the relay let it go', async () => {
        const onElement: FakeTextTrack[] = [];
        const video = {
            textTracks: Object.assign(onElement, {
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            }),
            addTextTrack: jest.fn(
                (_kind: string, label: string, language: string) => {
                    const track = new FakeTextTrack(label, language);
                    onElement.push(track);
                    return track;
                }
            ),
            ownerDocument: document,
        } as unknown as HTMLVideoElement;
        const relayed = new WebVideoSourceTracks({
            video,
            showCaptions: () => true,
        });
        relayed.setSource({ kind: 'native' });
        const film = new WebVideoFilmSubtitles({ video });

        film.start(
            'tok',
            0,
            jest
                .fn<
                    Promise<AudioRelaySubtitlesUpdate | null>,
                    [string, number]
                >()
                .mockResolvedValue({
                    tracks: [{ index: 0, language: 'eng', title: '' }],
                    cues: [],
                    next: 0,
                })
        );
        for (let i = 0; i < 10; i += 1) await Promise.resolve();

        expect(relayed.getSubtitleTracks()).toEqual([
            expect.objectContaining({ label: 'English', language: 'en' }),
        ]);

        film.stop();
        expect(onElement).toHaveLength(1);
        expect(relayed.getSubtitleTracks()).toEqual([]);
        relayed.destroy();
    });
});
