import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ControlsIntro,
    INTRO_MEMORY_LIMIT,
    INTRO_MEMORY_STORAGE_KEY,
    inIntro,
    introError,
    introFromChapters,
    introSeasonKey,
    localIntroMemoryStore,
    type IntroMemoryStore,
    type PlayerIntro,
} from './controls-intro';
import type {
    PlayerControlsState,
    PlayerStatus,
    PlayerTimelineSegment,
} from './player-controls.model';

// Idea 16 (CHOISIES.md:74-79): the old player skipped a season's opening,
// marked once (`shared/generique.ts`, `player/fin-episode.ts`), by itself
// once per playback and never in pause, with « Revoir le générique » for 8 s
// (`PlayerHost.tsx:3161-3179`). Here, behind the shared controls, and the
// file's opening chapter counts too.

const FILM = '4:vod|2:p1|2:42|0:|0:|0:';
const S1_E1 = '7:episode|2:p1|3:501|2:77|1:1|1:1';
const S1_E2 = '7:episode|2:p1|3:502|2:77|1:1|1:2';
const S2_E1 = '7:episode|2:p1|3:601|2:77|1:2|1:1';
const NO_SEASON = '7:episode|2:p1|3:701|2:77|0:|0:';

const segment = (
    title: string,
    startSeconds: number,
    endSeconds: number
): PlayerTimelineSegment =>
    ({ title, startSeconds, endSeconds }) as PlayerTimelineSegment;

function memoryStore(
    marks: Record<string, PlayerIntro> = {}
): IntroMemoryStore & { all: Map<string, PlayerIntro> } {
    const all = new Map(Object.entries(marks));
    return {
        all,
        read: (key) => all.get(key) ?? null,
        write: (key, intro) => void all.set(key, intro),
        forget: (key) => void all.delete(key),
    };
}

describe('the opening, as numbers (idea 16)', () => {
    it('lasts 5 s to 5 min, its end after its start', () => {
        expect(introError(10, 70)).toBeNull();
        expect(introError(0, 5)).toBeNull();
        expect(introError(0, 300)).toBeNull();
        expect(introError(10, 14)).toBe('tooShort');
        expect(introError(0, 301)).toBe('tooLong');
        expect(introError(70, 10)).toBe('endBeforeStart');
        expect(introError(70, 70)).toBe('endBeforeStart');
        expect(introError(-1, 60)).toBe('unreadable');
        expect(introError(Number.NaN, 60)).toBe('unreadable');
    });

    it('offers its skip from its start to a second before its end', () => {
        const intro = { start: 10, end: 70 };
        expect(inIntro(intro, 9.9)).toBe(false);
        expect(inIntro(intro, 10)).toBe(true);
        expect(inIntro(intro, 68.9)).toBe(true);
        expect(inIntro(intro, 69)).toBe(false);
        expect(inIntro(null, 20)).toBe(false);
    });

    it('is read in the chapters of the first third, as files name it', () => {
        const at = (title: string, start = 30, end = 120) =>
            introFromChapters(
                [segment('Recap', 0, 30), segment(title, start, end)],
                2400
            );
        expect(at('Intro')).toEqual({ start: 30, end: 120 });
        expect(at('Opening Credits')).toEqual({ start: 30, end: 120 });
        expect(at('Générique')).toEqual({ start: 30, end: 120 });
        expect(at('OP1')).toEqual({ start: 30, end: 120 });
        // Not an opening: a word inside another, the closing credits, too
        // short or too long to be one.
        expect(at('Introduction to the case')).toBeNull();
        expect(at('Chapter 2')).toBeNull();
        expect(at('Générique', 2300, 2400)).toBeNull();
        expect(at('Intro', 30, 33)).toBeNull();
        expect(at('Intro', 30, 500)).toBeNull();
        expect(introFromChapters(null, 2400)).toBeNull();
        expect(introFromChapters([segment('Intro', 0, 60)], null)).toBeNull();
    });

    it('is kept per season of a series: source, series and season', () => {
        expect(introSeasonKey(S1_E1)).toBe('2:p1|2:77|1:1');
        expect(introSeasonKey(S1_E2)).toBe(introSeasonKey(S1_E1));
        expect(introSeasonKey(S2_E1)).not.toBe(introSeasonKey(S1_E1));
        expect(introSeasonKey(FILM)).toBeNull();
        expect(introSeasonKey(NO_SEASON)).toBeNull();
        expect(introSeasonKey(null)).toBeNull();
        expect(introSeasonKey('not a key')).toBeNull();
    });
});

