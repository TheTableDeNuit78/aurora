import { PictureInPictureTestEnvironment } from '../player-controls/picture-in-picture.spec-helpers';
import {
    dropHeldPictureInPicture,
    holdPictureInPicture,
} from '../player-controls/web-video-picture-in-picture-lifecycle';
import { HtmlVideoElementSession } from './html-video-element-session';
import {
    forgetReadSources,
    READ_SOURCES_KEPT,
} from './html-video-read-sources';

describe('HtmlVideoElementSession', () => {
    afterEach(() => forgetReadSources());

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
        // 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5: its metadata came first, so the
        // browser reads its container — the 4 is the source no longer
        // fetched (it said « unsupported-container » before).
        expect(playbackIssues[0]).toEqual(
            expect.objectContaining({
                code: 'network-error',
                source: 'native',
                sourceUrl: 'https://example.test/video.ts',
                sourceReadBefore: true,
            })
        );
        expect(playbackIssues.slice(1)).toEqual([null, null]);
        expect(playbackEnded).toHaveBeenCalledTimes(1);

        session.destroy();
        session.destroy();
        video.dispatchEvent(new Event('ended'));

        expect(playbackEnded).toHaveBeenCalledTimes(1);
        // 3R-DIAG-SANS-CAUSE-F5 added `seeking` and `seeked`;
        // 3R-SAUT-BLOQUE-SANS-MESSAGE-F4 `waiting`, `progress`, `pause` and
        // `emptied` (html-video-element-session.stall.spec.ts);
        // 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1 `play` and `filmwanted`;
        // BASCULE-AUTO-4 `loadstart`.
        expect(removeEventListener).toHaveBeenCalledTimes(16);
    });

    // 3R-FILM-PETITE-FENETRE-REPART-PAS-SEUL-F1: Chromium lets a video in
    // the small window from its metadata on.
    it('goes into the small window held for it, at its first metadata', () => {
        const windows = new PictureInPictureTestEnvironment();
        const before = document.createElement('video');
        const video = document.createElement('video');
        const request = windows.installVideo(video);
        const host = document.createElement('div');
        host.append(before);
        windows.setActive(before);
        holdPictureInPicture(host);
        const session = new HtmlVideoElementSession({
            video,
            getChannelUrl: () => 'https://example.test/film.mkv',
            getStartTime: () => 0,
            emitPlaybackIssue: jest.fn(),
            emitTimeUpdate: jest.fn(),
            emitPlaybackEnded: jest.fn(),
        });
        session.attach();
        expect(request).not.toHaveBeenCalled();
        video.dispatchEvent(new Event('loadedmetadata'));
        expect(request).toHaveBeenCalledTimes(1);
        session.destroy();
        dropHeldPictureInPicture();
        windows.restore();
    });

    // 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07): his copied
    // diagnostic said neither the jump, nor where — the film's resume at
    // 26:41, then +10 s beyond what was downloaded.
    it('tells what the player was doing and where, at each failure', () => {
        const video = document.createElement('video');
        let readyState = 0;
        let buffered: Array<[number, number]> = [];
        Object.defineProperty(video, 'readyState', {
            configurable: true,
            get: () => readyState,
        });
        Object.defineProperty(video, 'buffered', {
            configurable: true,
            get: () => ({
                length: buffered.length,
                start: (i: number) => buffered[i][0],
                end: (i: number) => buffered[i][1],
            }),
        });
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: 2623.4,
        });
        let timeline: {
            offsetSeconds: number;
            durationSeconds: number;
        } | null = null;
        const session = createSession(video, {
            getStartTime: () => 1601,
            timeline: () => timeline,
        });
        session.attach();

        // « Reprendre »: nothing read yet, the element at 0 — the film was
        // asked to start at its resume point.
        expect(session.moment()).toEqual({
            phase: 'load',
            positionSeconds: 1601,
            durationSeconds: 2623.4,
            positionBuffered: false,
        });
        // Its metadata read, the resume seek is still the loading.
        readyState = 1;
        video.dispatchEvent(new Event('loadedmetadata'));
        video.dispatchEvent(new Event('seeking'));
        expect(session.moment()).toEqual(
            expect.objectContaining({ phase: 'load', positionSeconds: 1601 })
        );
        video.dispatchEvent(new Event('seeked'));

        // It plays: a failure now is the playing's.
        let paused = false;
        Object.defineProperty(video, 'paused', {
            configurable: true,
            get: () => paused,
        });
        readyState = 4;
        buffered = [[1601, 1613]];
        video.dispatchEvent(new Event('playing'));
        video.currentTime = 1605;
        expect(session.moment()).toEqual({
            phase: 'play',
            positionSeconds: 1605,
            durationSeconds: 2623.4,
            positionBuffered: true,
        });
        // 3R-FILM-COUPE-REPART-SEUL-F1: he had paused it — a cut then never
        // starts it again.
        paused = true;
        expect(session.moment()).toEqual(
            expect.objectContaining({ phase: 'play', paused: true })
        );
        paused = false;

        // +10 s beyond the download: a jump, new bytes to ask for.
        video.currentTime = 1615;
        video.dispatchEvent(new Event('seeking'));
        expect(session.moment()).toEqual({
            phase: 'seek',
            positionSeconds: 1615,
            durationSeconds: 2623.4,
            positionBuffered: false,
        });
        video.dispatchEvent(new Event('seeked'));
        expect(session.moment().phase).toBe('play');

        // The audio relay's jump: a seek until its stream plays.
        timeline = { offsetSeconds: 1700, durationSeconds: 2623 };
        session.announceJump();
        video.currentTime = 2;
        expect(session.moment()).toEqual(
            expect.objectContaining({
                phase: 'seek',
                positionSeconds: 1702,
                durationSeconds: 2623,
            })
        );
        video.dispatchEvent(new Event('playing'));
        expect(session.moment().phase).toBe('play');

        // Another film: nothing of it played. The relay starts at the resume
        // point itself — its clock, not the start time, says where.
        session.newPlayback();
        readyState = 0;
        timeline = { offsetSeconds: 1500, durationSeconds: 2623 };
        video.currentTime = 0;
        expect(session.moment()).toEqual(
            expect.objectContaining({ phase: 'load', positionSeconds: 1500 })
        );
        video.dispatchEvent(new Event('seeking'));
        expect(session.moment().phase).toBe('load');

        // Detached, the element's events tell it nothing more.
        session.destroy();
        video.dispatchEvent(new Event('playing'));
        expect(session.moment().phase).toBe('load');
    });

    // 3R-STRYKER-C-D-OUBLIE-F4 (the 4th window, 10 Dec 2026): the edges of
    // « downloaded », a film not yet played that left its resume point, and
    // a player without the audio relay (no `timeline`).
    it('says a second on a downloaded range’s edge is downloaded, and where a film not yet played stands', () => {
        const video = document.createElement('video');
        let readyState = 1;
        let buffered: Array<[number, number]> | undefined = [[10, 20]];
        Object.defineProperty(video, 'readyState', {
            configurable: true,
            get: () => readyState,
        });
        Object.defineProperty(video, 'buffered', {
            configurable: true,
            get: () =>
                buffered && {
                    length: buffered.length,
                    start: (i: number) => (buffered ?? [])[i][0],
                    end: (i: number) => (buffered ?? [])[i][1],
                },
        });
        Object.defineProperty(video, 'duration', {
            configurable: true,
            value: 60,
        });
        const session = createSession(video, { getStartTime: () => 40 });
        session.attach();

        for (const [time, inside] of [
            [10, true],
            [20, true],
            [9, false],
            [21, false],
        ] as const) {
            video.currentTime = time;
            expect(session.moment().positionBuffered).toBe(inside);
        }
        // Its metadata read, not played, the element elsewhere than its
        // resume point: where it stands.
        video.currentTime = 12;
        expect(session.moment()).toEqual(
            expect.objectContaining({ phase: 'load', positionSeconds: 12 })
        );
        // Nothing read yet: the resume point, with no relay to ask.
        readyState = 0;
        expect(session.moment().positionSeconds).toBe(40);
        // An element without ranges: nothing downloaded.
        buffered = undefined;
        expect(session.moment().positionBuffered).toBe(false);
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

    // 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5 (Hugo, 10 Dec 2026 at 02:01: Prison
    // Break S01E11, 26 minutes in, +10 s → « conteneur pas pris en charge »;
    // 02:24, the PC's « Reprendre » → the same). Chromium gives the same 4
    // for a refused connection and an unreadable container.
    it('takes a 4 on a film it read itself for the network, the relay’s or a MediaSource’s metadata proving nothing', () => {
        const film = 'https://example.test/series/u/p/921625.mkv';
        const other = 'https://example.test/series/u/p/921626.mkv';
        const issues: Array<{ code: string } | null> = [];
        let url = film;
        let timeline: {
            offsetSeconds: number;
            durationSeconds: number;
        } | null = null;
        let currentSrc = '';
        const open = () => {
            const video = document.createElement('video');
            Object.defineProperty(video, 'error', {
                configurable: true,
                value: {
                    code: 4,
                    message: 'MEDIA_ELEMENT_ERROR: Format error',
                },
            });
            Object.defineProperty(video, 'currentSrc', {
                configurable: true,
                get: () => currentSrc,
            });
            const session = createSession(video, {
                getChannelUrl: () => url,
                emitPlaybackIssue: (issue) => issues.push(issue),
                timeline: () => timeline,
            });
            session.attach();
            return { video, session };
        };
        const codeAfter = (steps: (video: HTMLVideoElement) => void) => {
            const { video, session } = open();
            steps(video);
            video.dispatchEvent(new Event('error'));
            session.destroy();
            return issues.at(-1)?.code;
        };

        // Never read: the extension's guess, as before.
        expect(codeAfter(() => undefined)).toBe('unsupported-container');
        // Read through the audio relay (ffmpeg's stream) or a MediaSource
        // (hls.js, mpegts.js): the file's container is still unproven.
        timeline = { offsetSeconds: 0, durationSeconds: 2623 };
        expect(
            codeAfter((video) =>
                video.dispatchEvent(new Event('loadedmetadata'))
            )
        ).toBe('unsupported-container');
        timeline = null;
        currentSrc = 'blob:https://example.test/6f1c';
        expect(
            codeAfter((video) =>
                video.dispatchEvent(new Event('loadedmetadata'))
            )
        ).toBe('unsupported-container');
        currentSrc = film;
        // Read by the element itself: the next 4 on it — the same page's
        // jump, or a later page's « Réessayer » or « Reprendre » — is the
        // network; another film keeps its own verdict.
        expect(
            codeAfter((video) =>
                video.dispatchEvent(new Event('loadedmetadata'))
            )
        ).toBe('network-error');
        expect(codeAfter(() => undefined)).toBe('network-error');
        url = other;
        expect(codeAfter(() => undefined)).toBe('unsupported-container');

        // The session keeps its last films, the oldest forgotten.
        for (let i = 0; i < READ_SOURCES_KEPT; i += 1) {
            url = `https://example.test/series/u/p/${i}.mkv`;
            codeAfter((video) =>
                video.dispatchEvent(new Event('loadedmetadata'))
            );
        }
        url = film;
        expect(codeAfter(() => undefined)).toBe('unsupported-container');
        url = 'https://example.test/series/u/p/0.mkv';
        expect(codeAfter(() => undefined)).toBe('network-error');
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
            audioCodec?: string;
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

        // 5-FILM-SON-RETENU: and the sound the relay read, for its row.
        timeline = {
            offsetSeconds: 600,
            durationSeconds: 5400,
            audioCodec: 'ac3',
        };
        video.dispatchEvent(new Event('timeupdate'));
        expect(timeUpdates.at(-1)).toEqual(
            expect.objectContaining({ currentTime: 612, audioCodec: 'ac3' })
        );

        timeline = null;
        video.dispatchEvent(new Event('timeupdate'));
        expect(timeUpdates.at(-1)).toEqual(
            expect.objectContaining({ currentTime: 12 })
        );
        expect(timeUpdates.at(-1)).not.toHaveProperty('audioCodec');
        session.destroy();
    });

    // 3R-SAUT-RELAIS-FERME-AUSSITOT: each → of a burst reloads the relayed
    // film's element, which drops its pending `timeupdate`; closed before the
    // new place played, the film kept where it was before the keys.
    it('announces a relay jump at once, as a seek, when the film length is known', () => {
        const video = document.createElement('video');
        const timeUpdates: unknown[] = [];
        let timeline: {
            offsetSeconds: number;
            durationSeconds: number;
        } | null = { offsetSeconds: 15.5, durationSeconds: 30 };
        const session = createSession(video, {
            emitTimeUpdate: (value) => timeUpdates.push(value),
            timeline: () => timeline,
        });
        const setDuration = (value: number) =>
            Object.defineProperty(video, 'duration', {
                configurable: true,
                value,
            });
        setDuration(Number.NaN);
        // The first jump's restart plays: still a seek, not playing.
        Object.defineProperty(video, 'paused', {
            configurable: true,
            value: false,
        });

        // Before the player attached it: nothing.
        session.announceJump();
        expect(timeUpdates).toEqual([]);

        session.attach();
        session.announceJump();
        expect(timeUpdates).toEqual([
            { currentTime: 15.5, duration: 30, playing: false },
        ]);

        // No length known — none from the relay, none or no real one from
        // the element: nothing, rather than a position saved without one.
        timeline = { offsetSeconds: 20.5, durationSeconds: 0 };
        for (const duration of [Number.NaN, 0, Number.POSITIVE_INFINITY]) {
            setDuration(duration);
            session.announceJump();
        }
        expect(timeUpdates).toHaveLength(1);
        // The element's own length stands in for the relay's.
        setDuration(42);
        session.announceJump();
        expect(timeUpdates.at(-1)).toEqual({
            currentTime: 20.5,
            duration: 42,
            playing: false,
        });

        session.destroy();
        timeline = { offsetSeconds: 25.5, durationSeconds: 30 };
        session.announceJump();
        expect(timeUpdates).toHaveLength(2);
    });

    // 3R-RECOMMENCER-PAS-A-ZERO-F1: « Recommencer » pressed while the
    // provider refuses the connection brings no `timeupdate`; the resume
    // point stayed the last place known, where « Réessayer » went back.
    it('tells a jump of the film as it is asked, never the resume’s own seek', () => {
        const video = document.createElement('video');
        const timeUpdates: unknown[] = [];
        const session = createSession(video, {
            getStartTime: () => 5025,
            emitTimeUpdate: (value) => timeUpdates.push(value),
        });
        const setDuration = (value: number) =>
            Object.defineProperty(video, 'duration', {
                configurable: true,
                value,
            });
        setDuration(5400);
        session.attach();

        // The resume point's seek, before the film plays.
        video.dispatchEvent(new Event('loadedmetadata'));
        video.dispatchEvent(new Event('seeking'));
        expect(timeUpdates).toEqual([]);

        video.dispatchEvent(new Event('playing'));
        video.currentTime = 0;
        video.dispatchEvent(new Event('seeking'));
        expect(timeUpdates).toEqual([
            { currentTime: 0, duration: 5400, playing: false },
        ]);

        // A live channel has no length: no place to tell.
        setDuration(Number.POSITIVE_INFINITY);
        video.dispatchEvent(new Event('seeking'));
        expect(timeUpdates).toHaveLength(1);
        session.destroy();
    });

    // 3R-FILM-COUPE-EN-PAUSE-SANS-PANNEAU-F1: its picture still ready, a cut
    // film says « playing » at his « Lecture »; taken for a film that moves
    // again, it stayed dead without a word.
    it('takes no « playing » of a cut film for a film that plays', () => {
        const video = document.createElement('video');
        const emitPlaybackIssue = jest.fn();
        const emitPlaybackStarted = jest.fn();
        const session = createSession(video, {
            emitPlaybackIssue,
            emitPlaybackStarted,
        });
        const setError = (value: { code: number } | null) =>
            Object.defineProperty(video, 'error', {
                configurable: true,
                value,
            });
        session.attach();
        setError({ code: 2 });
        video.dispatchEvent(new Event('playing'));
        expect(emitPlaybackIssue).not.toHaveBeenCalled();
        expect(emitPlaybackStarted).not.toHaveBeenCalled();

        setError(null);
        video.dispatchEvent(new Event('playing'));
        expect(emitPlaybackIssue).toHaveBeenCalledWith(null);
        expect(emitPlaybackStarted).toHaveBeenCalledTimes(1);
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
