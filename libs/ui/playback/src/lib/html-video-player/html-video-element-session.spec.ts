import { HtmlVideoElementSession } from './html-video-element-session';

describe('HtmlVideoElementSession', () => {
    it('owns native video events and detaches them idempotently', () => {
        const video = document.createElement('video');
        const playbackIssues: unknown[] = [];
        const timeUpdates: Array<{
            currentTime: number;
            duration: number;
            playing?: boolean;
        }> = [];
        const playbackEnded = jest.fn();
        const removeEventListener = jest.spyOn(video, 'removeEventListener');
        const session = new HtmlVideoElementSession({
            video,
            getChannelUrl: () => 'https://example.test/video.ts',
            getStartTime: () => 12,
            emitPlaybackIssue: (issue) => playbackIssues.push(issue),
            emitTimeUpdate: (value) => timeUpdates.push(value),
            emitPlaybackEnded: playbackEnded,
        });
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: 90,
        });
        Object.defineProperty(video, 'error', {
            configurable: true,
            value: {
                code: 4,
                message: 'No compatible source was found',
            },
        });

        session.attach();
        session.attach();
        video.dispatchEvent(new Event('loadedmetadata'));
        expect(video.currentTime).toBe(12);
        video.currentTime = 18;
        video.dispatchEvent(new Event('timeupdate'));
        video.dispatchEvent(new Event('error'));
        video.dispatchEvent(new Event('loadeddata'));
        video.dispatchEvent(new Event('playing'));
        video.dispatchEvent(new Event('ended'));

        expect(video.currentTime).toBe(18);
        // A paused element's position moves too (a seek): not playing.
        expect(timeUpdates).toEqual([
            { currentTime: 18, duration: 90, playing: false },
        ]);
        Object.defineProperty(video, 'paused', {
            configurable: true,
            value: false,
        });
        video.dispatchEvent(new Event('timeupdate'));
        expect(timeUpdates.at(-1)).toEqual({
            currentTime: 18,
            duration: 90,
            playing: true,
        });
        expect(playbackIssues[0]).toEqual(
            expect.objectContaining({
                code: 'unsupported-container',
                source: 'native',
                sourceUrl: 'https://example.test/video.ts',
            })
        );
        expect(playbackIssues.slice(1)).toEqual([null, null]);
        expect(playbackEnded).toHaveBeenCalledTimes(1);

        session.destroy();
        session.destroy();
        video.dispatchEvent(new Event('ended'));

        expect(playbackEnded).toHaveBeenCalledTimes(1);
        expect(removeEventListener).toHaveBeenCalledTimes(7);
    });

    // C316 b made HTML5 the default player: a file the browser cannot read
    // fails on its <source>, never on the element (its `error` stays null),
    // and showed a black frame at 0:00 without the notice nor MPV and VLC.
    it('reports the failure of the file’s <source>, not of the relay’s, a track or a replaced one', () => {
        const video = document.createElement('video');
        const issues: unknown[] = [];
        let timeline: {
            offsetSeconds: number;
            durationSeconds: number;
        } | null = null;
        const session = createSession(video, {
            getChannelUrl: () => 'https://example.test/film.mkv',
            emitPlaybackIssue: (issue) => issues.push(issue),
            timeline: () => timeline,
        });
        session.attach();
        const failSource = () => {
            const source = document.createElement('source');
            video.replaceChildren(source);
            source.dispatchEvent(new Event('error'));
            return source;
        };

        // While the audio relay plays, its <source> is its own: it gives
        // the film back by itself.
        timeline = { offsetSeconds: 0, durationSeconds: 5400 };
        failSource();
        expect(issues).toEqual([]);

        timeline = null;
        const track = document.createElement('track');
        video.appendChild(track);
        track.dispatchEvent(new Event('error'));
        expect(issues).toEqual([]);

        const replaced = failSource();
        expect(issues).toEqual([
            expect.objectContaining({
                code: 'unsupported-container',
                source: 'native',
                sourceUrl: 'https://example.test/film.mkv',
            }),
        ]);

        video.replaceChildren(document.createElement('source'));
        replaced.dispatchEvent(new Event('error'));
        expect(issues).toHaveLength(1);

        session.destroy();
        failSource();
        expect(issues).toHaveLength(1);
    });

    it('persists volume changes from the native video element', () => {
        const video = document.createElement('video');
        video.volume = 0.35;
        const session = createSession(video);
        localStorage.removeItem('volume');

        session.attach();
        video.dispatchEvent(new Event('volumechange'));

        expect(localStorage.getItem('volume')).toBe('0.35');
        session.destroy();
    });

    // Caption state belongs to WebVideoSourceTracks, which follows the active
    // source engine. The old play()-time one-shot ran before hls.js had added
    // its text tracks, which is what made the preference look like a no-op.
    it('leaves text tracks alone when playback starts', async () => {
        const video = document.createElement('video');
        const tracks = [
            { mode: 'showing' as TextTrackMode },
            { mode: 'showing' as TextTrackMode },
        ];
        Object.defineProperty(video, 'textTracks', {
            configurable: true,
            value: tracks,
        });
        jest.spyOn(video, 'play').mockResolvedValue(undefined);
        const session = createSession(video);

        session.play();
        await Promise.resolve();

        expect(tracks.map((track) => track.mode)).toEqual([
            'showing',
            'showing',
        ]);
    });

    // The audio relay starts its stream at the film's second N: the element
    // counts from N, the progress must not (Hugo, 21:34: « NE jamais sup la
    // progression » — a wrong clock would overwrite it with a wrong one).
    it('reports the film clock, not the element clock, while the audio relay plays', () => {
        const video = document.createElement('video');
        const timeUpdates: unknown[] = [];
        let timeline: {
            offsetSeconds: number;
            durationSeconds: number;
        } | null = { offsetSeconds: 600, durationSeconds: 5400 };
        const session = createSession(video, {
            getStartTime: () => 600,
            emitTimeUpdate: (value) => timeUpdates.push(value),
            timeline: () => timeline,
        });
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: Number.POSITIVE_INFINITY,
        });
        session.attach();

        video.dispatchEvent(new Event('loadedmetadata'));
        expect(video.currentTime).toBe(0);
        video.currentTime = 12;
        video.dispatchEvent(new Event('timeupdate'));
        expect(timeUpdates.at(-1)).toEqual({
            currentTime: 612,
            duration: 5400,
            playing: false,
        });

        timeline = null;
        video.dispatchEvent(new Event('timeupdate'));
        expect(timeUpdates.at(-1)).toEqual(
            expect.objectContaining({ currentTime: 12 })
        );
        session.destroy();
    });

    it('swallows autoplay rejections', async () => {
        const video = document.createElement('video');
        jest.spyOn(video, 'play').mockRejectedValue(
            new Error('autoplay blocked')
        );
        const session = createSession(video);

        expect(() => session.play()).not.toThrow();
        await Promise.resolve();
    });
});

function createSession(
    video: HTMLVideoElement,
    overrides: Partial<
        ConstructorParameters<typeof HtmlVideoElementSession>[0]
    > = {}
): HtmlVideoElementSession {
    return new HtmlVideoElementSession({
        video,
        getChannelUrl: () => undefined,
        getStartTime: () => 0,
        emitPlaybackIssue: jest.fn(),
        emitTimeUpdate: jest.fn(),
        emitPlaybackEnded: jest.fn(),
        ...overrides,
    });
}
