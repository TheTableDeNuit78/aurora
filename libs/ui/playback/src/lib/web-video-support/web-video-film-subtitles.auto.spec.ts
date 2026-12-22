import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitleTrack,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from '../html-video-player/html-video-audio-relay';
import {
    FakeTextTrackList,
    createVideo,
} from '../html-video-player/html-video-player-controls.spec-fixtures';
import {
    ControlsTitleMemory,
    type TitleChoices,
} from '../player-controls/controls-title-memory';
import { WebVideoControlsAdapter } from '../player-controls/web-video-controls.adapter';
import {
    FILM_SUBTITLES_READ_INTERVAL_MS,
    type FilmSubtitlesRead,
    WebVideoFilmSubtitles,
} from './web-video-film-subtitles';
import {
    playingSoundLanguage,
    preferredFilmSubtitle,
} from './web-video-film-subtitles.auto';
import type { NativeAudioTrackLike } from './web-video-native-audio-tracks';
import { WebVideoSourceControlsBridge } from './web-video-source-controls.bridge';

/**
 * 3R-ST-FILM-PREFERENCE (C291 b — Hugo, 3 Dec 2026 at 01:10: « pareil pour
 * les sous titres »): with « show subtitles » on, the relayed film's track in
 * the interface's language shows by itself — never over a French sound
 * unless forced, never over a track that shows already, once per film.
 */

/** A cue as `new VTTCue()` makes it: the members the code uses. */
class FakeVTTCue implements Pick<VTTCue, 'startTime' | 'endTime' | 'text'> {
    constructor(
        public startTime: number,
        public endTime: number,
        public text: string
    ) {}
}

/** A track as `addTextTrack` makes it: the members the code uses. */
class FakeTextTrack implements Pick<
    TextTrack,
    'kind' | 'label' | 'language' | 'mode' | 'addCue' | 'removeCue'
> {
    /** A runtime that refuses to show it: `mode = 'showing'` throws. */
    refusesShowing = false;
    private current: TextTrackMode = 'hidden';

    constructor(
        readonly kind: TextTrackKind,
        readonly label: string,
        readonly language: string
    ) {}

    get mode(): TextTrackMode {
        return this.current;
    }

    set mode(mode: TextTrackMode) {
        if (mode === 'showing' && this.refusesShowing) {
            throw new DOMException('Refused', 'InvalidStateError');
        }
        this.current = mode;
    }

    addCue(): void {
        // The lines are not this file's: web-video-film-subtitles.spec.ts.
    }

    removeCue(): void {
        // As above.
    }

    /** The element's own type, for the code that takes a real one. */
    asTextTrack(): TextTrack {
        return this as unknown as TextTrack;
    }
}

interface FilmElement {
    readonly video: HTMLVideoElement;
    readonly list: FakeTextTrackList;
    /** Every track `addTextTrack` made, in order. */
    readonly made: FakeTextTrack[];
    /** Every track on the element: the film's and the files'. */
    readonly onElement: FakeTextTrack[];
}

/** A `<video>` that carries text tracks, as Electron's does. */
function filmElement(): FilmElement {
    const video = createVideo({ duration: 7200 });
    const list = new FakeTextTrackList();
    const made: FakeTextTrack[] = [];
    const onElement: FakeTextTrack[] = [];
    const addTextTrack: HTMLVideoElement['addTextTrack'] = (
        kind,
        label = '',
        language = ''
    ) => {
        const fake = new FakeTextTrack(kind, label, language);
        made.push(fake);
        onElement.push(fake);
        list.add(fake.asTextTrack());
        return fake.asTextTrack();
    };
    // jsdom plays nothing: the relay's load() has nothing to reach.
    const load: HTMLVideoElement['load'] = () => undefined;
    Object.defineProperties(video, {
        textTracks: { configurable: true, value: list.asTextTrackList() },
        addTextTrack: { configurable: true, value: addTextTrack },
        load: { configurable: true, value: load },
    });
    return { video, list, made, onElement };
}

/** A sound of the element (`video.audioTracks`), playing or not. */
function soundTrack(language: string, enabled = true): NativeAudioTrackLike {
    return { enabled, language, label: '' };
}

