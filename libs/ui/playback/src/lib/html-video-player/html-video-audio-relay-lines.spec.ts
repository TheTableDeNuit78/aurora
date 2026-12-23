import type {
    AudioRelayOpenResult,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import { WebVideoNativeTextTracks } from '../web-video-support/web-video-native-text-tracks';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import { loadElement } from './html-video-audio-relay-element';
import { AUDIO_RELAY_JUMP_SETTLE_MS as SETTLE } from './html-video-audio-relay-jumps';
import { forgetSoundlessFilms } from './html-video-audio-relay-sound';
import { FakeTextTrackList } from './html-video-player-controls.spec-fixtures';

/**
 * 3R-SOUS-TITRES-DEUX-A-LA-FOIS-APRES-SAUT-F5 (the 4th window, 12 Dec 2026
 * at 22:11): « Bonjour 17 » and « Bonjour 27 » drawn at once, just after a
 * +5 s jump of a relayed film. No subtitle line may stay drawn across a
 * load() of the relay. The tracks here draw as Chromium's do — Electron
 * 43.8.7's `cue_timeline.cc` and `text_track.cc`.
 */

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const RELAY = 'http://127.0.0.1:50123/audio-relay/abc';

class FakeVTTCue {
    constructor(
        public startTime: number,
        public endTime: number,
        public text: string
    ) {}
}

/** What the picture shows, and the element's second (null: empty). */
interface FakeScreen {
    seconds: number | null;
    readonly boxes: Set<FakeVTTCue>;
}

/**
 * A track whose boxes live as Chromium's: one goes when its line ends, is
 * taken off while it is active, or when its track is hidden — never by a
 * load(), which only forgets that the line was active.
 */
class DrawnTrack {
    readonly kind = 'subtitles';
    private readonly cues = new Set<FakeVTTCue>();
    private active = new Set<FakeVTTCue>();
    private shownMode: TextTrackMode = 'hidden';

    constructor(
        readonly label: string,
        readonly language: string,
        private readonly screen: FakeScreen
    ) {}

    get mode(): TextTrackMode {
        return this.shownMode;
    }

    set mode(mode: TextTrackMode) {
        if (mode !== 'showing')
            for (const cue of this.cues) this.screen.boxes.delete(cue);
        this.shownMode = mode;
        this.timeMarchesOn();
    }

    addCue(cue: FakeVTTCue): void {
        this.cues.add(cue);
        this.timeMarchesOn();
    }

    removeCue(cue: FakeVTTCue): void {
        this.cues.delete(cue);
        if (this.active.delete(cue)) this.screen.boxes.delete(cue);
        this.timeMarchesOn();
    }

    /** load(): the ready state goes back to nothing. */
    emptied(): void {
        this.active.clear();
    }

    timeMarchesOn(): void {
        const { seconds, boxes } = this.screen;
        const now = new Set(
            Array.from(this.cues).filter(
                (cue) =>
                    seconds !== null &&
                    cue.startTime <= seconds &&
                    seconds < cue.endTime
            )
        );
        for (const cue of this.active) if (!now.has(cue)) boxes.delete(cue);
        this.active = now;
        if (this.shownMode !== 'showing') return;
        for (const cue of now) boxes.add(cue);
    }
}

/** A film's element whose lines draw as Chromium's. */
function createScreen() {
    const video = document.createElement('video');
    const screen: FakeScreen = { seconds: 0, boxes: new Set() };
    const tracks: DrawnTrack[] = [];
    const list = new FakeTextTrackList();
    const addTrack = (
        _kind: string,
        label: string,
        language = ''
    ): DrawnTrack => {
        const track = new DrawnTrack(label, language, screen);
        tracks.push(track);
        list.add(track as unknown as TextTrack);
        return track;
    };
    Object.defineProperties(video, {
        audioTracks: { configurable: true, value: { length: 0 } },
        duration: { configurable: true, value: 5400 },
        paused: { configurable: true, value: false },
        currentTime: {
            configurable: true,
            get: () => screen.seconds ?? 0,
            set: () => undefined,
        },
        textTracks: { configurable: true, value: list.asTextTrackList() },
        addTextTrack: { configurable: true, value: addTrack },
    });
    video.load = jest.fn(() => {
        screen.seconds = null;
        for (const track of tracks) track.emptied();
    });
    return {
        video,
        tracks,
        list,
        addTrack,
        /** The element plays at this second. */
        playAt: (seconds: number) => {
            screen.seconds = seconds;
            for (const track of tracks) track.timeMarchesOn();
        },
        drawn: () => Array.from(screen.boxes, (cue) => cue.text),
    };
}

const flush = async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

/** « Bonjour N » from second N to N + 1.5, every other second. */
const BONJOUR: AudioRelaySubtitlesUpdate = {
    tracks: [{ index: 0, language: 'fre', title: '' }],
    cues: [11, 13, 15, 17, 19, 21, 23, 25, 27, 29].map((n) => ({
        track: 0,
        startSeconds: n,
        endSeconds: n + 1.5,
        text: `Bonjour ${n}`,
    })),
    next: 10,
};

function watchFilm() {
    const made = createScreen();
    const bridge = {
        openAudioRelay: jest.fn().mockResolvedValue({
            ok: true,
            token: 'abc',
            url: RELAY,
        } satisfies AudioRelayOpenResult),
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
        readAudioRelaySubtitles: jest
            .fn<Promise<AudioRelaySubtitlesUpdate | null>, [string, number]>()
            .mockResolvedValue(BONJOUR),
    } satisfies AudioRelayBridge;
    const relay = new HtmlVideoAudioRelay({
        video: made.video,
        getStartTime: () => 0,
        onChange: jest.fn(),
        play: jest.fn(),
        bridge: () => bridge,
        warn: jest.fn(),
    });
    relay.attach();
    relay.watch({ url: FILM });
    const takeFilm = async () => {
        made.video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        expect(relay.isActive).toBe(true);
    };
    return { ...made, relay, takeFilm };
}

describe('HtmlVideoAudioRelay lines drawn across a load', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
    });

    afterEach(() => {
        jest.useRealTimers();
        forgetSoundlessFilms();
        delete (globalThis as { VTTCue?: unknown }).VTTCue;
    });

    it('draws one line after a +5 s jump, never the one that passed under the old time', async () => {
        const { relay, takeFilm, tracks, playAt, drawn } = watchFilm();
        await takeFilm();
        tracks[0].mode = 'showing';
        playAt(11.7);
        expect(drawn()).toEqual(['Bonjour 11']);

        // The lines move to the jump's clock while the element still holds
        // 11.7 s: « Bonjour 27 », now from 10.3 to 11.8 s, passes there.
        relay.seek(16.7);
        expect(drawn()).toEqual([]);
        expect(tracks[0].mode).toBe('showing');
        playAt(0.5);
        expect(drawn()).toEqual(['Bonjour 17']);
        playAt(10.5);
        expect(drawn()).toEqual(['Bonjour 27']);
        playAt(12);
        expect(drawn()).toEqual([]);
        relay.destroy();
    });

    type Watched = ReturnType<typeof watchFilm>;
    const loads: Array<[string, (film: Watched) => void]> = [
        ['a jump', ({ relay }) => relay.seek(72)],
        [
            "a burst's second jump, which empties the element",
            ({ relay, playAt, drawn }) => {
                relay.seek(72);
                playAt(50);
                expect(drawn()).toEqual(['From a file']);
                relay.seek(82);
            },
        ],
        [
            'the film given back after a broken relay',
            ({ relay, video }) => {
                video.dispatchEvent(new Event('error'));
                expect(relay.isActive).toBe(false);
            },
        ],
    ];

    it.each(loads)(
        "leaves no line of a loaded file's on the picture across %s",
        async (_name, load) => {
            const film = watchFilm();
            await film.takeFilm();
            const file = film.addTrack('subtitles', 'film.srt');
            file.addCue(new FakeVTTCue(49, 52, 'From a file'));
            file.mode = 'showing';
            film.playAt(50);
            expect(film.drawn()).toEqual(['From a file']);

            load(film);
            expect(film.drawn()).toEqual([]);
            expect(file.mode).toBe('showing');
            film.playAt(0.5);
            expect(film.drawn()).toEqual([]);
            film.playAt(51);
            expect(film.drawn()).toEqual(['From a file']);
            film.relay.destroy();
        }
    );

    it("leaves no line of a loaded file's on the picture when the relay takes the film", async () => {
        const film = watchFilm();
        const file = film.addTrack('subtitles', 'film.srt');
        file.addCue(new FakeVTTCue(49, 52, 'From a file'));
        file.mode = 'showing';
        film.playAt(50);

        film.video.dispatchEvent(new Event('loadedmetadata'));
        // Emptied at once, before the relay answers.
        expect(film.video.load).toHaveBeenCalledTimes(1);
        expect(film.drawn()).toEqual([]);
        await flush();
        expect(film.relay.isActive).toBe(true);
        expect(film.drawn()).toEqual([]);
        expect(file.mode).toBe('showing');
        film.relay.destroy();
    });

    it("keeps the menu's and the settings' choice when the tracks say they changed", async () => {
        const film = watchFilm();
        await film.takeFilm();
        const french = film.tracks[0];
        let showCaptions = false;
        const menu = new WebVideoNativeTextTracks({
            video: film.video,
            showCaptions: () => showCaptions,
            refresh: jest.fn(),
        });
        const jump = () => {
            film.relay.seek(16.7);
            // Chromium queues a « change » for the modes put down and back:
            // the menu reads them after the load, not between the two.
            film.list.emit('change');
            jest.advanceTimersByTime(SETTLE);
        };

        // Captions off in the settings, French picked in the menu.
        menu.bind();
        menu.setSubtitleTrack(menu.getSubtitleTracks()[0].id);
        expect(french.mode).toBe('showing');
        jump();
        expect(french.mode).toBe('showing');

        // Captions on in the settings, nothing picked; then off, then on.
        showCaptions = true;
        menu.bind();
        jump();
        expect(french.mode).toBe('showing');
        showCaptions = false;
        menu.refreshInputs();
        jump();
        expect(french.mode).toBe('hidden');
        film.playAt(0.5);
        expect(film.drawn()).toEqual([]);
        showCaptions = true;
        menu.refreshInputs();
        expect(french.mode).toBe('showing');
        // The jump moved its lines while it was hidden: they take their
        // place as Chromium says that it shows (idea 19).
        film.list.emit('change');
        expect(film.drawn()).toEqual(['Bonjour 17']);
        menu.clear();
        film.relay.destroy();
    });

    it('gives each track back its own mode, and loads once', () => {
        const { video, addTrack } = createScreen();
        const modes: TextTrackMode[] = ['showing', 'hidden', 'disabled'];
        const tracks = modes.map((mode, index) => {
            const track = addTrack('subtitles', `${index}`);
            track.mode = mode;
            return track;
        });

        loadElement(video);

        expect(tracks.map(({ mode }) => mode)).toEqual(modes);
        expect(video.load).toHaveBeenCalledTimes(1);
    });

    it('loads an element without a track list', () => {
        const video = document.createElement('video');
        video.load = jest.fn();
        Object.defineProperty(video, 'textTracks', {
            configurable: true,
            value: undefined,
        });

        loadElement(video);

        expect(video.load).toHaveBeenCalledTimes(1);
    });
});
