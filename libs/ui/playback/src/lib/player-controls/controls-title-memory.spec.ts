import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChannelTunedAgain } from './channel-tuned-again';
import {
    ControlsTitleMemory,
    TITLE_MEMORY_LIMIT,
    TITLE_MEMORY_STORAGE_KEY,
    localTitleMemoryStore,
    titleMemoryKeys,
    type TitleMemoryStore,
} from './controls-title-memory';
import { keptLabel, trackByLabel } from './track-by-label';
import type {
    PlayerController,
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';

// Idea 35 (CHOISIES.md:165-168): the old player kept, per title and on this
// device, the audio track and subtitles (by label), the speed, the subtitle
// delay and the picture format of its 400 newest titles (`player/prefs.ts`,
// `lumen:player:prefs`). Here, behind the shared controls of every engine.

const FILM = '4:vod|2:p1|2:42|0:|0:|0:';
const CHANNEL = '4:live|2:p1|2:42|0:|0:|0:';
const EPISODE_1 = '7:episode|2:p1|3:501|2:77|1:1|1:1';
const EPISODE_2 = '7:episode|2:p1|3:502|2:77|1:1|1:2';

const CAPABILITIES = {
    seek: true,
    volume: true,
    audioTracks: true,
    subtitles: true,
    externalSubtitles: false,
    subtitleDelay: true,
    subtitleStyle: false,
    qualityLevels: false,
    playbackSpeed: true,
    aspectRatio: true,
    pictureInPicture: false,
    fullscreen: true,
    seriesNavigation: false,
} satisfies PlayerControlsCapabilities;

const tracks = (labels: string[], selected = -1): PlayerTrack[] =>
    labels.map((label, id) => ({ id, label, selected: id === selected }));

function memoryStore(): TitleMemoryStore & {
    all: Map<string, Record<string, unknown>>;
} {
    const all = new Map<string, Record<string, unknown>>();
    return {
        all,
        read: (key) => (all.get(key) as never) ?? null,
        write: (key, patch) =>
            all.set(key, { ...all.get(key), ...patch, at: 1 }),
    };
}

describe('ControlsTitleMemory — the memory per title (idea 35)', () => {
    const injectors: EnvironmentInjector[] = [];

    afterEach(() => {
        for (const injector of injectors.splice(0)) {
            injector.destroy();
        }
    });

    function player(
        store = memoryStore(),
        start: string | null = FILM,
        preferred: { audio?: string; subtitles?: string; format?: string } = {}
    ): {
        memory: ControlsTitleMemory;
        state: WritableSignal<PlayerControlsState>;
        key: WritableSignal<string | null>;
        calls: string[];
        store: ReturnType<typeof memoryStore>;
        raw: PlayerController;
    } {
        const calls: string[] = [];
        const state = signal({
            status: 'loading',
            audioTracks: [],
            subtitleTracks: [],
            subtitlesEnabled: false,
            subtitleDelaySeconds: 0,
            playbackSpeed: 1,
            aspectRatio: 'no',
            aspectPresets: [
                { value: 'no', label: 'Source' },
                { value: 'cover', label: 'Filled' },
                { value: '16:9', label: '16:9' },
            ],
        } as unknown as PlayerControlsState);
        const capabilities = signal<PlayerControlsCapabilities>(CAPABILITIES);
        const controller = {
            capabilities,
            state,
            commands: {
                togglePlay: () => calls.push('toggle'),
                setAudioTrack: (id: number) => calls.push(`audio ${id}`),
                setSubtitleTrack: (id: number) => calls.push(`subtitles ${id}`),
                chooseFilmSubtitle: (index: number) =>
                    calls.push(`film subtitle ${index}`),
                setPlaybackSpeed: (speed: number) =>
                    calls.push(`speed ${speed}`),
                setAspectRatio: (value: string) =>
                    calls.push(`aspect ${value}`),
                setSubtitleDelay: (seconds: number) =>
                    calls.push(`delay ${seconds}`),
                addExternalSubtitleFile: () => calls.push('subtitle file'),
            },
        } as unknown as PlayerController;
        const key = signal<string | null>(start);
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        const memory = injector.runInContext(
            () =>
                new ControlsTitleMemory(() => controller, {
                    sessionKey: key,
                    store,
                    preferredLanguages: {
                        audio: signal(preferred.audio ?? ''),
                        subtitles: signal(preferred.subtitles ?? ''),
                    },
                    startFormat: signal(preferred.format ?? 'no'),
                })
        );
        TestBed.tick();
        return { memory, state, key, calls, store, raw: controller };
    }

    function playing(
        state: WritableSignal<PlayerControlsState>,
        patch: Partial<PlayerControlsState> = {}
    ): void {
        state.update((current) => ({
            ...current,
            status: 'playing',
            audioTracks: tracks(['Français', 'English'], 0),
            subtitleTracks: tracks(['Français', 'English']),
            ...patch,
        }));
        TestBed.tick();
    }

    it('writes down what the menus choose, the tracks by their label', () => {
        const { memory, state, calls, store } = player();
        playing(state);
        const commands = memory.controller().commands;

        commands.setAudioTrack(1);
        commands.setSubtitleTrack(0);
        commands.setPlaybackSpeed(1.25);
        commands.setAspectRatio('16:9');
        commands.setSubtitleDelay(-0.5);
        commands.togglePlay();

        expect(calls).toEqual([
            'audio 1',
            'subtitles 0',
            'speed 1.25',
            'aspect 16:9',
            'delay -0.5',
            'toggle',
        ]);
        expect(store.all.get(FILM)).toEqual({
            audio: 'English',
            subtitles: 'Français',
            speed: 1.25,
            aspect: '16:9',
            subtitleDelay: -0.5,
            at: 1,
        });
    });

    it('remembers subtitles turned off', () => {
        const { memory, state, store } = player();
        playing(state, { subtitlesEnabled: true });

        memory.controller().commands.setSubtitleTrack(-1);

        expect(store.all.get(FILM)?.['subtitles']).toBe('');
    });

    describe('the film subtitles the PC named before the relay (3R-TEL-SOUS-TITRES-EMBLEE-F5)', () => {
        const LINES: PlayerTrack[] = [
            { id: 0, label: 'Français', selected: false },
            { id: 2, label: 'English · SDH', selected: false },
        ];

        it('remembers the line chosen by its label, and passes its film index on', () => {
            const { memory, state, calls, store } = player();
            playing(state, { subtitleTracks: [], filmSubtitleLines: LINES });

            memory.controller().commands.chooseFilmSubtitle?.(2);

            expect(calls).toEqual(['film subtitle 2']);
            expect(store.all.get(FILM)?.['subtitles']).toBe('English · SDH');
        });

        it('writes nothing for a line it does not know', () => {
            const { memory, state, calls, store } = player();
            playing(state, { subtitleTracks: [], filmSubtitleLines: LINES });

            memory.controller().commands.chooseFilmSubtitle?.(9);

            expect(calls).toEqual(['film subtitle 9']);
            expect(store.all.get(FILM)).toBeUndefined();
        });

        it('a player that cannot choose them: the line is remembered, nothing breaks', () => {
            const { memory, state, calls, store, raw } = player();
            delete raw.commands.chooseFilmSubtitle;
            playing(state, { subtitleTracks: [], filmSubtitleLines: LINES });

            expect(() =>
                memory.controller().commands.chooseFilmSubtitle?.(0)
            ).not.toThrow();
            expect(calls).toEqual([]);
            expect(store.all.get(FILM)?.['subtitles']).toBe('Français');
        });

        it('never chooses one of them by itself — no relay nobody asked for — but the relay’s own track once listed', () => {
            const store = memoryStore();
            store.write(FILM, { subtitles: 'English · SDH' });
            const { state, calls } = player(store, FILM, { subtitles: 'fr' });

            playing(state, { subtitleTracks: [], filmSubtitleLines: LINES });
            expect(calls).toEqual([]);

            playing(state, {
                subtitleTracks: tracks(['Français', 'English · SDH']),
                filmSubtitleLines: undefined,
            });
            expect(calls).toEqual(['subtitles 1']);
        });
    });

    it('plays the title again with its choices, once the engine can take them', () => {
        const store = memoryStore();
        store.write(FILM, {
            audio: 'English',
            subtitles: 'English',
            speed: 1.5,
            aspect: '16:9',
            subtitleDelay: 0.3,
        });
        const { state, calls } = player(store);
        // The picture format waits for nothing: set after the first picture,
        // it would show in two sizes.
        expect(calls).toEqual(['aspect 16:9']);

        playing(state);
        expect(calls.sort()).toEqual([
            'aspect 16:9',
            'audio 1',
            'delay 0.3',
            'speed 1.5',
            'subtitles 1',
        ]);

        // Once: the engine's later snapshots change nothing.
        playing(state, { playbackSpeed: 1 });
        expect(calls).toHaveLength(5);
    });

    it('waits for the tracks the server lists late', () => {
        const store = memoryStore();
        store.write(FILM, { audio: 'English' });
        const { state, calls } = player(store);

        playing(state, { audioTracks: [] });
        expect(calls).toEqual([]);
        playing(state);
        expect(calls).toEqual(['audio 1']);
    });

    it('turns subtitles off when they were off', () => {
        const store = memoryStore();
        store.write(FILM, { subtitles: '' });
        const { state, calls } = player(store);

        playing(state, { subtitlesEnabled: true });

        expect(calls).toEqual(['subtitles -1']);
    });

    it('leaves a track the server no longer has, and a choice made first', () => {
        const store = memoryStore();
        store.write(FILM, { audio: 'Deutsch', speed: 2 });
        const { memory, state, calls } = player(store);

        state.update((current) => ({ ...current, status: 'playing' }));
        memory.controller().commands.setPlaybackSpeed(0.75);
        playing(state);

        expect(calls).toEqual(['speed 0.75']);
    });

    it('carries the tracks to the next episode, subtitles turned off too (3.35), but not the subtitle delay', () => {
        const store = memoryStore();
        const first = player(store, EPISODE_1);
        playing(first.state, { subtitlesEnabled: true });
        first.memory.controller().commands.setAudioTrack(1);
        first.memory.controller().commands.setSubtitleTrack(-1);
        first.memory.controller().commands.setSubtitleDelay(1);

        // The next one opens with its subtitles on, as its file asks.
        const second = player(store, EPISODE_2);
        playing(second.state, { subtitlesEnabled: true });

        expect(second.calls).toEqual(['audio 1', 'subtitles -1']);
    });

    it('starts over for each title the player moves to', () => {
        const store = memoryStore();
        store.write(FILM, { speed: 1.5 });
        const { state, key, calls } = player(store, null);
        playing(state);
        expect(calls).toEqual([]);

        key.set(FILM);
        TestBed.tick();
        expect(calls).toEqual(['speed 1.5']);
    });

    // APK-MOBILE.md, 4.24: opened faster than it comes in, it runs dry.
    it('keeps no speed of a channel, nor gives back one kept before; a programme of its past has it', () => {
        const store = memoryStore();
        store.write(CHANNEL, { speed: 1.5, aspect: '16:9' });
        const { memory, state, calls } = player(store, CHANNEL);
        playing(state, { isLive: true });
        expect(calls).toEqual(['aspect 16:9']);

        memory.controller().commands.setPlaybackSpeed(2);
        expect(calls).toEqual(['aspect 16:9', 'speed 2']);
        expect(store.all.get(CHANNEL)?.['speed']).toBe(1.5);

        const past = player(store, CHANNEL);
        playing(past.state, { isLive: false });
        expect(past.calls).toEqual(['aspect 16:9', 'speed 1.5']);
    });

    // APK-MOBILE.md, 4.24: the phone was locked, or in another app.
    it('asks again for the sound and the subtitles picked, each time its channel opens again on the same player', () => {
        const { memory, state, calls } = player(memoryStore(), CHANNEL);
        const reopened = (title: string) => {
            calls.length = 0;
            playing(state, { audioTracks: [], subtitleTracks: [] });
            TestBed.inject(ChannelTunedAgain).say(title);
            TestBed.tick();
            [0, 1, 2].forEach((positionSeconds) =>
                playing(state, { positionSeconds, subtitlesEnabled: false })
            );
            return [...calls];
        };
        playing(state);
        const { commands } = memory.controller();
        commands.setAudioTrack(1);
        commands.setSubtitleTrack(1);
        commands.setAspectRatio('16:9');
        expect(reopened(CHANNEL)).toEqual(['audio 1', 'subtitles 1']);

        commands.setSubtitleTrack(-1);
        expect(reopened(CHANNEL)).toEqual(['audio 1', 'subtitles -1']);
        // Another player's.
        expect(reopened(FILM)).toEqual([]);
    });

    it('reads the device memory once per title, not on each snapshot', () => {
        const store = memoryStore();
        store.write(FILM, { speed: 1.5, audio: 'Deutsch' });
        const read = jest.spyOn(store, 'read');
        const { state, calls } = player(store);

        for (let second = 0; second < 5; second++) {
            playing(state, { positionSeconds: second });
        }

        expect(calls).toEqual(['speed 1.5']);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('remembers nothing without a title', () => {
        const { memory, state, store } = player(memoryStore(), null);
        playing(state);

        memory.controller().commands.setPlaybackSpeed(2);

        expect(store.all.size).toBe(0);
    });

    // Idea 4 (CHOISIES.md:35): the picture format of the settings.
    describe('the start picture format (idea 4)', () => {
        const FILLED = { format: 'cover' };

        it('starts each title in it before its first picture, and writes nothing down', () => {
            const { state, key, calls, store } = player(
                memoryStore(),
                FILM,
                FILLED
            );
            expect(calls).toEqual(['aspect cover']);
            playing(state);
            expect(calls).toHaveLength(1);

            // The next film's player: the whole picture again.
            key.set('4:vod|2:p1|2:43|0:|0:|0:');
            TestBed.tick();
            expect(calls).toEqual(['aspect cover', 'aspect cover']);
            expect(store.all.size).toBe(0);
        });

        it('gives way to the title’s own, « whole » chosen by hand included', () => {
            const store = memoryStore();
            store.write('series|p1|77', { aspect: '16:9' });
            expect(player(store, EPISODE_2, FILLED).calls).toEqual([
                'aspect 16:9',
            ]);

            const film = player(store, FILM, FILLED);
            film.memory.controller().commands.setAspectRatio('no');
            expect(film.calls).toEqual(['aspect cover', 'aspect no']);
            expect(player(store, FILM, FILLED).calls).toEqual([]);
        });

        // Idea 3 (Hugo, 22 Dec 2026 at 17:40).
        it('gives a film back the bars measured in it, filled where the browser cannot', () => {
            const store = memoryStore();
            player(store)
                .memory.controller()
                .commands.setAspectRatio('zoom:12.81:0.00');
            expect(store.all.get(FILM)?.aspect).toBe('zoom:12.81:0.00');
            expect(player(store).calls).toEqual(['aspect cover']);

            const { state, key, calls } = player(store, null);
            state.update((current) => ({
                ...current,
                aspectPresets: [
                    ...current.aspectPresets,
                    { value: 'zoom', label: 'Enlarged' },
                ],
            }));
            key.set(FILM);
            TestBed.tick();
            expect(calls).toEqual(['aspect zoom:12.81:0.00']);
        });

        it('fills the picture where the browser cannot enlarge it', () => {
            const { calls } = player(memoryStore(), FILM, { format: 'zoom' });
            expect(calls).toEqual(['aspect cover']);
        });
    });

    // Idea 36 (CHOISIES.md:169-172): the languages of the settings.
    describe('the preferred languages (idea 36)', () => {
        const LANGUAGES = [
            { id: 0, label: 'VO', selected: true, language: 'eng' },
            { id: 1, label: 'Audio 2', selected: false, language: 'fre' },
        ];

        it('starts a title with the audio and subtitles in those languages', () => {
            const { state, calls, store } = player(memoryStore(), FILM, {
                audio: 'fr',
                subtitles: 'en',
            });

            playing(state, {
                audioTracks: LANGUAGES,
                subtitleTracks: LANGUAGES.map((track) => ({
                    ...track,
                    selected: false,
                })),
            });

            expect(calls.sort()).toEqual(['audio 1', 'subtitles 0']);
            // A preference is not the title's own choice: nothing written.
            expect(store.all.size).toBe(0);
            playing(state, { audioTracks: LANGUAGES, positionSeconds: 9 });
            expect(calls).toHaveLength(2);
        });

        it('gives way to what the title remembers, subtitles off included', () => {
            const store = memoryStore();
            store.write(FILM, { audio: 'English', subtitles: '' });
            const { state, calls } = player(store, FILM, {
                audio: 'fr',
                subtitles: 'fr',
            });

            playing(state, { subtitlesEnabled: true });

            expect(calls.sort()).toEqual(['audio 1', 'subtitles -1']);
        });

        it('falls back on it when the remembered track is gone', () => {
            const store = memoryStore();
            store.write(FILM, { audio: 'Deutsch' });
            const { state, calls } = player(store, FILM, { audio: 'fr' });

            playing(state, { audioTracks: LANGUAGES });

            expect(calls).toEqual(['audio 1']);
        });

        it('changes nothing when the title has no track in that language', () => {
            const { state, calls } = player(memoryStore(), FILM, {
                audio: 'it',
                subtitles: 'it',
            });

            playing(state);

            expect(calls).toEqual([]);
        });

        it('waits for the tracks, and leaves the one already playing', () => {
            const { state, calls } = player(memoryStore(), FILM, {
                audio: 'en',
            });

            playing(state, { audioTracks: [] });
            expect(calls).toEqual([]);
            playing(state, { audioTracks: LANGUAGES });
            expect(calls).toEqual([]);
        });

        it('leaves a choice made first, and a file of subtitles picked by hand', () => {
            const { memory, state, calls } = player(memoryStore(), FILM, {
                audio: 'fr',
                subtitles: 'fr',
            });
            state.update((current) => ({ ...current, status: 'playing' }));
            memory.controller().commands.setAudioTrack(0);
            memory.controller().commands.addExternalSubtitleFile();

            playing(state, {
                audioTracks: LANGUAGES,
                subtitleTracks: LANGUAGES.map((track) => ({
                    ...track,
                    selected: false,
                })),
            });

            expect(calls).toEqual(['audio 0', 'subtitle file']);
        });

        // C342 a (Hugo, 4 Dec. 2026 at 01:37): French sound plays France's
        // version first, Quebec's only alone.
        it('plays the VFF before the VFQ, the VFQ when it is alone (C342 a)', () => {
            const QUEBEC_FIRST = [
                { id: 0, label: 'VFQ', selected: true, language: 'fr-CA' },
                { id: 1, label: 'VFF', selected: false, language: 'fre' },
            ];
            const first = player(memoryStore(), FILM, { audio: 'fr' });
            playing(first.state, { audioTracks: QUEBEC_FIRST });
            expect(first.calls).toEqual(['audio 1']);

            const alone = player(memoryStore(), FILM, { audio: 'fr' });
            playing(alone.state, {
                audioTracks: [
                    { id: 0, label: 'VO', selected: true, language: 'eng' },
                    { id: 1, label: 'VFQ', selected: false, language: 'fr-CA' },
                ],
            });
            expect(alone.calls).toEqual(['audio 1']);
        });

        it('applies again on the next title', () => {
            const { state, key, calls } = player(memoryStore(), FILM, {
                audio: 'fr',
            });
            playing(state, { audioTracks: LANGUAGES });
            expect(calls).toEqual(['audio 1']);

            key.set(EPISODE_1);
            TestBed.tick();

            expect(calls).toEqual(['audio 1', 'audio 1']);
        });

        // 3R-ST-PREFERE-FORCEE (the 1, 4 Dec. 2026 at 10:07): « Le Message »
        // MULTI played its English sound under « French Forced », listed
        // first, never « French Complet »: the preferred subtitles took the
        // first French track, forced or not, whatever the sound.
        describe('the full or the forced track, read against the sound', () => {
            const SOUNDS = [
                { id: 0, label: 'Français', selected: false, language: 'fre' },
                { id: 1, label: 'English', selected: true, language: 'eng' },
            ];
            const FRENCH_SOUND = SOUNDS.map((sound) => ({
                ...sound,
                selected: sound.id === 0,
            }));
            const FORCED = {
                id: 0,
                label: 'French Forced',
                selected: false,
                language: 'fre',
            };
            const FULL = {
                id: 1,
                label: 'French Complet',
                selected: false,
                language: 'fre',
            };

            it('shows the full track over a sound in another language, even listed after the forced one', () => {
                const { state, calls } = player(memoryStore(), FILM, {
                    audio: 'en',
                    subtitles: 'fr',
                });

                playing(state, {
                    audioTracks: SOUNDS,
                    subtitleTracks: [FORCED, FULL],
                });

                expect(calls).toEqual(['subtitles 1']);
            });

            it('shows only the forced track over a sound in that language, and none without one', () => {
                for (const listed of [
                    [FORCED, FULL],
                    [FULL, FORCED],
                ]) {
                    const { state, calls } = player(memoryStore(), FILM, {
                        subtitles: 'fr',
                    });
                    playing(state, {
                        audioTracks: FRENCH_SOUND,
                        subtitleTracks: listed,
                    });
                    expect(calls).toEqual(['subtitles 0']);
                }

                const { state, calls } = player(memoryStore(), FILM, {
                    subtitles: 'fr',
                });
                playing(state, {
                    audioTracks: FRENCH_SOUND,
                    subtitleTracks: [FULL],
                });
                expect(calls).toEqual([]);
            });

            it('waits for the sound while the title loads, then reads it', () => {
                const { state, calls } = player(memoryStore(), FILM, {
                    subtitles: 'fr',
                });

                // Still loading: the subtitles are listed, the sound is not.
                state.update((current) => ({
                    ...current,
                    subtitleTracks: [FORCED, FULL],
                }));
                TestBed.tick();
                expect(calls).toEqual([]);

                state.update((current) => ({
                    ...current,
                    audioTracks: SOUNDS,
                }));
                TestBed.tick();
                expect(calls).toEqual(['subtitles 1']);
            });

            it('does not wait for ever when the playing title lists no sound', () => {
                const { state, calls } = player(memoryStore(), FILM, {
                    subtitles: 'fr',
                });

                playing(state, {
                    audioTracks: [],
                    subtitleTracks: [FORCED, FULL],
                });

                expect(calls).toEqual(['subtitles 1']);
            });

            it('reads the sound it asks for, before the engine plays it', () => {
                const english = player(memoryStore(), FILM, {
                    audio: 'en',
                    subtitles: 'fr',
                });
                playing(english.state, {
                    audioTracks: FRENCH_SOUND,
                    subtitleTracks: [FORCED, FULL],
                });
                expect(english.calls).toEqual(['audio 1', 'subtitles 1']);

                const french = player(memoryStore(), FILM, {
                    audio: 'fr',
                    subtitles: 'fr',
                });
                playing(french.state, {
                    audioTracks: SOUNDS,
                    subtitleTracks: [FULL, FORCED],
                });
                expect(french.calls).toEqual(['audio 0', 'subtitles 0']);
            });

            it('reads the sound picked by hand before the subtitles come', () => {
                const { memory, state, calls } = player(memoryStore(), FILM, {
                    subtitles: 'fr',
                });
                state.update((current) => ({
                    ...current,
                    audioTracks: FRENCH_SOUND,
                }));
                TestBed.tick();

                memory.controller().commands.setAudioTrack(1);
                // The engine still says the French sound plays.
                playing(state, {
                    audioTracks: FRENCH_SOUND,
                    subtitleTracks: [FORCED, FULL],
                });

                expect(calls).toEqual(['audio 1', 'subtitles 1']);
            });
        });
    });
});

describe('trackByLabel — a remembered line (3R-NOMS-PISTES-REDITE-F5)', () => {
    let lang = '';
    beforeEach(() => {
        lang = document.documentElement.lang;
        document.documentElement.lang = 'fr';
    });
    afterEach(() => {
        document.documentElement.lang = lang;
    });

    const tracks: PlayerTrack[] = [
        { id: 0, label: 'Français · SDH', selected: false, language: 'fre' },
        { id: 1, label: 'Français', selected: false, language: 'fre' },
        { id: 2, label: 'Anglais · SDH', selected: false, language: 'eng' },
        { id: 3, label: 'Commentaires', selected: false },
    ];

    it('finds the exact name first', () => {
        expect(trackByLabel(tracks, 'Français')?.id).toBe(1);
        expect(trackByLabel(tracks, 'Commentaires')?.id).toBe(3);
        expect(
            trackByLabel(
                [
                    { id: 5, label: 'SDH', selected: false, language: 'fre' },
                    ...tracks,
                ],
                'Français · SDH'
            )?.id
        ).toBe(0);
    });

    it('tells the same subtitles as text from those as pictures (idea 17), either one found when alone', () => {
        const text = tracks[1];
        const picture = { ...text, id: 8, picture: true };
        const both = [text, picture];
        for (const track of both) {
            expect(trackByLabel(both, keptLabel(track))).toBe(track);
            expect(trackByLabel([text], keptLabel(track))).toBe(text);
            expect(trackByLabel([picture], keptLabel(track))).toBe(picture);
        }
        expect(keptLabel(text)).toBe('Français');
    });

    it('finds a line kept under the name its track had before', () => {
        // The names the menus gave until 9 Dec 2026.
        expect(trackByLabel(tracks, 'Français · French SDH - SubRip')?.id).toBe(
            0
        );
        expect(trackByLabel(tracks, 'Français SDH')?.id).toBe(0);
        expect(trackByLabel(tracks, 'Anglais · English SDH - SubRip')?.id).toBe(
            2
        );
        expect(trackByLabel(tracks, 'Commentaires - SRT')?.id).toBe(3);
    });

    it('never takes a track of another language or of another title', () => {
        expect(trackByLabel(tracks, 'Allemand · SDH')).toBeUndefined();
        expect(trackByLabel(tracks, 'Anglais')).toBeUndefined();
        expect(trackByLabel(tracks, 'Klingon')).toBeUndefined();
        // An empty name is no older name of a track that lost its own.
        expect(trackByLabel(tracks, '')).toBeUndefined();
        expect(trackByLabel(tracks, undefined)).toBeUndefined();
        expect(
            trackByLabel([{ id: 7, label: '', selected: false }], '')?.id
        ).toBe(7);
    });
});

describe('titleMemoryKeys', () => {
    it('shares a series between its episodes, and keeps the file for the delay', () => {
        expect(titleMemoryKeys(EPISODE_1)).toEqual({
            title: 'series|p1|77',
            file: EPISODE_1,
        });
        expect(titleMemoryKeys(FILM)).toEqual({ title: FILM, file: FILM });
        expect(titleMemoryKeys('7:episode|2:p1|3:501|0:|0:|0:')).toEqual({
            title: '7:episode|2:p1|3:501|0:|0:|0:',
            file: '7:episode|2:p1|3:501|0:|0:|0:',
        });
        expect(titleMemoryKeys('not a key')).toEqual({
            title: 'not a key',
            file: 'not a key',
        });
    });
});

describe('localTitleMemoryStore', () => {
    beforeEach(() => localStorage.removeItem(TITLE_MEMORY_STORAGE_KEY));

    it('keeps the 400 newest titles on this device', () => {
        let now = 0;
        const store = localTitleMemoryStore(
            () => localStorage,
            () => ++now
        );
        for (let index = 0; index <= TITLE_MEMORY_LIMIT; index++) {
            store.write(`title-${index}`, { speed: 1.25 });
        }

        expect(store.read('title-0')).toBeNull();
        expect(store.read('title-1')).toEqual({ speed: 1.25, at: 2 });
        expect(
            Object.keys(
                JSON.parse(
                    localStorage.getItem(TITLE_MEMORY_STORAGE_KEY) ?? '{}'
                )
            )
        ).toHaveLength(TITLE_MEMORY_LIMIT);
    });

    it('starts empty from a damaged entry', () => {
        localStorage.setItem(TITLE_MEMORY_STORAGE_KEY, '{oops');
        expect(localTitleMemoryStore().read('x')).toBeNull();
    });
});