/** `video.audioTracks`: the sounds listed; undefined, a host without it. */
function setSounds(
    video: HTMLVideoElement,
    sounds: NativeAudioTrackLike[] | undefined
): void {
    Object.defineProperty(video, 'audioTracks', {
        configurable: true,
        value: sounds,
    });
}

function setReadyState(video: HTMLVideoElement, readyState: number): void {
    Object.defineProperty(video, 'readyState', {
        configurable: true,
        value: readyState,
    });
}

const FRENCH: AudioRelaySubtitleTrack = {
    index: 0,
    language: 'fre',
    title: '',
};
const FRENCH_FORCED: AudioRelaySubtitleTrack = {
    index: 1,
    language: 'fre',
    title: 'Forced',
};
const ENGLISH: AudioRelaySubtitleTrack = {
    index: 2,
    language: 'eng',
    title: 'SDH',
};
const TRACKS: AudioRelaySubtitleTrack[] = [FRENCH, FRENCH_FORCED, ENGLISH];
const LABELS = ['Français', 'Français · Forced', 'Anglais · SDH'];

/** The relay's answer at each read: the film's subtitles, no line. */
function listFeed(tracks: AudioRelaySubtitleTrack[] = TRACKS) {
    return jest.fn<
        ReturnType<FilmSubtitlesRead>,
        Parameters<FilmSubtitlesRead>
    >(async () => ({ tracks, cues: [], next: 0 }));
}

const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** A second later: the relay's next answer is read. */
async function nextRead(): Promise<void> {
    jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
    await flush();
}

/** The film's three tracks, in the relay's order. */
function threeTracks(element: FilmElement) {
    expect(element.made.map((track) => track.label)).toEqual(LABELS);
    const [french, frenchForced, english] = element.made;
    if (!french || !frenchForced || !english) {
        throw new Error('The film tracks were not made');
    }
    return { french, frenchForced, english };
}

const pageLang = document.documentElement.lang;

