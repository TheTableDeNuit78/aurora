import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import {
    HtmlVideoElementSession,
    STALL_NOTICE_SECONDS,
} from './html-video-element-session';
import { forgetReadSources } from './html-video-read-sources';

/**
 * 3R-SAUT-BLOQUE-SANS-MESSAGE-F4 (seen measuring Hugo's jump of 10 Dec 2026
 * at 02:01, Prison Break S01E11 at 26:41: « j'ai voulu passer 10 secondes en
 * avant »): a jump while the provider refuses each connection left the film
 * stuck on the wheel, without an error, ever (90 s measured in Aurora's
 * Electron: `notes/fenetre-4-travail/nuit-10dec/lecteur-mkv/mesure-chromium`,
 * `resultat-4.json`). After 10 s without a byte, the player says it.
 */
const URL = 'http://provider.test/series/u/p/921625.mkv';
const SAY_MS = STALL_NOTICE_SECONDS * 1000;

interface Player {
    readonly video: HTMLVideoElement;
    readonly session: HtmlVideoElementSession;
    readonly issues: Array<PlaybackDiagnostic | null>;
    readyState: number;
    paused: boolean;
    ended: boolean;
    error: { code: number } | null;
    currentSrc: string;
    timeline: { offsetSeconds: number; durationSeconds: number } | null;
    fire(event: string): void;
    said(): PlaybackDiagnostic[];
}

function player(url = URL): Player {
    const video = document.createElement('video');
    const issues: Array<PlaybackDiagnostic | null> = [];
    const state: Player = {
        video,
        issues,
        readyState: 0,
        paused: false,
        ended: false,
        error: null,
        currentSrc: url,
        timeline: null,
        session: new HtmlVideoElementSession({
            video,
            getChannelUrl: () => url,
            getStartTime: () => 1601,
            emitPlaybackIssue: (issue) => issues.push(issue),
            emitTimeUpdate: jest.fn(),
            emitPlaybackEnded: jest.fn(),
            timeline: () => state.timeline,
        }),
        fire: (event) => video.dispatchEvent(new Event(event)),
        said: () =>
            issues.filter(
                (issue): issue is PlaybackDiagnostic => issue !== null
            ),
    };
    for (const name of [
        'readyState',
        'paused',
        'ended',
        'error',
        'currentSrc',
    ] as const) {
        Object.defineProperty(video, name, {
            configurable: true,
            get: () => state[name],
        });
    }
    Object.defineProperty(video, 'duration', {
        configurable: true,
        value: 2623.4,
    });
    state.session.attach();
    return state;
}

/** The film played from its resume point, then a jump beyond its download. */
function playThenJump(p: Player): void {
    p.readyState = 4;
    p.fire('playing');
    p.issues.length = 0;
    p.video.currentTime = 1615;
    p.readyState = 1;
    p.fire('seeking');
    p.fire('waiting');
}