describe('localIntroMemoryStore — the marked openings on this device', () => {
    function storage(): Storage & { data: Map<string, string> } {
        const data = new Map<string, string>();
        return {
            data,
            getItem: (key: string) => data.get(key) ?? null,
            setItem: (key: string, value: string) => void data.set(key, value),
        } as unknown as Storage & { data: Map<string, string> };
    }

    it('writes, reads and forgets a season', () => {
        const local = storage();
        const store = localIntroMemoryStore(
            () => local,
            () => 7
        );
        store.write('s1', { start: 12, end: 82 });
        expect(store.read('s1')).toEqual({ start: 12, end: 82 });
        expect(
            JSON.parse(local.data.get(INTRO_MEMORY_STORAGE_KEY) ?? '')
        ).toEqual({ s1: [12, 82, 7] });
        store.forget('s1');
        expect(store.read('s1')).toBeNull();
    });

    it('reads nothing broken, and keeps the 400 newest seasons', () => {
        const local = storage();
        local.data.set(INTRO_MEMORY_STORAGE_KEY, '{"a":[0,2,1],"b":"x"}');
        let now = 0;
        const store = localIntroMemoryStore(
            () => local,
            () => ++now
        );
        expect(store.read('a')).toBeNull();
        expect(store.read('b')).toBeNull();
        local.data.set(INTRO_MEMORY_STORAGE_KEY, '{oops');
        expect(store.read('a')).toBeNull();

        for (let index = 0; index <= INTRO_MEMORY_LIMIT; index++) {
            store.write(`s${index}`, { start: 0, end: 60 });
        }
        expect(store.read('s0')).toBeNull();
        expect(store.read('s1')).toEqual({ start: 0, end: 60 });
        expect(store.read(`s${INTRO_MEMORY_LIMIT}`)).toEqual({
            start: 0,
            end: 60,
        });
    });
});