function setUpPage(): void {
    jest.useFakeTimers();
    document.documentElement.lang = 'fr';
    (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
}

function tearDownPage(): void {
    jest.useRealTimers();
    document.documentElement.lang = pageLang;
    delete (globalThis as { VTTCue?: unknown }).VTTCue;
}

describe('WebVideoFilmSubtitles: « show subtitles » shows the film track of the interface language (3R-ST-FILM-PREFERENCE)', () => {
    let element: FilmElement;
    let setting: boolean;
    let warn: jest.Mock<void, unknown[]>;
    let film: WebVideoFilmSubtitles;

    beforeEach(() => {
        setUpPage();
        element = filmElement();
        setting = true;
        warn = jest.fn<void, unknown[]>();
        film = new WebVideoFilmSubtitles({
            video: element.video,
            warn,
            showCaptions: () => setting,
        });
    });

    afterEach(() => {
        film.stop(true);
        tearDownPage();
    });

    /** The tracks of the element that show, the film's and the files'. */
    function tracksShowing(): FakeTextTrack[] {
        return element.onElement.filter((track) => track.mode === 'showing');
    }

    /** A relay of the film starts and lists its subtitles. */
    async function relayFilm(read = listFeed()) {
        film.start(`tok-${read.mock.calls.length}`, 0, read);
        await flush();
        return read;
    }

    it('A. setting on, an English sound: the French track not forced shows, alone', async () => {
        setSounds(element.video, [soundTrack('eng')]);
        await relayFilm();
        const { french, frenchForced, english } = threeTracks(element);

        expect(french.mode).toBe('showing');
        expect(frenchForced.mode).toBe('hidden');
        expect(english.mode).toBe('hidden');
        expect(film.hasShowingTrack()).toBe(true);
        expect(warn).not.toHaveBeenCalled();
    });

    it('B. setting on, a French sound: only the forced French track shows', async () => {
        setSounds(element.video, [soundTrack('eng', false), soundTrack('fre')]);
        await relayFilm();
        const { french, frenchForced } = threeTracks(element);

        expect(frenchForced.mode).toBe('showing');
        expect(french.mode).toBe('hidden');
    });

    it('B. setting on, a French sound and no forced track: no track shows', async () => {
        setSounds(element.video, [soundTrack('fre')]);
        await relayFilm(listFeed([FRENCH, ENGLISH]));

        expect(element.made.map((track) => track.label)).toEqual([
            'Français',
            'Anglais · SDH',
        ]);
        expect(tracksShowing()).toEqual([]);
    });

    it('C. setting off, an English sound: no track shows, and turning it on later waits for the next film', async () => {
        setting = false;
        setSounds(element.video, [soundTrack('eng')]);
        const read = await relayFilm();
        expect(tracksShowing()).toEqual([]);

        // On after the list: nothing in the middle of the film.
        setting = true;
        for (let i = 0; i < 3; i += 1) await nextRead();
        expect(read).toHaveBeenCalledTimes(4);
        expect(tracksShowing()).toEqual([]);

        // The next film (the relay's reset) is chosen for.
        film.stop(true);
        await relayFilm();
        const { french } = threeTracks(element);
        expect(tracksShowing()).toEqual([french]);
    });

    it('E. the list read again (5 more reads, a jump) shows nothing again once Hugo cut it', async () => {
        setSounds(element.video, [soundTrack('eng')]);
        const read = await relayFilm();
        const { french } = threeTracks(element);
        expect(french.mode).toBe('showing');

        // Hugo cut it.
        french.mode = 'hidden';
        for (let i = 0; i < 5; i += 1) await nextRead();
        film.setOffset(60);
        await nextRead();

        expect(read).toHaveBeenCalledTimes(7);
        expect(french.mode).toBe('hidden');
        expect(tracksShowing()).toEqual([]);
    });

    it('F. the same film relayed again: the track shown at the stop shows again, a track cut stays cut; another film is chosen for again', async () => {
        setSounds(element.video, [soundTrack('eng')]);
        await relayFilm();
        const { french, frenchForced, english } = threeTracks(element);
        expect(french.mode).toBe('showing');

        // The relay broke (stop, the film kept), then is asked again.
        film.stop();
        expect(french.mode).toBe('disabled');
        await relayFilm();
        expect(element.made).toHaveLength(3);
        expect(french.mode).toBe('showing');
        expect(frenchForced.mode).toBe('hidden');
        expect(english.mode).toBe('hidden');

        // Hugo cut it, the relay breaks and comes back: still cut.
        french.mode = 'hidden';
        film.stop();
        await relayFilm();
        expect(tracksShowing()).toEqual([]);

        // A track Hugo picked comes back too: the English one.
        english.mode = 'showing';
        film.stop();
        await relayFilm();
        expect(tracksShowing()).toEqual([english]);

        // Another film (the relay's reset): the rule A plays again.
        english.mode = 'hidden';
        film.stop(true);
        await relayFilm();
        expect(element.made).toHaveLength(3);
        expect(french.mode).toBe('showing');
        expect(tracksShowing()).toEqual([french]);
    });

    describe('the line ⚙ chose before the relay (3R-TEL-SOUS-TITRES-EMBLEE-F5)', () => {
        beforeEach(() => setSounds(element.video, [soundTrack('eng')]));

        it("shows at the first list, alone, instead of the setting's choice", async () => {
            film.want(2);
            await relayFilm();
            const { english } = threeTracks(element);
            expect(tracksShowing()).toEqual([english]);
            expect(film.hasShowingTrack()).toBe(true);
        });

        it('shows with the setting off too: it was chosen', async () => {
            setting = false;
            film.want(0);
            await relayFilm();
            const { french } = threeTracks(element);
            expect(tracksShowing()).toEqual([french]);
        });

        it('a line the relay did not list, or one forgotten: the setting chooses as before', async () => {
            film.want(9);
            await relayFilm();
            const { french } = threeTracks(element);
            expect(tracksShowing()).toEqual([french]);

            film.stop(true);
            film.want(2);
            film.want(null);
            await relayFilm();
            expect(tracksShowing()).toEqual([french]);
        });

        it('is used once: the same film relayed again keeps what showed at its stop', async () => {
            film.want(2);
            await relayFilm();
            const { english } = threeTracks(element);
            // Hugo cut it; the relay breaks and comes back: still cut.
            english.mode = 'hidden';
            film.stop();
            await relayFilm();
            expect(tracksShowing()).toEqual([]);
        });

        it("is forgotten at the film's end, before any list", async () => {
            film.want(2);
            film.stop(true);
            await relayFilm();
            const { french } = threeTracks(element);
            expect(tracksShowing()).toEqual([french]);
        });

        it('the sound known only after the list: the line chosen, then cut, stays cut — the setting never comes after it', async () => {
            setSounds(element.video, []);
            setReadyState(element.video, 0);
            film.want(2);
            await relayFilm();
            const { english } = threeTracks(element);
            expect(tracksShowing()).toEqual([english]);

            english.mode = 'hidden';
            setSounds(element.video, [soundTrack('eng')]);
            await nextRead();
            expect(tracksShowing()).toEqual([]);
        });

        it('the same film relayed again with another line chosen: only that one shows, not the one shown at the stop', async () => {
            await relayFilm();
            const { french, english } = threeTracks(element);
            expect(tracksShowing()).toEqual([french]);

            film.stop();
            film.want(2);
            await relayFilm();
            expect(tracksShowing()).toEqual([english]);
        });
    });

    it('F. a relay stopped before its list keeps what showed at the stop before it', async () => {
        setSounds(element.video, [soundTrack('eng')]);
        await relayFilm();
        const { french } = threeTracks(element);
        film.stop();

        // Stopped again before its first answer.
        let answer: (update: AudioRelaySubtitlesUpdate | null) => void = () =>
            undefined;
        film.start(
            'tok-slow',
            0,
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                })
        );
        film.stop();
        answer({ tracks: TRACKS, cues: [], next: 0 });
        await flush();
        expect(tracksShowing()).toEqual([]);

        await relayFilm();
        expect(tracksShowing()).toEqual([french]);
    });

    it('G. no `audioTracks` (the sound unknown): only the forced French track shows', async () => {
        setSounds(element.video, undefined);
        await relayFilm();
        const { french, frenchForced } = threeTracks(element);

        expect(frenchForced.mode).toBe('showing');
        expect(french.mode).toBe('hidden');
    });

    it('G. `audioTracks` that throws, or a sound without a language: only the forced track', async () => {
        Object.defineProperty(element.video, 'audioTracks', {
            configurable: true,
            get: () => {
                throw new Error('Not readable');
            },
        });
        await relayFilm();
        expect(tracksShowing()).toEqual([threeTracks(element).frenchForced]);

        film.stop(true);
        setSounds(element.video, [soundTrack('und')]);
        await relayFilm();
        expect(tracksShowing()).toEqual([threeTracks(element).frenchForced]);
    });

    it('H. a file loaded by hand that shows before the list: nothing of the film shows', async () => {
        const external = new FakeTextTrack('subtitles', 'movie.srt', '');
        external.mode = 'showing';
        element.onElement.push(external);
        element.list.add(external.asTextTrack());
        setSounds(element.video, [soundTrack('eng')]);

        await relayFilm();

        expect(element.made).toHaveLength(3);
        expect(tracksShowing()).toEqual([external]);
    });

    it("waits for the relay's sound: chosen at the first read that knows it, once", async () => {
        // The relay's load() emptied the sounds; its metadata not read yet.
        setSounds(element.video, []);
        setReadyState(element.video, 0);
        const read = await relayFilm();
        expect(tracksShowing()).toEqual([]);
        await nextRead();
        expect(tracksShowing()).toEqual([]);

        // The relay's fMP4 lists its sounds, the English one playing.
        setSounds(element.video, [soundTrack('eng'), soundTrack('fre', false)]);
        setReadyState(element.video, 1);
        await nextRead();
        const { french } = threeTracks(element);
        expect(tracksShowing()).toEqual([french]);

        french.mode = 'hidden';
        for (let i = 0; i < 3; i += 1) await nextRead();
        expect(read).toHaveBeenCalledTimes(6);
        expect(tracksShowing()).toEqual([]);
    });

    it('waits for the sound, but a track Hugo shows meanwhile wins', async () => {
        setSounds(element.video, []);
        setReadyState(element.video, 0);
        await relayFilm();
        const { english } = threeTracks(element);
        english.mode = 'showing';

        setSounds(element.video, [soundTrack('eng')]);
        setReadyState(element.video, 1);
        await nextRead();

        expect(tracksShowing()).toEqual([english]);
    });

    it('its metadata read and still no sound playing: the sound is unknown, only the forced track', async () => {
        setSounds(element.video, []);
        setReadyState(element.video, 1);
        await relayFilm();

        expect(tracksShowing()).toEqual([threeTracks(element).frenchForced]);
    });

    it('a relay stopped while it waits for the sound shows nothing; the same film relayed again chooses then', async () => {
        setSounds(element.video, []);
        setReadyState(element.video, 0);
        await relayFilm();
        film.stop();
        setSounds(element.video, [soundTrack('eng')]);
        await nextRead();
        expect(tracksShowing()).toEqual([]);

        await relayFilm();
        expect(tracksShowing()).toEqual([threeTracks(element).french]);
    });

    it('no track in the interface language: none shows', async () => {
        setSounds(element.video, [soundTrack('ger')]);
        await relayFilm(listFeed([ENGLISH]));

        expect(element.made).toHaveLength(1);
        expect(tracksShowing()).toEqual([]);
    });

    it('a runtime that refuses `showing`: one warning, the lines and reads go on', async () => {
        setSounds(element.video, [soundTrack('eng')]);
        const original = element.video.addTextTrack;
        Object.defineProperty(element.video, 'addTextTrack', {
            configurable: true,
            value: (kind: TextTrackKind, label?: string, language?: string) => {
                const track = original(kind, label, language);
                const fake = element.made[element.made.length - 1];
                if (fake) fake.refusesShowing = true;
                return track;
            },
        });

        const read = await relayFilm();
        for (let i = 0; i < 3; i += 1) await nextRead();

        expect(element.made).toHaveLength(3);
        expect(tracksShowing()).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            'A film subtitle could not be shown',
            expect.any(DOMException)
        );
        expect(read).toHaveBeenCalledTimes(4);
        expect(film.listedCount()).toBe(3);
    });

    it('the player closed before the list: nothing shows', async () => {
        setSounds(element.video, [soundTrack('eng')]);
        let answer: (update: AudioRelaySubtitlesUpdate | null) => void = () =>
            undefined;
        film.start(
            'tok',
            0,
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                })
        );
        film.stop(true);
        answer({ tracks: TRACKS, cues: [], next: 0 });
        await flush();

        expect(element.made).toHaveLength(0);
        expect(tracksShowing()).toEqual([]);
    });
});