describe('a film stuck without a byte (3R-SAUT-BLOQUE-SANS-MESSAGE-F4)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.useRealTimers();
        forgetReadSources();
    });

    it('says the film stopped coming after 10 s stuck in a jump, with the jump and the wait', () => {
        const p = player();
        playThenJump(p);

        jest.advanceTimersByTime(SAY_MS - 1);
        expect(p.issues).toEqual([]);
        jest.advanceTimersByTime(1);

        expect(p.issues).toEqual([
            expect.objectContaining({
                code: 'network-error',
                source: 'native',
                sourceUrl: URL,
                player: 'html5',
                sourceReadBefore: true,
                stalledSeconds: STALL_NOTICE_SECONDS,
            }),
        ]);
        // Said once: the wheel keeps turning, the message stays.
        jest.advanceTimersByTime(5 * SAY_MS);
        expect(p.said()).toHaveLength(1);

        // The provider sends again: the film plays, the message goes.
        p.readyState = 4;
        p.fire('playing');
        expect(p.issues.at(-1)).toBeNull();
    });

    it('says it again for a later stop of the same film, once it played between', () => {
        const p = player();
        playThenJump(p);
        jest.advanceTimersByTime(SAY_MS);
        p.fire('seeking');
        jest.advanceTimersByTime(2 * SAY_MS);
        expect(p.said()).toHaveLength(1);

        // It came back, then ran out of what it held (no jump): `waiting`.
        p.readyState = 4;
        p.fire('playing');
        p.readyState = 2;
        p.fire('waiting');
        jest.advanceTimersByTime(SAY_MS);
        expect(p.said()).toHaveLength(2);
    });

    it('never says it while bytes still come — a slow provider is no stop', () => {
        const p = player();
        playThenJump(p);
        // 12 s per answer measured for a slow server (S12): bytes, then
        // nothing for up to 13 s, then bytes.
        for (let i = 0; i < 8; i += 1) {
            jest.advanceTimersByTime(SAY_MS - 1);
            p.fire('progress');
        }
        expect(p.issues).toEqual([]);
        // Then nothing more: counted from the last byte.
        jest.advanceTimersByTime(SAY_MS);
        expect(p.said()).toHaveLength(1);
    });

    it('a byte before any wait starts no count', () => {
        const p = player();
        p.readyState = 4;
        p.fire('playing');
        p.readyState = 2;
        p.fire('progress');
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(p.said()).toEqual([]);
    });

    it('leaves the loading to its own failures: nothing before the film played', () => {
        const p = player();
        p.readyState = 1;
        p.fire('loadedmetadata');
        p.fire('seeking');
        p.fire('waiting');
        // Not even a count running for nothing.
        expect(jest.getTimerCount()).toBe(0);
        jest.advanceTimersByTime(6 * SAY_MS);
        expect(p.said()).toEqual([]);
    });

    it('works for a player without the audio relay at all', () => {
        const video = document.createElement('video');
        const issues: Array<PlaybackDiagnostic | null> = [];
        let readyState = 4;
        Object.defineProperty(video, 'readyState', {
            configurable: true,
            get: () => readyState,
        });
        Object.defineProperty(video, 'paused', {
            configurable: true,
            value: false,
        });
        const session = new HtmlVideoElementSession({
            video,
            getChannelUrl: () => URL,
            getStartTime: () => 0,
            emitPlaybackIssue: (issue) => issues.push(issue),
            emitTimeUpdate: jest.fn(),
            emitPlaybackEnded: jest.fn(),
        });
        session.attach();
        video.dispatchEvent(new Event('playing'));
        readyState = 1;
        video.dispatchEvent(new Event('seeking'));
        jest.advanceTimersByTime(SAY_MS);
        expect(issues.filter(Boolean)).toEqual([
            expect.objectContaining({ stalledSeconds: STALL_NOTICE_SECONDS }),
        ]);
        session.destroy();
    });

    it('says nothing for a film paused, ended, or moving on again', () => {
        const paused = player();
        playThenJump(paused);
        jest.advanceTimersByTime(SAY_MS / 2);
        paused.paused = true;
        paused.fire('pause');
        // The count stops with the pause, it does not run on.
        expect(jest.getTimerCount()).toBe(0);
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(paused.said()).toEqual([]);
        // Played again, still stuck: `waiting` counts from there.
        paused.paused = false;
        paused.fire('play');
        paused.fire('waiting');
        jest.advanceTimersByTime(SAY_MS);
        expect(paused.said()).toHaveLength(1);

        const ended = player();
        playThenJump(ended);
        ended.ended = true;
        ended.fire('ended');
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(ended.said()).toEqual([]);

        // Enough to go on, its `playing` not heard yet: not stuck.
        const moving = player();
        playThenJump(moving);
        moving.readyState = 3;
        jest.advanceTimersByTime(SAY_MS);
        expect(moving.said()).toEqual([]);
        // Paused, then played on a stuck place without `waiting`: the
        // check at the end of the count still asks.
        const silentPause = player();
        playThenJump(silentPause);
        silentPause.paused = true;
        jest.advanceTimersByTime(SAY_MS);
        expect(silentPause.said()).toEqual([]);
    });

    it('lets a failure Chromium says speak alone', () => {
        const p = player();
        playThenJump(p);
        jest.advanceTimersByTime(SAY_MS / 2);
        // 31 s of cut connections: Chromium's own network error.
        p.error = { code: 2 };
        p.fire('error');
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(p.said()).toEqual([
            expect.objectContaining({
                code: 'network-error',
                nativeErrorCode: 2,
            }),
        ]);
        expect(p.said()[0]).not.toHaveProperty('stalledSeconds');
        // An error already there when the count ends: nothing more either.
        const late = player();
        playThenJump(late);
        late.error = { code: 2 };
        jest.advanceTimersByTime(SAY_MS);
        expect(late.said()).toEqual([]);
    });

    it('leaves the audio relay and the stream engines (blob:) to their own failures', () => {
        const relay = player();
        relay.timeline = { offsetSeconds: 1600, durationSeconds: 2623 };
        playThenJump(relay);
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(relay.said()).toEqual([]);
        // The relay given back during the count: checked at its end.
        const givenBack = player();
        playThenJump(givenBack);
        givenBack.timeline = { offsetSeconds: 1600, durationSeconds: 2623 };
        jest.advanceTimersByTime(SAY_MS);
        expect(givenBack.said()).toEqual([]);

        const engine = player();
        engine.currentSrc = 'blob:http://localhost/1234';
        playThenJump(engine);
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(engine.said()).toEqual([]);
    });

    it('never says it of a film on this PC, which only waits for its own download (idea 131)', () => {
        const p = player(
            'http://127.0.0.1:50000/film/AAAAAAAAAAAAAAAAAAAAAAAA/film.mkv'
        );
        playThenJump(p);
        jest.advanceTimersByTime(6 * SAY_MS);
        expect(p.said()).toEqual([]);
    });

    it('drops the count with a new film, a new source, or the player closed', () => {
        const next = player();
        playThenJump(next);
        next.session.newPlayback();
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(next.said()).toEqual([]);

        const reloaded = player();
        playThenJump(reloaded);
        reloaded.fire('emptied');
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(reloaded.said()).toEqual([]);

        const closed = player();
        playThenJump(closed);
        closed.session.destroy();
        jest.advanceTimersByTime(3 * SAY_MS);
        expect(closed.said()).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('a new film may be said stuck again once it played', () => {
        const p = player();
        playThenJump(p);
        jest.advanceTimersByTime(SAY_MS);
        expect(p.said()).toHaveLength(1);
        p.session.newPlayback();
        playThenJump(p);
        jest.advanceTimersByTime(SAY_MS);
        expect(p.said()).toHaveLength(1);
        expect(p.issues).toEqual([
            expect.objectContaining({ stalledSeconds: 10 }),
        ]);
    });
});
