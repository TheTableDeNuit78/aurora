import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import {
    HtmlVideoElementSession,
    STALL_NOTICE_SECONDS,
} from './html-video-element-session';
import {
    forgetNoPictureFilms,
    rememberNoPictureFilm,
} from './html-video-no-picture';
import {
    HEARD_FROM_ANDROID,
    NEEDED_BY_ANDROID,
    PLAYED_BY_ANDROID,
} from '../phone-player/phone-video.model';
import { forgetReadSources } from './html-video-read-sources';
import {
    SPEED_ANSWER_MS,
    SPEED_PICTURES,
    SPEED_READ_MS,
} from './internet-speed';
import { SlowPlaybackNoticeComponent } from './slow-playback-notice.component';
import {
    forgetMeasuredSpeed,
    LONG_WAIT_MS,
    MEASURE_KEPT_MS,
    SETTLED_MS,
    SHORT_WAITS_MS,
    SHOWN_MS,
} from './slow-playback-watch';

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

/** `another`: a film, and whether another copy may follow it. */
function player(url = URL, another?: () => boolean): Player {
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
            isFilm: () => !!another,
            anotherVersion: another,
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

    it('counts no ten seconds before the film played', () => {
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

/** BASCULE-AUTO-4: the wheel turned for ever, and no other copy was tried. */
describe('a film that opens and receives nothing', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.useRealTimers();
        forgetReadSources();
    });

    const wait = (seconds: number) => jest.advanceTimersByTime(seconds * 1_000);
    function opens(another = false, url = URL): Player {
        const p = player(url, () => another);
        p.fire('loadstart');
        return p;
    }

    it.each([
        [12, 'another copy may follow', true],
        [25, 'none may', false],
    ])('says it after %i s when %s, once', (seconds, _why, another) => {
        const p = opens(another);
        wait(seconds - 1);
        expect(p.issues).toEqual([]);
        wait(1);
        expect(p.issues).toEqual([
            expect.objectContaining({
                code: 'network-error',
                sourceUrl: URL,
                stalledSeconds: seconds,
            }),
        ]);
        // It never played: « ce fichier jouait bien » would be false.
        expect(p.said()[0]).not.toHaveProperty('sourceReadBefore');
        wait(60);
        expect(p.said()).toHaveLength(1);

        // It comes at last: the film plays, the message goes.
        p.readyState = 4;
        p.fire('playing');
        expect(p.issues.at(-1)).toBeNull();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('gives it all its time again at each byte, and counts no pause', () => {
        const p = opens(true);
        wait(11);
        p.fire('progress');
        // The tick that hears it, then twelve of silence.
        wait(12);
        expect(p.issues).toEqual([]);
        p.paused = true;
        wait(60);
        expect(p.issues).toEqual([]);
        p.paused = false;
        wait(11);
        expect(p.issues).toEqual([]);
        wait(1);
        expect(p.said()).toHaveLength(1);
    });

    it('says the film read before, never the one whose head just came', () => {
        const first = opens(true);
        first.fire('loadedmetadata');
        wait(12);
        expect(first.said()[0]).not.toHaveProperty('sourceReadBefore');
        const again = opens(true);
        wait(12);
        expect(again.said()[0]).toHaveProperty('sourceReadBefore', true);
    });

    it('watches the sound relay and mpegts.js too: they wait for ever as well', () => {
        const relay = opens(true);
        relay.timeline = { offsetSeconds: 1600, durationSeconds: 0 };
        const engine = opens(true);
        engine.currentSrc = 'blob:http://localhost/1234';
        wait(12);
        expect(relay.said()).toHaveLength(1);
        expect(engine.said()).toHaveLength(1);
    });

    it('never counts for Direct, or a film of this PC', () => {
        player().fire('loadstart');
        opens(
            true,
            'http://127.0.0.1:50000/film/AAAAAAAAAAAAAAAAAAAAAAAA/film.mkv'
        );
        expect(jest.getTimerCount()).toBe(0);
    });

    // Its player gives up by itself after 30 s (`PhonePlayer`).
    it.each<[string, boolean, boolean, number]>([
        ['another copy may follow', true, true, 1],
        ['none may', false, true, 0],
        ['its app, from before, never says what comes', true, false, 0],
    ])(
        'leaves a film Android plays after 12 s of silence, or to Android: %s',
        (_when, another, says, left) => {
            const p = player(URL, () => another);
            PLAYED_BY_ANDROID.add(p.video);
            if (says) HEARD_FROM_ANDROID.add(p.video);
            p.fire('loadstart');
            wait(11);
            p.fire('progress');
            wait(12);
            expect(p.issues).toEqual([]);
            wait(1);
            expect(p.said()).toHaveLength(left);
            wait(60);
            expect(p.said()).toHaveLength(left);
        }
    );

    it.each<[string, (p: Player) => void]>([
        ['its first picture', (p) => p.fire('playing')],
        ['its own failure', (p) => p.fire('error')],
        ['another source', (p) => p.fire('emptied')],
        ['another film', (p) => p.session.newPlayback()],
        ['its player closed', (p) => p.session.destroy()],
    ])('stops counting at %s', (_what, end) => {
        const p = opens(true);
        wait(5);
        end(p);
        expect(jest.getTimerCount()).toBe(0);
    });
});

/**
 * Idea 198 (Hugo, 22 Dec 2026): a film that stutters says whether his
 * internet or his provider is slow. Slow, not stuck: its bytes still come.
 */
describe('a film that stutters says whose fault it is (idea 198)', () => {
    /** 10 Mbit/s: 25 MB for the 20 s it played. */
    const NEED = { bytes: 20_000_000, sound: 5_000_000, seconds: 20 };
    const PROVIDER = 'PLAYBACK_DIAGNOSTICS.SLOW.PROVIDER';
    const INTERNET = 'PLAYBACK_DIAGNOSTICS.SLOW.INTERNET';
    const MOBILE = 'PLAYBACK_DIAGNOSTICS.SLOW.MOBILE';

    /** Each picture asked: its speed in Mbit/s, or why there is none. */
    let line: Array<
        number | 'refused' | 'missing' | 'silent' | 'small' | 'whole'
    >;
    let asked: string[];
    let requests: Array<RequestInit | undefined>;
    /** What the site takes before its first byte, and what the engine counts. */
    let farMs: number;
    let counted: number | undefined;
    const realFetch = globalThis.fetch;

    function picture(url: string, init?: RequestInit): Promise<unknown> {
        asked.push(url);
        requests.push(init);
        let wait = farMs;
        const speed = line[Math.min(asked.length, line.length) - 1];
        const cut = () => new DOMException('cut', 'AbortError');
        if (speed === 'refused') return Promise.reject(new TypeError('no'));
        if (speed === 'silent') {
            return new Promise((_, reject) =>
                init?.signal?.addEventListener('abort', () => reject(cut()))
            );
        }
        // « whole »: all of it there at the first read.
        const chunk = speed === 'whole' ? 1_700_000 : 50_000;
        let left = speed === 'whole' ? 1 : speed === 'small' ? 4 : 34;
        const ms =
            (chunk * 8) / 1_000 / (typeof speed === 'number' ? speed : 100);
        const read = () =>
            new Promise((resolve, reject) => {
                if (init?.signal?.aborted) return reject(cut());
                const timer = setTimeout(() => {
                    left -= 1;
                    resolve(
                        left < 0
                            ? { done: true }
                            : { done: false, value: new Uint8Array(chunk) }
                    );
                }, ms + wait);
                wait = 0;
                init?.signal?.addEventListener('abort', () => {
                    clearTimeout(timer);
                    reject(cut());
                });
            });
        return Promise.resolve({
            ok: speed !== 'missing',
            body: { getReader: () => ({ read }) },
        });
    }

    interface Film {
        readonly fixture: ComponentFixture<SlowPlaybackNoticeComponent>;
        readonly state: {
            readyState: number;
            paused: boolean;
            ended: boolean;
            seconds: number;
            at: number;
        };
        fire(event: string): void;
        /** The picture stops for `ms`, then moves on again. */
        waitFor(ms: number): Promise<void>;
        /** Plays well for `ms`. */
        play(ms: number): Promise<void>;
        word(): string | null;
        /** Android plays it, on the phone: 4 Mbit/s. */
        byAndroid(): void;
    }

    function film(address = URL): Film {
        const video = document.createElement('video');
        const state = {
            readyState: 4,
            paused: false,
            ended: false,
            seconds: NEED.seconds,
            at: 100,
        };
        const define = (name: string, get: () => unknown) =>
            Object.defineProperty(video, name, { configurable: true, get });
        define('readyState', () => state.readyState);
        define('paused', () => state.paused);
        define('ended', () => state.ended);
        define('currentTime', () => state.at);
        // Played in two parts, as after a jump.
        define('played', () => ({
            length: 2,
            start: (part: number) => part * 600,
            end: (part: number) => part * 600 + state.seconds / 2,
        }));
        define('webkitVideoDecodedByteCount', () => counted);
        define('webkitAudioDecodedByteCount', () => NEED.sound);
        const fixture = TestBed.createComponent(SlowPlaybackNoticeComponent);
        fixture.componentRef.setInput('video', video);
        fixture.componentRef.setInput('address', address);
        fixture.detectChanges();
        const fire = (event: string) => video.dispatchEvent(new Event(event));
        return {
            fixture,
            state,
            fire,
            async waitFor(ms) {
                state.readyState = 2;
                fire('waiting');
                await jest.advanceTimersByTimeAsync(ms);
                state.readyState = 4;
                fire('playing');
            },
            async play(ms) {
                await jest.advanceTimersByTimeAsync(ms);
            },
            word() {
                fixture.detectChanges();
                const host = fixture.nativeElement as HTMLElement;
                return host.querySelector('p')?.textContent?.trim() ?? null;
            },
            byAndroid() {
                PLAYED_BY_ANDROID.add(video);
                NEEDED_BY_ANDROID.set(video, () => 4);
            },
        };
    }

    /** A film that has been playing for a while. */
    async function settled(address?: string): Promise<Film> {
        const f = film(address);
        f.fire('playing');
        await f.play(SETTLED_MS);
        return f;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        forgetMeasuredSpeed();
        forgetNoPictureFilms();
        line = [100];
        asked = [];
        requests = [];
        farMs = 0;
        counted = NEED.bytes;
        globalThis.fetch = picture as typeof fetch;
        TestBed.configureTestingModule({
            imports: [SlowPlaybackNoticeComponent, TranslateModule.forRoot()],
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        // Nothing left running behind a closed player.
        expect(jest.getTimerCount()).toBe(0);
        jest.useRealTimers();
        globalThis.fetch = realFetch;
        delete (navigator as { connection?: unknown }).connection;
    });

    it('a fast line: his provider sends too slowly — one picture asked, nothing at the provider', async () => {
        const f = await settled();
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(LONG_WAIT_MS - 1);
        expect(asked).toEqual([]);
        await f.play(1_000);

        expect(f.word()).toBe(PROVIDER);
        expect(asked).toEqual([SPEED_PICTURES[0]]);
    });

    it('a slow line: his internet — two pictures, 3 s each at most; on 4G or 5G, never on Wi-Fi, it says so', async () => {
        line = [2];
        const f = await settled();
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(LONG_WAIT_MS + 2 * SPEED_READ_MS + 1_000);
        expect(f.word()).toBe(INTERNET);
        expect(asked).toEqual([...SPEED_PICTURES]);

        for (const [type, word] of [
            ['wifi', INTERNET],
            ['cellular', MOBILE],
        ]) {
            Object.defineProperty(navigator, 'connection', {
                configurable: true,
                value: { type },
            });
            const phone = await settled();
            phone.state.readyState = 2;
            phone.fire('waiting');
            await phone.play(LONG_WAIT_MS);
            expect(phone.word()).toBe(word);
        }
    });

    it.each([
        ['the line carries the film nearly three times', [28.5]],
        ['the film needs nearly three times the line', [4]],
        ['no answer', ['silent']],
        ['refused', ['refused']],
        ['no such picture any more', ['missing']],
        ['a picture too small to tell', ['small']],
        ['a slow one, then nothing', [2, 'silent']],
        ['only one of the two is slow', [12, 2]],
    ] as Array<[string, typeof line]>)(
        'says nothing when it is not sure: %s',
        async (_, speeds) => {
            line = speeds;
            const f = await settled();
            f.state.readyState = 2;
            f.fire('waiting');
            await f.play(20_000);
            expect(asked.length).toBeGreaterThan(0);
            expect(f.word()).toBeNull();
        }
    );

    it('one slower picture is not a slower line: the second one decides', async () => {
        line = [12, 100];
        const f = await settled();
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(LONG_WAIT_MS + SPEED_READ_MS + 1_000);
        expect(f.word()).toBe(PROVIDER);
    });

    it('three short stops within a minute are a stutter, a pause between them or not; two or older ones are not', async () => {
        const f = await settled();
        await f.waitFor(800);
        await f.play(SHORT_WAITS_MS);
        await f.waitFor(800);
        await f.play(2_000);
        await f.waitFor(800);
        await f.play(5_000);
        expect(asked).toEqual([]);

        f.fire('pause');
        f.fire('playing');
        await f.waitFor(800);
        expect(f.word()).toBe(PROVIDER);

        // Android may close its film in a pause: the wait after it only loads
        // it again. The two stops of before still count.
        const phone = await settled();
        phone.byAndroid();
        await phone.waitFor(800);
        await phone.waitFor(800);
        phone.fire('pause');
        await phone.waitFor(LONG_WAIT_MS + 1_000);
        expect(phone.word()).toBeNull();
        await phone.play(SETTLED_MS);
        await phone.waitFor(800);
        expect(phone.word()).toBe(PROVIDER);
    });

    it('stays long enough to be read once the film moves on, then leaves', async () => {
        const f = await settled();
        await f.waitFor(LONG_WAIT_MS + 1_000);
        expect(f.word()).toBe(PROVIDER);
        await f.play(SHOWN_MS - 1_000);
        expect(f.word()).toBe(PROVIDER);
        await f.play(1_000);
        expect(f.word()).toBeNull();
    });

    it('an answer that comes once the film plays again is said too, and leaves too', async () => {
        line = [40];
        const f = await settled();
        await f.waitFor(LONG_WAIT_MS + 10);
        expect(f.word()).toBeNull();
        await f.play(1_000);
        expect(f.word()).toBe(PROVIDER);
        await f.play(SHOWN_MS);
        expect(f.word()).toBeNull();
    });

    it('goes at once with a jump, a pause, another film, and while another word is up', async () => {
        for (const event of ['seeking', 'pause', 'emptied', 'ended', 'error']) {
            const f = await settled();
            await f.waitFor(LONG_WAIT_MS + 1_000);
            expect(f.word()).toBe(PROVIDER);
            f.state.at += 600;
            f.fire(event);
            expect(f.word()).toBeNull();
        }
        const f = await settled();
        await f.waitFor(LONG_WAIT_MS + 1_000);
        f.fixture.componentRef.setInput('quiet', true);
        expect(f.word()).toBeNull();
    });

    it('drops an answer that comes after a jump', async () => {
        line = [40];
        const f = await settled();
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(LONG_WAIT_MS + 10);
        f.state.at += 600;
        f.fire('seeking');
        await f.play(10_000);
        expect(asked).toHaveLength(1);
        expect(f.word()).toBeNull();
    });

    it('a start or a jump only loads: no stutter before it settled', async () => {
        const f = film();
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(10_000);
        f.fire('playing');
        await f.play(SETTLED_MS - 1);
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(10_000);
        expect(asked).toEqual([]);

        const jumped = await settled();
        jumped.state.at += 600;
        jumped.fire('seeking');
        jumped.state.readyState = 2;
        jumped.fire('waiting');
        await jumped.play(10_000);
        expect(asked).toEqual([]);

        // Two stops before the jump, one after it: not three.
        const twice = await settled();
        await twice.waitFor(800);
        await twice.waitFor(800);
        twice.state.at += 600;
        twice.fire('seeking');
        twice.fire('playing');
        await twice.play(SETTLED_MS);
        await twice.waitFor(800);
        await twice.play(1_000);
        expect(asked).toEqual([]);
    });

    it('the engine nudging a stopped picture is no jump; once it plays, a short one is his', async () => {
        const f = await settled();
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(1_000);
        f.state.at += 0.1;
        f.fire('seeking');
        await f.play(LONG_WAIT_MS);
        expect(f.word()).toBe(PROVIDER);

        f.state.readyState = 4;
        f.fire('playing');
        f.state.at += 0.5;
        f.fire('seeking');
        expect(f.word()).toBeNull();
    });

    it('asks nothing for a pause, a film just begun, a file or a device of his, a picture the PC draws again', async () => {
        const paused = await settled();
        paused.state.paused = true;
        await paused.waitFor(10_000);
        const pausedMeanwhile = await settled();
        pausedMeanwhile.state.readyState = 2;
        pausedMeanwhile.fire('waiting');
        await pausedMeanwhile.play(1_000);
        pausedMeanwhile.fire('pause');
        await pausedMeanwhile.play(10_000);

        const begun = await settled();
        begun.state.seconds = 9;
        await begun.waitFor(10_000);

        rememberNoPictureFilm('http://provider.test/movie/u/p/7.mkv');
        for (const address of [
            'file:///D:/film.mkv',
            'http://192.168.1.20/film.mkv',
            'http://10.0.0.4/film.mkv',
            'http://172.20.0.4/film.mkv',
            'http://pc-salon.local/film.mkv',
            'http://provider.test/movie/u/p/7.mkv',
            '',
        ]) {
            await (await settled(address)).waitFor(10_000);
        }
        expect(asked).toEqual([]);

        // On the phone, Android plays that last film as it is: not our doing.
        const phone = await settled('http://provider.test/movie/u/p/7.mkv');
        phone.byAndroid();
        await phone.waitFor(LONG_WAIT_MS + 1_000);
        expect(phone.word()).toBe(PROVIDER);
    });

    it('measures once for five minutes, whatever plays, then again', async () => {
        const f = await settled();
        await f.waitFor(LONG_WAIT_MS + 1_000);
        await f.play(30_000);
        await f.waitFor(LONG_WAIT_MS + 1_000);
        expect(f.word()).toBe(PROVIDER);
        const next = await settled();
        await next.waitFor(LONG_WAIT_MS + 1_000);
        expect(next.word()).toBe(PROVIDER);
        expect(asked).toHaveLength(1);

        await next.play(MEASURE_KEPT_MS);
        await next.waitFor(LONG_WAIT_MS + 1_000);
        expect(asked).toHaveLength(2);
    });

    it('a measure stopped early for a light film never says a heavier one is his internet: it is made again', async () => {
        const light = 1;
        const heavy = 57_500_000; // 25 Mbit/s, with its sound
        const stutter = async (bytes: number): Promise<string | null> => {
            counted = bytes;
            const f = await settled();
            await f.waitFor(LONG_WAIT_MS + 2 * SPEED_READ_MS + 1_000);
            return f.word();
        };
        // A slow moment of the site, enough for the light film.
        line = [7, 100];
        expect(await stutter(light)).toBe(PROVIDER);
        expect(asked).toHaveLength(1);
        expect(await stutter(heavy)).toBe(PROVIDER);
        expect(asked).toHaveLength(2);
        expect(await stutter(light)).toBe(PROVIDER);
        expect(asked).toHaveLength(2);

        // Both pictures read and still short of it: that is the line's speed.
        forgetMeasuredSpeed();
        line = [2];
        asked = [];
        expect(await stutter(light)).toBeNull();
        expect(asked).toHaveLength(2);
        expect(await stutter(heavy)).toBe(INTERNET);
        expect(asked).toHaveLength(2);
    });

    it('a far site is not a slow line: the clock starts at its first byte', async () => {
        farMs = 900;
        const f = await settled();
        await f.waitFor(LONG_WAIT_MS + 2_000);
        expect(f.word()).toBe(PROVIDER);
        expect(asked).toHaveLength(1);
    });

    it('all of the picture at the first read proves a fast line by the time since it was asked, never a slow one', async () => {
        line = ['whole'];
        farMs = 100;
        const near = await settled();
        await near.waitFor(LONG_WAIT_MS + 1_000);
        expect(near.word()).toBe(PROVIDER);

        forgetMeasuredSpeed();
        farMs = SPEED_ANSWER_MS - 500;
        const far = await settled();
        await far.waitFor(LONG_WAIT_MS + 2 * SPEED_ANSWER_MS);
        expect(far.word()).toBeNull();
        expect(asked).toHaveLength(2);
    });

    it('asks nothing for an engine that does not count its bytes', async () => {
        for (const bytes of [undefined, 0]) {
            counted = bytes;
            await (await settled()).waitFor(10_000);
        }
        expect(asked).toEqual([]);
    });

    it('stays while the picture still waits, stopped again too; once said, two more short stops do not say it again', async () => {
        const f = await settled();
        await f.waitFor(LONG_WAIT_MS + 1_000);
        await f.play(2_000);
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(LONG_WAIT_MS + 30_000);
        expect(f.word()).toBe(PROVIDER);
        f.state.readyState = 4;
        f.fire('playing');
        await f.play(1);
        expect(f.word()).toBeNull();

        // Two of the three stops a word needs: the first one was said.
        await f.waitFor(800);
        await f.waitFor(800);
        await f.play(1_000);
        expect(f.word()).toBeNull();
    });

    it('one measure at a time, however many stops come during it', async () => {
        line = [2];
        const f = await settled();
        f.state.readyState = 2;
        f.fire('waiting');
        await f.play(LONG_WAIT_MS + 10);
        expect(asked).toHaveLength(1);
        for (let i = 0; i < 3; i += 1) {
            f.fire('playing');
            f.fire('waiting');
        }
        await f.play(100);
        expect(asked).toHaveLength(1);
        await f.play(10_000);
        expect(f.word()).toBe(INTERNET);
    });

    it('asks the picture anew, without a cookie nor his address, and lets a silent one go', async () => {
        line = ['silent'];
        const f = await settled();
        await f.waitFor(LONG_WAIT_MS + 1_000);
        expect(requests[0]).toMatchObject({
            cache: 'no-store',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
        });
        expect(requests[0]?.signal?.aborted).toBe(false);
        await f.play(SPEED_ANSWER_MS);
        expect(requests[0]?.signal?.aborted).toBe(true);
    });

    it('a closed player hears nothing more', async () => {
        const f = await settled();
        f.fixture.destroy();
        f.fire('playing');
        await f.play(SETTLED_MS);
        await f.waitFor(10_000);
        expect(asked).toEqual([]);
    });
});