describe('preferredFilmSubtitle and playingSoundLanguage (3R-ST-FILM-PREFERENCE)', () => {
    function track(label: string, language: string): TextTrack {
        return new FakeTextTrack('subtitles', label, language).asTextTrack();
    }

    it.each([
        ['Français · Forced'],
        ['Français · forcé'],
        ['Français · FORCÉS'],
        ['Français · Forcés (panneaux)'],
    ])('« %s » is a forced track', (label) => {
        const forced = track(label, 'fr');
        const full = track('Français', 'fr');
        expect(preferredFilmSubtitle([full, forced], 'fr', 'fr')).toBe(forced);
        expect(preferredFilmSubtitle([forced, full], 'fr', 'en')).toBe(full);
    });

    it('takes a region as its language, and a forced track when it is the only one', () => {
        const quebec = track('Français (Canada) · Forced', 'fr-CA');
        expect(preferredFilmSubtitle([quebec], 'fr', 'en')).toBe(quebec);
        expect(preferredFilmSubtitle([quebec], 'fr-FR', 'fr-CA')).toBe(quebec);
        expect(
            preferredFilmSubtitle([track('Anglais', 'en')], 'fr', 'en')
        ).toBe(undefined);
        expect(preferredFilmSubtitle([quebec], '', 'en')).toBe(undefined);
    });

    it('reads the first enabled sound, null while none is listed before the metadata', () => {
        const video = createVideo();
        setSounds(video, [soundTrack('eng', false), soundTrack('fre')]);
        expect(playingSoundLanguage(video)).toBe('fr');
        setSounds(video, []);
        setReadyState(video, 0);
        expect(playingSoundLanguage(video)).toBeNull();
        setReadyState(video, 1);
        expect(playingSoundLanguage(video)).toBe('');
        setSounds(video, undefined);
        setReadyState(video, 0);
        expect(playingSoundLanguage(video)).toBe('');
    });
});

