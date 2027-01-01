import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { PlaceAfterCut } from '@iptvnator/services';
import type {
    AudioRelayFilmTracks,
    AudioRelaySubtitlesUpdate,
    PhoneFilmLanguages,
} from '@iptvnator/shared/interfaces';
import type { PhoneVideoReport } from '../phone-player/phone-video.model';
import {
    FILM_WANTED,
    type FilmWanted,
    wantFilm,
} from '../player-controls/film-wanted';
import { PLAYER_PREFERRED_LANGUAGES } from '../player-controls/preferred-language';
import { pictureOfCue } from '../web-video-support/web-video-subtitle-pictures';
import {
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    mpegTsInstances,
    mpegTsIsSupported,
    observeBridgeSourceBinding,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

describe('HtmlVideoPlayerComponent shared controls phone films', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
    });

    /**
     * APK-MOBILE.md, 4.19: Android's own player takes the films the page
     * cannot read, and nothing else (the rule itself: `phone-films.ts`).
     */
    describe('in the phone app, with Android’s own player', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const RELAY = 'http://127.0.0.1:5000/audio-relay/tok';
        const KEPT = 'http://127.0.0.1:5000/film?u=kept';
        let tell: jest.Mock;
        /** The film and the number of the last order given to Android. */
        let last: Pick<PhoneVideoReport, 'film' | 'order'>;
        /** A film of its own for each test: what failed is remembered. */
        let film: string;
        let films = 0;

        beforeEach(() => {
            tell = jest.fn((to, _order, details) => {
                if (to === 'engine') last = details;
            });
            page.AuroraPhone = { tell, player: true };
            film = `https://example.test/movie/${(films += 1)}`;
            mpegTsIsSupported.mockReturnValue(true);
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: PLAYER_PREFERRED_LANGUAGES,
                        useValue: {
                            audio: signal('fr'),
                            subtitles: signal(''),
                        },
                    },
                ],
            });
        });

        afterEach(() => {
            cleanupSharedControlsTests(fixtures);
            delete page.AuroraPhone;
        });

        function open(url: string, audioCodec: string, isLive = false) {
            const { adapter, component, fixture } = renderSharedControls(
                HtmlVideoPlayerComponent,
                fixtures
            );
            const video = component.videoPlayer.nativeElement;
            // A phone's player, the only box Android's picture shows through.
            fixture.nativeElement.classList.add('player-shell--phone');
            const issues: PlaybackDiagnostic[] = [];
            component.playbackIssue.subscribe(
                (issue) => issue && issues.push(issue)
            );
            const setSource = observeBridgeSourceBinding(component);
            /** Where the view above wants the film; it moves as it plays. */
            const startTime = jest.fn(() => 42);
            const askPlace = jest.fn(
                async (): Promise<PlaceAfterCut> => 'free'
            );
            const play = (next: string, live: boolean) => {
                fixture.componentRef.setInput('isLive', live);
                fixture.componentRef.setInput('channel', {
                    ...TEST_CHANNEL,
                    url: next,
                });
                fixture.detectChanges();
            };
            fixture.componentRef.setInput('startTime', startTime);
            fixture.componentRef.setInput('askPlace', askPlace);
            fixture.componentRef.setInput('audioCodec', audioCodec);
            play(url, isLive);
            return {
                adapter,
                askPlace,
                fixture,
                issues,
                play,
                startTime,
                video,
                source: () =>
                    video.querySelector('source')?.getAttribute('src') ?? null,
                /** Whose tracks our menus show. */
                menus: () => setSource.mock.lastCall?.[0].kind,
            };
        }

        /** What Android was asked since the last time. */
        const asked = () =>
            tell.mock.calls
                .splice(0)
                .filter(([order]) => order === 'engine')
                .map(([, name, { url, at, language }]) =>
                    url === undefined ? name : [name, url, at, language]
                );

        /** What Android says of the film it was asked last. */
        function report(more: Partial<PhoneVideoReport>): void {
            const said: PhoneVideoReport = {
                film: last.film,
                order: last.order,
                state: 'waiting',
                wanted: true,
                moving: false,
                at: 42,
                duration: 100,
                seekable: true,
                heldFrom: 0,
                heldTo: 0,
                width: 0,
                height: 0,
                sounds: [],
                captions: [],
                ...more,
            };
            window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    detail: { order: 'engine', args: [said] },
                })
            );
        }

        /** The account answers, and what waited for it is done. */
        const answered = () => new Promise((resolve) => setTimeout(resolve));

        it('gives it a film whose sound the page cannot read, where it is wanted', () => {
            const url = `${film}.mkv`;
            const { adapter, fixture, menus, source, video } = open(url, 'dts');

            expect(asked()).toEqual([['open', url, 42, 'fr'], 'play']);
            expect(menus()).toBe('phone');
            expect(video.currentSrc).toBe(url);
            expect(source()).toBeNull();

            report({ unheard: 'MP2', onProcessor: true });
            expect(adapter.state()).toMatchObject({
                unheardSound: 'MP2',
                pictureOnProcessor: true,
            });

            fixture.destroy();
            expect(asked()).toEqual(['close']);
            expect(Object.getOwnPropertyNames(video)).not.toContain(
                'currentTime'
            );
        });

        it('keeps the other films, and every channel, in the page', () => {
            const usual = open(`${film}.mkv`, 'aac');
            expect(asked()).toEqual([]);
            expect(usual.menus()).toBe('native');
            expect(usual.source()).toBe(`${film}.mkv`);

            // A channel after a film of Android's: its connection goes first.
            const { menus, play } = open(`${film}-dts.mkv`, 'dts');
            expect(asked()).toHaveLength(2);
            play('https://example.test/live/1.ts', true);
            expect(asked()).toEqual(['close']);
            expect(menus()).toBe('mpegts');
            expect(mpegTsInstances).toHaveLength(1);
        });

        it('gives it a film the page says it cannot read, once its place is free', async () => {
            const url = `${film}.ts`;
            const { askPlace, issues, menus, startTime } = open(url, 'aac');
            expect(menus()).toBe('mpegts');

            mpegTsInstances[0].emit(
                'error',
                'MediaError',
                'CodecUnsupported',
                {}
            );
            expect(askPlace).toHaveBeenCalledTimes(1);
            expect(asked()).toEqual([]);
            // Where it was, whatever the view says by then.
            startTime.mockReturnValue(0);
            await answered();
            expect(asked()).toEqual([['open', url, 42, 'fr'], 'play']);
            expect(menus()).toBe('phone');
            expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);
        });

        it('opens nothing once closed, whatever the account answers', async () => {
            const { fixture } = open(`${film}.ts`, 'aac');
            mpegTsInstances[0].emit(
                'error',
                'MediaError',
                'CodecUnsupported',
                {}
            );
            fixture.destroy();
            await answered();
            expect(asked()).toEqual([]);
        });

        it('gives it a film the page reads without a sound', () => {
            const url = `${film}.mkv`;
            const { source, video } = open(url, 'aac');
            expect(source()).toBe(url);
            /** What the page still had of it, and Android was asked, by then. */
            const emptied: unknown[] = [];
            jest.spyOn(video, 'load').mockImplementation(() => {
                emptied.push([source(), asked()]);
                // What a load() does to the element.
                video.playbackRate = 1;
            });
            video.playbackRate = 1.5;

            // jsdom lists no sound of it.
            expect(video).toHaveProperty('audioTracks.length', 0);
            video.dispatchEvent(new Event('loadedmetadata'));
            expect(asked()).toEqual([['open', url, 42, 'fr'], 'play']);
            expect(source()).toBeNull();
            // Never two at once: two places, and the sound taken from Android's.
            expect(emptied).toEqual([[null, []]]);
            expect(video.playbackRate).toBe(1.5);
        });

        it.each([
            // On the connection they were read on (`phone.js`).
            [{ sounds: 1, subtitles: 0, address: KEPT }, 'the page'],
            [{ sounds: 0, subtitles: 0 }, 'the page'],
            [{ sounds: 2, subtitles: 0 }, 'Android'],
            [{ sounds: 1, subtitles: 1 }, 'Android'],
            [null, 'the page'],
        ] as [PhoneFilmLanguages | null, string][])(
            'counts the languages of an .mkv before it loads: %j, %s has it',
            async (found, who) => {
                const url = `${film}${found?.sounds}-${found?.subtitles}.mkv`;
                const filmLanguages = jest.fn().mockResolvedValue(found);
                page.AuroraPhone = { tell, player: true, filmLanguages };
                const { source } = open(url, 'aac');
                expect(filmLanguages.mock.calls).toEqual([[url, 12]]);
                expect(source()).toBeNull();
                expect(asked()).toEqual([]);

                await answered();
                const androids = who === 'Android';
                expect(source()).toBe(
                    androids ? null : (found?.address ?? url)
                );
                expect(asked()).toEqual(
                    androids ? [['open', url, 42, 'fr'], 'play'] : []
                );
                expect(filmLanguages).toHaveBeenCalledTimes(1);
            }
        );

        // Hugo, 31 Dec 2026: 12 s without a byte, then the next copy; the app
        // itself waits 30 s, and only then did the page start to count.
        describe.each([
            ['filmLanguages', 'aac'],
            ['filmTracks', 'vorbis'],
        ])(
            'a provider that says nothing before the film loads (%s)',
            (asks, codec) => {
                let url: string;
                let ask: jest.Mock;
                let filmLeft: jest.Mock;
                /** The app's answer to the last question; the film's place. */
                let say: (found: object | null) => void;
                let gone: () => void;

                function opens(another: () => boolean) {
                    url = `${film}.mkv`;
                    ask = jest.fn(
                        () => new Promise((resolve) => (say = resolve))
                    );
                    filmLeft = jest.fn(
                        () => new Promise<void>((resolve) => (gone = resolve))
                    );
                    page.AuroraPhone = {
                        ...{ tell, player: true, filmLeft, [asks]: ask },
                        film: (address: string, sound: string) =>
                            sound === 'vorbis' ? `/film?u=${address}` : address,
                    };
                    const opened = open(url, codec);
                    opened.fixture.componentRef.setInput(
                        'anotherVersion',
                        another
                    );
                    return opened;
                }

                const silence = async () => {
                    say({ silent: true });
                    await answered();
                };

                it('is left once another copy may follow, its place first', async () => {
                    // An episode's are looked for once it is slow to open.
                    const another = jest.fn(() => false);
                    const { issues, source } = opens(another);
                    await silence();
                    // None yet: the same connection is waited for.
                    expect(ask.mock.calls).toEqual([
                        [url, 12],
                        [url, 12],
                    ]);
                    expect(filmLeft).not.toHaveBeenCalled();

                    another.mockReturnValue(true);
                    await silence();
                    expect(filmLeft.mock.calls).toEqual([[url]]);
                    expect(issues).toEqual([]);
                    gone();
                    await answered();
                    expect(issues).toEqual([
                        expect.objectContaining({
                            code: PlaybackDiagnosticCode.NetworkError,
                            sourceUrl: url,
                            stalledSeconds: 12,
                        }),
                    ]);
                    expect(ask).toHaveBeenCalledTimes(2);
                    expect([source(), asked()]).toEqual([null, []]);
                });

                it('is waited for in his pocket, and plays once it speaks', async () => {
                    const hidden = jest
                        .spyOn(document, 'hidden', 'get')
                        .mockReturnValue(true);
                    try {
                        const { issues, source } = opens(() => true);
                        await silence();
                        await silence();
                        say(null);
                        await answered();
                        expect(ask).toHaveBeenCalledTimes(3);
                        expect(filmLeft).not.toHaveBeenCalled();
                        expect(issues).toEqual([]);
                        expect(source()).toBe(
                            codec === 'vorbis' ? `/film?u=${url}` : url
                        );
                    } finally {
                        hidden.mockRestore();
                    }
                });

                // DEFAUT-TELEPHONE-FILM-MUET-FERME-GARDE-PLACE-F8: 30 s more.
                it('gives its place back when he leaves it, and says nothing of it', async () => {
                    const { issues, play } = opens(() => true);
                    // Opened again at once, it goes on with its connection.
                    play(url, false);
                    await answered();
                    expect(ask).toHaveBeenCalledTimes(2);
                    expect(filmLeft).not.toHaveBeenCalled();

                    const late = say;
                    play(`${film}.mp4`, false);
                    late({ silent: true });
                    await answered();
                    expect(filmLeft.mock.calls).toEqual([[url]]);
                    expect(issues).toEqual([]);
                });

                it('gives its place back with its player, unless another goes on with it', async () => {
                    const { fixture } = opens(() => true);
                    fixture.destroy();
                    const next = open(url, codec);
                    await answered();
                    expect(ask).toHaveBeenCalledTimes(2);
                    expect(filmLeft).not.toHaveBeenCalled();

                    next.fixture.destroy();
                    await answered();
                    expect(filmLeft.mock.calls).toEqual([[url]]);
                });

                it('keeps nothing to give back once its provider answered', async () => {
                    const { fixture } = opens(() => true);
                    say(null);
                    await answered();
                    fixture.destroy();
                    await answered();
                    expect(filmLeft).not.toHaveBeenCalled();
                });
            }
        );

        it.each(['alone', 'with the PC’s relay'])(
            'takes a film back that Android cannot open, at its second (the page %s)',
            async (how) => {
                const relayed = how !== 'alone';
                if (relayed) {
                    Object.assign(window.electron, {
                        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
                        openAudioRelay: jest.fn().mockResolvedValue({
                            ok: true,
                            token: 'tok',
                            url: RELAY,
                        }),
                    });
                }
                const url = `${film}.mkv`;
                const { issues, source, startTime, video } = open(url, 'dts');
                report({});
                startTime.mockReturnValue(0);
                asked();

                report({
                    state: 'failed',
                    error: { code: 4, message: 'picture' },
                });
                await answered();
                expect(asked()).toEqual(['close']);
                expect(issues).toEqual([]);
                if (relayed) {
                    expect(source()).toBe(`${RELAY}?start=42&near=1`);
                    return;
                }
                expect(source()).toBe(url);
                video.dispatchEvent(new Event('loadedmetadata'));
                expect(video.currentTime).toBe(42);
            }
        );

        it('says its connection closed long ago, before « Lecture » moves it', () => {
            const { fixture, video } = open(`${film}.mkv`, 'dts');
            const closed: Array<PlaybackDiagnosticCode | undefined> = [];
            // Where the view above hears it (`WebPlayerCutRestart.wanted`).
            fixture.nativeElement.addEventListener(
                FILM_WANTED,
                (event: Event) =>
                    closed.push(
                        (event as CustomEvent<FilmWanted>).detail.closed?.code
                    )
            );
            const wanted = () => wantFilm(video, () => undefined);
            report({ state: 'ready', moving: true });
            wanted();
            report({ state: 'ready', wanted: false, resting: true });
            wanted();
            report({ state: 'ready', moving: true, resting: false });
            wanted();
            expect(closed).toEqual([
                undefined,
                PlaybackDiagnosticCode.NetworkError,
                undefined,
            ]);
        });

        it('says a film of Android’s that was cut', () => {
            const { issues } = open(`${film}.mkv`, 'dts');
            report({
                state: 'failed',
                error: { code: 2, message: 'connection' },
            });
            expect(issues.map(({ code }) => code)).toEqual([
                PlaybackDiagnosticCode.NetworkError,
            ]);
        });

        /** Android gave it back: the app reads it for the page (`/film`). */
        describe('a film whose sounds the app says before it loads', () => {
            const TWO: AudioRelayFilmTracks = {
                audioTracks: [
                    { index: 0, language: 'eng', title: '' },
                    { index: 1, language: 'fre', title: '' },
                ],
            };
            const read = (url: string, sound = 0) =>
                `/film?u=${url}${sound > 0 ? `&sound=${sound}` : ''}`;
            let filmTracks: jest.Mock;
            /** The app's answer to the last film asked. */
            let say: (tracks: AudioRelayFilmTracks | null) => void;

            beforeEach(() => {
                filmTracks = jest.fn(
                    () => new Promise((resolve) => (say = resolve))
                );
                page.AuroraPhone = {
                    tell,
                    player: true,
                    film: (url: string, codec: string, sound: number) =>
                        codec === 'vorbis' ? read(url, sound) : url,
                    filmTracks,
                };
                // As in the phone's browser; jsdom has a list, empty.
                Object.defineProperty(
                    HTMLVideoElement.prototype,
                    'audioTracks',
                    { configurable: true, value: undefined }
                );
            });

            afterEach(() => {
                delete (HTMLVideoElement.prototype as { audioTracks?: unknown })
                    .audioTracks;
            });

            it('starts it in the language of the settings, and lists the others', async () => {
                const url = `${film}.mkv`;
                const { adapter, menus, source, video } = open(url, 'vorbis');
                expect(filmTracks.mock.calls).toEqual([[url, 12]]);
                expect(source()).toBeNull();
                expect(video.play).not.toHaveBeenCalled();

                say(TWO);
                await answered();
                expect(source()).toBe(read(url, 1));
                expect(video.play).toHaveBeenCalledTimes(1);
                expect(menus()).toBe('native');
                expect(adapter.state().audioTracks).toMatchObject([
                    { id: 0, selected: false },
                    { id: 1, selected: true },
                ]);
                expect(asked()).toEqual([]);
            });

            it.each(['paused', 'playing'])(
                'gives another sound at the same second, at the same speed, %s as it was',
                async (how) => {
                    const url = `${film}.mkv`;
                    const { adapter, source, startTime, video } = open(
                        url,
                        'vorbis'
                    );
                    say(TWO);
                    await answered();
                    // What a load() does to the element.
                    jest.spyOn(video, 'load').mockImplementation(() => {
                        video.currentTime = 0;
                        video.playbackRate = 1;
                    });
                    const pause = jest
                        .spyOn(video, 'pause')
                        .mockImplementation(() => undefined);
                    const play = jest.mocked(video.play).mockClear();
                    const paused = how === 'paused';
                    Object.defineProperty(video, 'paused', { value: paused });
                    video.currentTime = 61;
                    video.playbackRate = 1.5;

                    adapter.commands.setAudioTrack(0);
                    expect(source()).toBe(read(url));
                    expect(video.currentTime).toBe(61);
                    expect(video.playbackRate).toBe(1.5);
                    expect(pause).toHaveBeenCalledTimes(paused ? 1 : 0);
                    expect(play).toHaveBeenCalledTimes(paused ? 0 : 1);
                    expect(adapter.state().audioTracks).toMatchObject([
                        { id: 0, selected: true },
                        { id: 1, selected: false },
                    ]);
                    // Said once: the app is not asked again.
                    expect(filmTracks).toHaveBeenCalledTimes(1);

                    // Nor does the resume point of its opening take it back.
                    startTime.mockReturnValue(0);
                    video.currentTime = 0;
                    video.dispatchEvent(new Event('loadedmetadata'));
                    expect(video.currentTime).toBe(61);
                }
            );

            it('puts its subtitles on the element, and says when none can be shown', async () => {
                const picture = {
                    ...{ id: 7, planeWidth: 720, planeHeight: 576 },
                    ...{ x: 100, y: 500, width: 8, height: 2 },
                };
                const answers: AudioRelaySubtitlesUpdate[] = [
                    {
                        tracks: [
                            {
                                index: 1,
                                language: 'fre',
                                title: '',
                                picture: 'dvd',
                            },
                        ],
                        cues: [
                            {
                                track: 1,
                                startSeconds: 41,
                                endSeconds: 44,
                                text: '',
                                picture,
                            },
                        ],
                        next: 1,
                    },
                    {
                        tracks: [],
                        pictureSubtitlesOnly: true,
                        cues: [],
                        next: 0,
                    },
                ];
                const filmSubtitles = jest.fn(async () => answers.shift());
                Object.assign(page.AuroraPhone as object, { filmSubtitles });
                const runtime = globalThis as { VTTCue?: unknown };
                runtime.VTTCue = class {
                    constructor(
                        readonly startTime: number,
                        readonly endTime: number
                    ) {}
                };
                try {
                    const url = `${film}.mkv`;
                    const { adapter, play, video } = open(url, 'vorbis');
                    const addCue = jest.fn<void, [VTTCue]>();
                    const addTextTrack = jest.fn(
                        (_kind: string, _label: string, language: string) => ({
                            ...{ kind: 'subtitles', label: '', language },
                            ...{ mode: 'disabled', addCue },
                            removeCue: jest.fn(),
                        })
                    );
                    Object.defineProperty(video, 'addTextTrack', {
                        value: addTextTrack,
                    });
                    say(TWO);
                    await answered();
                    expect(filmSubtitles.mock.calls).toEqual([[url, 0]]);
                    expect(addTextTrack.mock.calls).toEqual([
                        ['subtitles', expect.any(String), 'fr'],
                    ]);
                    const [cue] = addCue.mock.calls[0];
                    // The film's own seconds are the element's.
                    expect(cue).toMatchObject({ startTime: 41, endTime: 44 });
                    expect(pictureOfCue(cue)).toEqual({
                        ...picture,
                        url: '/film/subtitle/7.png',
                    });
                    expect(adapter.state().filmSubtitles).toBeNull();

                    const next = `${film}-next.mkv`;
                    play(next, false);
                    say(TWO);
                    await answered();
                    expect(filmSubtitles).toHaveBeenLastCalledWith(next, 0);
                    expect(adapter.state().filmSubtitles).toBe('pictures');
                } finally {
                    delete runtime.VTTCue;
                }
            });

            it.each<[string, (() => Promise<unknown>) | undefined]>([
                ['by an app from before', undefined],
                ['whose sounds it could not read', async () => null],
                [
                    'whose answer is lost',
                    () => Promise.reject(new Error('lost')),
                ],
                [
                    'of a single sound',
                    async () => ({ audioTracks: TWO.audioTracks.slice(0, 1) }),
                ],
            ])('loads as it is, without a menu, a film %s', async (_, said) => {
                Object.assign(page.AuroraPhone as object, { filmTracks: said });
                const url = `${film}.mkv`;
                const { adapter, source } = open(url, 'vorbis');
                await answered();
                expect(source()).toBe(read(url));
                expect(adapter.state().audioTracks).toEqual([]);
            });

            it('loads nothing for an answer that comes once another film is chosen, or none', async () => {
                const { fixture, play, source } = open(`${film}.mkv`, 'vorbis');
                const late = say;
                const next = `${film}-next.mkv`;
                play(next, false);
                late(TWO);
                await answered();
                expect(source()).toBeNull();
                say(null);
                await answered();
                expect(source()).toBe(read(next));

                play(`${film}-last.mkv`, false);
                fixture.destroy();
                say(TWO);
                await answered();
                expect(source()).toBeNull();
            });
        });
    });
});