describe('ControlsIntro — « Passer le générique » (idea 16)', () => {
    const injectors: EnvironmentInjector[] = [];

    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
        for (const injector of injectors.splice(0)) {
            injector.destroy();
        }
        jest.useRealTimers();
    });

    function player({
        key = S1_E1 as string | null,
        store = memoryStore({ '2:p1|2:77|1:1': { start: 10, end: 70 } }),
        autoSkip = true,
        segments = null as PlayerTimelineSegment[] | null,
    } = {}): {
        intro: ControlsIntro;
        state: WritableSignal<PlayerControlsState>;
        key: WritableSignal<string | null>;
        settingsOpen: WritableSignal<boolean>;
        canSeek: WritableSignal<boolean>;
        auto: WritableSignal<boolean>;
        seeks: number[];
        store: ReturnType<typeof memoryStore>;
        at: (seconds: number, status?: PlayerStatus) => void;
    } {
        const seeks: number[] = [];
        const state = signal({
            status: 'loading',
            positionSeconds: 0,
            durationSeconds: 2400,
            isLive: false,
            canSeek: true,
        } as unknown as PlayerControlsState);
        const keySignal = signal<string | null>(key);
        const settingsOpen = signal(false);
        const canSeek = signal(true);
        const auto = signal(autoSkip);
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        const intro = injector.runInContext(
            () =>
                new ControlsIntro(
                    {
                        state,
                        segments: signal(segments),
                        canSeek,
                        settingsOpen,
                        seekTo: (seconds) => {
                            seeks.push(seconds);
                            state.update((current) => ({
                                ...current,
                                positionSeconds: seconds,
                            }));
                        },
                    },
                    { sessionKey: keySignal, autoSkip: auto, store }
                )
        );
        TestBed.tick();
        const at = (seconds: number, status: PlayerStatus = 'playing') => {
            state.update((current) => ({
                ...current,
                positionSeconds: seconds,
                status,
            }));
            TestBed.tick();
        };
        return {
            intro,
            state,
            key: keySignal,
            settingsOpen,
            canSeek,
            auto,
            seeks,
            store,
            at,
        };
    }

    it('skips the season’s opening by itself, then offers it again for 8 s', () => {
        const { intro, seeks, at } = player();
        at(5);
        expect(seeks).toEqual([]);
        expect(intro.showSkip()).toBe(false);

        at(10);
        expect(seeks).toEqual([70]);
        expect(intro.showSkip()).toBe(false);
        expect(intro.showRewatch()).toBe(true);

        jest.advanceTimersByTime(7999);
        expect(intro.showRewatch()).toBe(true);
        jest.advanceTimersByTime(1);
        expect(intro.showRewatch()).toBe(false);
    });

    it('skips once per playback: back in the opening, the button shows', () => {
        const { intro, seeks, at } = player();
        at(12);
        expect(seeks).toEqual([70]);

        at(20);
        expect(seeks).toEqual([70]);
        expect(intro.showSkip()).toBe(true);
        expect(intro.showRewatch()).toBe(false);
        intro.skip();
        expect(seeks).toEqual([70, 70]);
    });

    it('never skips in pause, so the opening can be marked', () => {
        const { intro, seeks, at } = player();
        at(20, 'paused');
        expect(seeks).toEqual([]);
        expect(intro.showSkip()).toBe(true);
    });

    it('with the setting off, waits for the click and offers no « Revoir »', () => {
        const { intro, seeks, at } = player({ autoSkip: false });
        at(20);
        expect(seeks).toEqual([]);
        expect(intro.showSkip()).toBe(true);

        intro.skip();
        expect(seeks).toEqual([70]);
        expect(intro.showSkip()).toBe(false);
        expect(intro.showRewatch()).toBe(false);
    });

    it('« Revoir le générique » goes back to its start, not skipped again', () => {
        const { intro, seeks, at } = player();
        at(10);
        intro.rewatchNow();
        expect(seeks).toEqual([70, 10]);
        expect(intro.showRewatch()).toBe(false);

        at(11);
        expect(seeks).toEqual([70, 10]);
        expect(intro.showSkip()).toBe(true);
    });

    it('marked once, every episode of the season offers it; not the next season', () => {
        const { intro, key, seeks, at } = player({ autoSkip: false });
        key.set(S1_E2);
        at(30);
        expect(intro.showSkip()).toBe(true);

        key.set(S2_E1);
        TestBed.tick();
        expect(intro.intro()).toBeNull();
        expect(intro.showSkip()).toBe(false);
        expect(seeks).toEqual([]);
    });

    it('takes the opening chapter of the file when none is marked; a mark wins', () => {
        const chapters = [segment('Intro', 20, 95)];
        const unmarked = player({ store: memoryStore(), segments: chapters });
        expect(unmarked.intro.intro()).toEqual({ start: 20, end: 95 });
        unmarked.at(20);
        expect(unmarked.seeks).toEqual([95]);

        const marked = player({ segments: chapters });
        expect(marked.intro.intro()).toEqual({ start: 10, end: 70 });
    });

    it('marks, refuses a wrong opening, and forgets', () => {
        const { intro, store, at } = player({
            store: memoryStore(),
            autoSkip: false,
        });
        expect(intro.menuAvailable()).toBe(true);
        expect(intro.note()).toEqual({
            key: 'EMBEDDED_MPV.PLAYER.INTRO_HINT',
            params: { season: '1' },
        });

        at(15, 'paused');
        intro.noteStart();
        expect(intro.note()).toEqual({
            key: 'EMBEDDED_MPV.PLAYER.INTRO_STARTED',
            params: { time: '0:15' },
        });
        at(17, 'paused');
        intro.noteEnd();
        expect(intro.note().key).toBe(
            'EMBEDDED_MPV.PLAYER.INTRO_ERROR_TOO_SHORT'
        );
        expect(intro.note().params).toEqual({ seconds: 5, minutes: 5 });
        expect(store.all.size).toBe(0);

        at(85.4, 'paused');
        intro.noteEnd();
        expect(store.all.get('2:p1|2:77|1:1')).toEqual({ start: 15, end: 85 });
        expect(intro.noted()).toBeNull();
        expect(intro.note()).toEqual({
            key: 'EMBEDDED_MPV.PLAYER.INTRO_SAVED',
            params: { season: '1' },
        });
        expect(intro.intro()).toEqual({ start: 15, end: 85 });

        intro.forget();
        expect(store.all.size).toBe(0);
        expect(intro.intro()).toBeNull();
        expect(intro.note().key).toBe('EMBEDDED_MPV.PLAYER.INTRO_FORGOTTEN');
    });

    it('says where the opening is, marked or read in the chapters', () => {
        const marked = player({ autoSkip: false });
        expect(marked.intro.note()).toEqual({
            key: 'EMBEDDED_MPV.PLAYER.INTRO_MARKED',
            params: { season: '1', start: '0:10', end: '1:10' },
        });
        const chapter = player({
            store: memoryStore(),
            segments: [segment('OP', 20, 110)],
        });
        expect(chapter.intro.note()).toEqual({
            key: 'EMBEDDED_MPV.PLAYER.INTRO_CHAPTER',
            params: { season: '1', start: '0:20', end: '1:50' },
        });
    });

    it('a film, an episode without season, live or unseekable: nothing', () => {
        const film = player({
            key: FILM,
            segments: [segment('Intro', 20, 95)],
        });
        film.at(30);
        expect(film.intro.intro()).toBeNull();
        expect(film.intro.menuAvailable()).toBe(false);
        expect(film.seeks).toEqual([]);

        const noSeason = player({ key: NO_SEASON });
        expect(noSeason.intro.menuAvailable()).toBe(false);

        const live = player();
        live.state.update((current) => ({ ...current, isLive: true }));
        live.at(20);
        expect(live.seeks).toEqual([]);
        expect(live.intro.showSkip()).toBe(false);

        const locked = player();
        locked.canSeek.set(false);
        locked.at(20);
        expect(locked.seeks).toEqual([]);
        expect(locked.intro.menuAvailable()).toBe(false);
    });

    it('yields its corner to the open settings panel', () => {
        const { intro, settingsOpen, at } = player({ autoSkip: false });
        at(20);
        settingsOpen.set(true);
        expect(intro.showSkip()).toBe(false);
        settingsOpen.set(false);
        expect(intro.showSkip()).toBe(true);
    });

    it('starts afresh with the next title: nothing skipped, noted or offered', () => {
        const { intro, key, seeks, at } = player();
        at(10);
        expect(intro.showRewatch()).toBe(true);
        intro.noteStart();

        key.set(S1_E2);
        TestBed.tick();
        expect(intro.showRewatch()).toBe(false);
        expect(intro.noted()).toBeNull();
        at(12);
        expect(seeks).toEqual([70, 70]);
    });
});