const FILM_URL = 'http://panel.example/movie/u/p/42.mkv';

/** The main process's relay through the bridge: the film's three tracks. */
function createRelayBridge() {
    let opened = 0;
    return {
        openAudioRelay: jest.fn<
            Promise<AudioRelayOpenResult>,
            [AudioRelayOpenPayload]
        >(async () => {
            opened += 1;
            return {
                ok: true,
                token: `relay-${opened}`,
                url: 'http://127.0.0.1:9/relay',
            };
        }),
        closeAudioRelay: jest.fn<Promise<void>, [string]>(
            async () => undefined
        ),
        readAudioRelaySubtitles: jest.fn<
            Promise<AudioRelaySubtitlesUpdate | null>,
            [string, number]
        >(async () => ({ tracks: TRACKS, cues: [], next: 0 })),
    } satisfies AudioRelayBridge;
}

describe('The setting through the relay, the bridge, the adapter and the title memory, wired as html-video-player.component does (3R-ST-FILM-PREFERENCE)', () => {
    let element: FilmElement;
    let adapter: WebVideoControlsAdapter;
    let relay: HtmlVideoAudioRelay;
    let bridge: WebVideoSourceControlsBridge;
    let relayBridge: ReturnType<typeof createRelayBridge>;
    const injectors: EnvironmentInjector[] = [];

    beforeEach(() => {
        setUpPage();
        element = filmElement();
        setSounds(element.video, [soundTrack('eng')]);
        adapter = new WebVideoControlsAdapter();
        relayBridge = createRelayBridge();
        const audioRelay = new HtmlVideoAudioRelay({
            video: element.video,
            getStartTime: () => 0,
            onChange: () => adapter.refresh(),
            play: () => undefined,
            bridge: () => relayBridge,
            // As `html-video-player.component.ts` gives it: the setting on.
            showCaptions: () => true,
        });
        relay = audioRelay;
        bridge = new WebVideoSourceControlsBridge({
            video: element.video,
            adapter,
            isLive: () => false,
            showCaptions: () => true,
            filmSubtitles: {
                state: () => audioRelay.filmSubtitlesState(),
                load: () => audioRelay.relayForSubtitles(),
                setDelay: (seconds) => audioRelay.setFilmSubtitleDelay(seconds),
                isShowing: () => audioRelay.isFilmSubtitleShowing() === true,
                lines: () => audioRelay.filmAudio.subtitleLines(),
                choose: (index) => audioRelay.relayForSubtitles(index),
            },
        });
        bridge.attach();
    });

    afterEach(() => {
        for (const injector of injectors.splice(0)) injector.destroy();
        bridge.destroy();
        relay.destroy();
        tearDownPage();
    });

    /** The title's memory over the adapter, as `PlayerControlsComponent`. */
    function mountTitleMemory(
        preferredSubtitles: string,
        kept: TitleChoices | null = null
    ): void {
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        injector.runInContext(
            () =>
                new ControlsTitleMemory(() => adapter, {
                    sessionKey: signal<string | null>(FILM_URL),
                    store: { read: () => kept, write: () => undefined },
                    preferredLanguages: {
                        audio: signal(''),
                        subtitles: signal(preferredSubtitles),
                    },
                })
        );
        TestBed.tick();
    }

    /** A film played as it is, then « Subtitles of the film » asked. */
    async function playWithFilmSubtitles(url = FILM_URL): Promise<void> {
        relay.watch({ url });
        bridge.setSource({ kind: 'native' });
        adapter.commands.loadFilmSubtitles?.();
        await flush();
        await flush();
    }

    function chosenInMenu(): string[] {
        return adapter
            .state()
            .subtitleTracks.filter((track) => track.selected)
            .map((track) => track.label);
    }

    it('shows « Français » by itself over an English sound, and the menu shows it chosen', async () => {
        await playWithFilmSubtitles();
        const { french, english } = threeTracks(element);

        expect(relay.isActive).toBe(true);
        expect(french.mode).toBe('showing');
        expect(english.mode).toBe('hidden');
        expect(chosenInMenu()).toEqual(['Français']);
        expect(adapter.state().subtitlesEnabled).toBe(true);
    });

    it('D. the subtitle language of the settings (English) comes after the setting and wins over a French sound', async () => {
        setSounds(element.video, [soundTrack('fre')]);
        mountTitleMemory('en');
        await playWithFilmSubtitles();
        const { french, frenchForced, english } = threeTracks(element);
        TestBed.tick();

        expect(english.mode).toBe('showing');
        expect(french.mode).not.toBe('showing');
        expect(frenchForced.mode).not.toBe('showing');
        expect(chosenInMenu()).toEqual(['Anglais · SDH']);
    });

    // 3R-ST-PREFERE-FORCEE (the 1, 4 Dec. 2026 at 10:07): over a sound in
    // the language of the settings, only a forced track of it shows — never
    // the full subtitles of the sound that plays.
    it('D. over an English sound, the full English of the settings stays off: the French of the setting shows', async () => {
        mountTitleMemory('en');
        await playWithFilmSubtitles();
        const { french, english } = threeTracks(element);
        TestBed.tick();

        expect(french.mode).toBe('showing');
        expect(english.mode).not.toBe('showing');
        expect(chosenInMenu()).toEqual(['Français']);
    });

    it('D. the English kept for this title wins the same way; « Off » kept for it too', async () => {
        mountTitleMemory('', { subtitles: 'Anglais · SDH', at: 1 });
        await playWithFilmSubtitles();
        const { french, english } = threeTracks(element);
        TestBed.tick();

        expect(english.mode).toBe('showing');
        expect(french.mode).not.toBe('showing');
    });

    it('D. « Off » kept for this title: no track shows', async () => {
        mountTitleMemory('', { subtitles: '', at: 1 });
        await playWithFilmSubtitles();
        TestBed.tick();

        expect(
            element.onElement.filter((track) => track.mode === 'showing')
        ).toEqual([]);
        expect(adapter.state().subtitlesEnabled).toBe(false);
    });

    it('F. a broken relay asked again on the same film brings « Français » back; another film is chosen for again', async () => {
        relay.attach();
        await playWithFilmSubtitles();
        const { french } = threeTracks(element);
        expect(french.mode).toBe('showing');

        // The relay's stream broke: the film plays as it is again.
        element.video.dispatchEvent(new Event('error'));
        expect(relay.isActive).toBe(false);
        expect(french.mode).toBe('disabled');

        // « Subtitles of the film » again: the same film.
        adapter.commands.loadFilmSubtitles?.();
        await flush();
        await flush();
        expect(relay.isActive).toBe(true);
        expect(element.made).toHaveLength(3);
        expect(french.mode).toBe('showing');

        // Hugo turns them off; another film comes with the same tracks.
        adapter.commands.setSubtitleTrack(-1);
        expect(french.mode).toBe('hidden');
        await playWithFilmSubtitles(`${FILM_URL}?2`);
        expect(element.made).toHaveLength(3);
        expect(french.mode).toBe('showing');
    });

    // 3R-TEL-SOUS-TITRES-EMBLEE-F5 (the e2e, 9 Dec. 2026 at 07:06): the
    // « off » that hid the subtitle shown before the choice hid the chosen
    // one too, once the browser reported the relay's tracks — after the list,
    // where this fake list tells `addtrack` at once.
    it('a line chosen in ⚙ before the relay stays shown when the browser reports the tracks, chosen in the menu; « Off » then holds', async () => {
        relay.watch({ url: FILM_URL });
        bridge.setSource({ kind: 'native' });
        adapter.commands.chooseFilmSubtitle?.(2);
        await flush();
        await flush();
        const { french, english } = threeTracks(element);
        element.list.emit('addtrack');
        element.list.emit('change');

        expect(english.mode).toBe('showing');
        expect(french.mode).toBe('hidden');
        expect(chosenInMenu()).toEqual(['Anglais · SDH']);

        adapter.commands.setSubtitleTrack(-1);
        element.list.emit('change');
        expect(english.mode).toBe('hidden');
        expect(chosenInMenu()).toEqual([]);
    });

    it('the relay refused: nothing of the film is chosen, the « off » holds', async () => {
        relay.watch({ url: FILM_URL });
        bridge.setSource({ kind: 'native' });
        const external = new FakeTextTrack('subtitles', 'movie.srt', '');
        external.mode = 'showing';
        element.onElement.push(external);
        element.list.add(external.asTextTrack());
        relayBridge.openAudioRelay.mockResolvedValueOnce({
            ok: false,
            reason: 'unavailable',
        });
        adapter.commands.chooseFilmSubtitle?.(2);
        await flush();
        await flush();
        element.list.emit('change');

        expect(external.mode).toBe('hidden');
        expect(element.made).toHaveLength(0);
        expect(adapter.state().filmSubtitles).toBe('failed');
    });
});
