import type {
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitleCue,
    AudioRelaySubtitleTrack,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from '../html-video-player/html-video-audio-relay';
import { htmlVideoRelayControls } from '../html-video-player/html-video-player-relay-controls';
import {
    FakeTextTrackList,
    createVideo,
} from '../html-video-player/html-video-player-controls.spec-fixtures';
import {
    DEFAULT_SUBTITLE_STYLE,
    SUBTITLE_DELAY_STEP_SECONDS,
    clampSubtitleDelay,
    persistSubtitleStyle,
} from '../player-controls/subtitle-style';
import {
    WebVideoControlsAdapter,
    type WebVideoControlsOptions,
} from '../player-controls/web-video-controls.adapter';
import type { ExternalSubtitleFile } from './external-subtitle-cues.util';
import {
    FILM_SUBTITLES_READ_INTERVAL_MS,
    type FilmSubtitlesRead,
    WebVideoFilmSubtitles,
} from './web-video-film-subtitles';
import { WebVideoSourceControlsBridge } from './web-video-source-controls.bridge';
import { WebVideoSourceTracks } from './web-video-source-tracks';

/**
 * C291 b (Hugo, 3 Dec 2026 at 01:10 and 01:23): the panel's « Subtitle
 * delay » moves the subtitles inside a film too — one value for the track
 * shown, a loaded file's or the film's.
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
    mode: TextTrackMode = 'hidden';
    /** The cues on the track, in the order they came. */
    readonly placed: FakeVTTCue[] = [];

    constructor(
        readonly kind: TextTrackKind,
        readonly label: string,
        readonly language: string
    ) {}

    addCue(cue: TextTrackCue): void {
        if (!(cue instanceof FakeVTTCue)) {
            throw new TypeError('Not a cue of this test');
        }
        this.placed.push(cue);
    }

    removeCue(cue: TextTrackCue): void {
        const index = cue instanceof FakeVTTCue ? this.placed.indexOf(cue) : -1;
        // As the browser does: a cue not on the track is refused.
        if (index < 0) {
            throw new DOMException('Not on this track', 'NotFoundError');
        }
        this.placed.splice(index, 1);
    }

    /** The element's own type, for the code that takes a real one. */
    asTextTrack(): TextTrack {
        return this as unknown as TextTrack;
    }
}

interface FilmElement {
    readonly video: HTMLVideoElement;
    /** Every track `addTextTrack` made, in order. */
    readonly made: FakeTextTrack[];
    /** The menu sets the mode; the browser then tells the list. */
    readonly turn: (track: FakeTextTrack, mode: TextTrackMode) => void;
}

/** A `<video>` that carries text tracks, as Electron's does. */
function filmElement(): FilmElement {
    const video = createVideo({ duration: 7200 });
    const list = new FakeTextTrackList();
    const made: FakeTextTrack[] = [];
    const addTextTrack: HTMLVideoElement['addTextTrack'] = (
        kind,
        label = '',
        language = ''
    ) => {
        const fake = new FakeTextTrack(kind, label, language);
        made.push(fake);
        const track = fake.asTextTrack();
        list.add(track);
        return track;
    };
    // jsdom plays nothing: the relay's load() has nothing to reach.
    const load: HTMLVideoElement['load'] = () => undefined;
    Object.defineProperties(video, {
        textTracks: { configurable: true, value: list.asTextTrackList() },
        addTextTrack: { configurable: true, value: addTextTrack },
        load: { configurable: true, value: load },
    });
    const turn = (track: FakeTextTrack, mode: TextTrackMode): void => {
        track.mode = mode;
        list.emit('change');
    };
    return { video, made, turn };
}

const FRENCH: AudioRelaySubtitleTrack[] = [
    { index: 0, language: 'fre', title: '' },
];

const SRT_FILE: ExternalSubtitleFile = {
    name: 'movie.srt',
    format: 'srt',
    content: ['1', '00:00:01,000 --> 00:00:03,000', 'Hello', ''].join('\n'),
};

function line(
    startSeconds: number,
    endSeconds: number,
    text: string
): AudioRelaySubtitleCue {
    return { track: 0, startSeconds, endSeconds, text };
}

/** What the relay answers, one read a second: « Français » and its lines. */
function lineFeed() {
    const waiting: AudioRelaySubtitleCue[][] = [];
    let next = 0;
    const read = jest.fn<
        ReturnType<FilmSubtitlesRead>,
        Parameters<FilmSubtitlesRead>
    >(async () => {
        const cues = waiting.shift() ?? [];
        next += cues.length;
        return { tracks: FRENCH, cues, next };
    });
    return {
        read,
        /** Lines the next read answers. */
        send: (...cues: AudioRelaySubtitleCue[]): void => {
            waiting.push(cues);
        },
    };
}

const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** A second later: the relay's next answer is placed. */
async function nextRead(): Promise<void> {
    jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
    await flush();
}

/** The [startTime, endTime] of the cues on the track. */
function times(track: FakeTextTrack | undefined): number[][] {
    return (track?.placed ?? []).map((cue) => [cue.startTime, cue.endTime]);
}

/** The cue of a line: once on the track, never twice, never none. */
function cueOf(track: FakeTextTrack | undefined, text: string): FakeVTTCue {
    const found = (track?.placed ?? []).filter((cue) => cue.text === text);
    expect(found).toHaveLength(1);
    const [cue] = found;
    if (!cue) throw new Error(`No line « ${text} » on the track`);
    return cue;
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

describe('WebVideoFilmSubtitles: the panel subtitle delay (C291 b)', () => {
    let element: FilmElement;
    let film: WebVideoFilmSubtitles;

    beforeEach(() => {
        setUpPage();
        element = filmElement();
        film = new WebVideoFilmSubtitles({ video: element.video });
    });

    afterEach(() => {
        film.stop();
        tearDownPage();
    });

    /** « Français » on the element, the first read's lines on it, shown. */
    async function startFrench(
        offsetSeconds: number,
        first: AudioRelaySubtitleCue[],
        shows = true
    ) {
        const feed = lineFeed();
        feed.send(...first);
        film.start('tok', offsetSeconds, feed.read);
        await flush();
        const french = element.made[0];
        expect(french?.label).toBe('Français');
        if (shows) element.turn(french, 'showing');
        return { feed, french };
    }

    it('1. moves a line already placed: 10 → 12 s at +2 s shows 12 → 14 s', async () => {
        const { french } = await startFrench(0, [line(10, 12, 'Dix')]);
        expect(times(french)).toEqual([[10, 12]]);

        film.setDelay(2);

        const cue = cueOf(french, 'Dix');
        expect(cue.startTime).toBe(12);
        expect(cue.endTime).toBe(14);
        // Placed again, never twice: the line of before left the track.
        expect(times(french)).toEqual([[12, 14]]);
    });

    it('2. places a line read after the delay with it: 20 → 21 s at +2 s shows from 22 s', async () => {
        const { feed, french } = await startFrench(0, [line(10, 12, 'Dix')]);
        film.setDelay(2);
        feed.send(line(20, 21, 'Vingt'));

        await nextRead();

        expect(feed.read).toHaveBeenCalledTimes(2);
        const cue = cueOf(french, 'Vingt');
        expect(cue.startTime).toBe(22);
        expect(cue.endTime).toBe(23);
        expect(cueOf(french, 'Dix').startTime).toBe(12);
    });

    it('3. keeps the delay at a jump: 70 → 72 s, a jump to 60 s, +2 s shows from 12 s', async () => {
        const { feed, french } = await startFrench(0, [
            line(70, 72, 'Soixante-dix'),
        ]);
        film.setDelay(2);
        expect(cueOf(french, 'Soixante-dix').startTime).toBe(72);

        film.setOffset(60);

        const cue = cueOf(french, 'Soixante-dix');
        expect(cue.startTime).toBe(12); // 70 − 60 + 2
        expect(cue.endTime).toBe(14);
        // A line read after the jump: the same delay.
        feed.send(line(75, 76, 'Soixante-quinze'));
        await nextRead();
        expect(cueOf(french, 'Soixante-quinze').startTime).toBe(17);
    });

    // Idea 19: on a film of 30 languages, a held step moved them all (232 ms).
    it('leaves the lines of a track not shown alone, and moves them once, as it shows', async () => {
        const { feed, french } = await startFrench(
            0,
            [line(70, 72, 'Soixante-dix')],
            false
        );
        const moved = jest.spyOn(french, 'removeCue');
        film.setDelay(1);
        film.setDelay(2);
        film.setOffset(60);
        film.setDialogueOnly(true);
        feed.send(line(80, 81, 'Quatre-vingts'));
        await nextRead();
        expect(moved).not.toHaveBeenCalled();
        expect(cueOf(french, 'Soixante-dix').startTime).toBe(70);

        element.turn(french, 'showing');
        const right = [
            [12, 14],
            [22, 23],
        ];
        expect(times(french)).toEqual(right);

        // Shown again with nothing moved meanwhile: left as it is.
        moved.mockClear();
        element.turn(french, 'hidden');
        element.turn(french, 'showing');
        expect(moved).not.toHaveBeenCalled();
        expect(times(french)).toEqual(right);

        // The film gone, its tracks are nobody's: a late `change` puts nothing.
        film.setDelay(3);
        film.stop();
        element.turn(french, 'showing');
        expect(times(french)).toEqual([]);
        expect(element.video.textTracks.removeEventListener).toHaveBeenCalled();
    });

    it('3 b. a jump, then the delay, then the line: 12 s again', async () => {
        const { feed, french } = await startFrench(0, []);
        film.setOffset(60);
        film.setDelay(2);
        feed.send(line(70, 72, 'Soixante-dix'));

        await nextRead();

        expect(cueOf(french, 'Soixante-dix').startTime).toBe(12);
        film.setOffset(30);
        expect(cueOf(french, 'Soixante-dix').startTime).toBe(42);
    });

    it('4. +0.1 s then −0.1 s puts the line back at exactly its seconds', async () => {
        const { french } = await startFrench(0, [line(10, 12, 'Dix')]);
        film.setDelay(SUBTITLE_DELAY_STEP_SECONDS);
        expect(cueOf(french, 'Dix').startTime).toBe(10.1);

        film.setDelay(
            SUBTITLE_DELAY_STEP_SECONDS - SUBTITLE_DELAY_STEP_SECONDS
        );

        const cue = cueOf(french, 'Dix');
        expect(cue.startTime).toBe(10);
        expect(cue.endTime).toBe(12);
    });

    it('4 b. after a jump and seven steps each way, every second is the very one of before', async () => {
        const { french } = await startFrench(0, [
            line(61.005, 62.005, 'Bonjour'),
        ]);
        film.setOffset(60);
        const before = times(french);
        let delay = 0;
        // As the panel does: the value shown plus a step.
        for (let step = 0; step < 7; step += 1) {
            delay = clampSubtitleDelay(delay + SUBTITLE_DELAY_STEP_SECONDS);
            film.setDelay(delay);
        }
        expect(cueOf(french, 'Bonjour').startTime).toBeCloseTo(1.705, 9);

        for (let step = 0; step < 7; step += 1) {
            delay = clampSubtitleDelay(delay - SUBTITLE_DELAY_STEP_SECONDS);
            film.setDelay(delay);
        }

        expect(delay).toBe(0);
        expect(times(french)).toEqual(before);
    });

    it('moves a line before 0 as the files do: never shown once it ends there, shown from 0 while it runs over 0, back as it was', async () => {
        const { french } = await startFrench(0, [
            line(1, 3, 'Un'),
            line(10, 12, 'Dix'),
        ]);

        // −1 → 1 s: a file's cue keeps −1 and shows from 0 to 1 s, the same.
        film.setDelay(-2);
        expect(times(french)).toEqual([
            [0, 1],
            [8, 10],
        ]);
        // −2.5 → −0.5 s: a file's cue is never active; this one is not placed.
        film.setDelay(-3.5);
        expect(times(french)).toEqual([[6.5, 8.5]]);

        film.setDelay(0);
        expect(times(french)).toEqual([
            [1, 3],
            [10, 12],
        ]);
    });

    it('keeps the panel value from one relayed film to the next', async () => {
        film.setDelay(1.5);
        const { french } = await startFrench(0, [line(10, 12, 'Dix')]);
        expect(times(french)).toEqual([[11.5, 13.5]]);

        film.stop();
        expect(times(french)).toEqual([]);
        await startFrench(0, [line(20, 21, 'Vingt')]);

        expect(element.made).toHaveLength(1);
        expect(times(french)).toEqual([[21.5, 22.5]]);
    });

    it('says when a track of the film is the subtitle shown', async () => {
        expect(film.hasShowingTrack()).toBe(false);
        const { french } = await startFrench(0, [], false);
        expect(film.hasShowingTrack()).toBe(false);

        if (french) french.mode = 'showing';
        expect(film.hasShowingTrack()).toBe(true);

        film.stop();
        expect(french?.mode).toBe('disabled');
        expect(film.hasShowingTrack()).toBe(false);
    });

    it('takes a value it cannot use as 0, and holds the limit the files hold', async () => {
        const { french } = await startFrench(0, [line(10, 12, 'Dix')]);
        film.setDelay(Number.NaN);
        expect(times(french)).toEqual([[10, 12]]);
        film.setDelay(1e6);
        expect(cueOf(french, 'Dix').startTime).toBe(
            10 + clampSubtitleDelay(1e6)
        );
    });
});

describe('WebVideoSourceTracks: one delay for a loaded file and the film (C291 b)', () => {
    let element: FilmElement;
    let film: WebVideoFilmSubtitles;
    let tracks: WebVideoSourceTracks;

    beforeEach(() => {
        setUpPage();
        element = filmElement();
        film = new WebVideoFilmSubtitles({ video: element.video });
        tracks = new WebVideoSourceTracks({
            video: element.video,
            showCaptions: () => false,
            filmSubtitles: {
                setDelay: (seconds) => film.setDelay(seconds),
                isShowing: () => film.hasShowingTrack(),
            },
        });
        tracks.setSource({ kind: 'native' });
    });

    afterEach(() => {
        film.stop();
        tracks.destroy();
        tearDownPage();
    });

    async function startFrench(first: AudioRelaySubtitleCue[]) {
        const feed = lineFeed();
        feed.send(...first);
        film.start('tok', 0, feed.read);
        await flush();
        return element.made[0];
    }

    function frenchId(): number {
        const french = tracks
            .getSubtitleTracks()
            .find((track) => track.label === 'Français');
        if (!french) throw new Error('« Français » is not in the menu');
        return french.id;
    }

    it('6. a file loaded after +1 s on the film is moved by the same 1 s; back on the film, the same value', async () => {
        const french = await startFrench([line(10, 12, 'Dix')]);
        tracks.setSubtitleTrack(frenchId());
        expect(tracks.canAdjustSubtitleDelay()).toBe(true);
        tracks.setSubtitleDelay(1);
        expect(cueOf(french, 'Dix').startTime).toBe(11);

        expect(tracks.addExternalSubtitleFile(SRT_FILE)).toBe(true);

        const file = element.made.find((track) => track.label === 'movie.srt');
        const cue = cueOf(file, 'Hello');
        expect(cue.startTime).toBe(2); // 1 + 1
        expect(cue.endTime).toBe(4);
        expect(file?.mode).toBe('showing');
        expect(french?.mode).toBe('hidden');
        expect(tracks.getSubtitleDelay()).toBe(1);
        expect(tracks.canAdjustSubtitleDelay()).toBe(true);

        tracks.setSubtitleTrack(frenchId());
        expect(file?.mode).toBe('hidden');
        expect(french?.mode).toBe('showing');
        expect(tracks.canAdjustSubtitleDelay()).toBe(true);
        expect(tracks.getSubtitleDelay()).toBe(1);
        expect(cueOf(french, 'Dix').startTime).toBe(11);

        // One step, from either: both move, never apart.
        tracks.setSubtitleDelay(-0.5);
        expect(cueOf(french, 'Dix').startTime).toBe(9.5);
        expect(cueOf(file, 'Hello').startTime).toBe(0.5);

        // On the file, the film's lines wait to be seen, then are right.
        element.turn(french, 'hidden');
        tracks.setSubtitleDelay(3);
        expect(cueOf(file, 'Hello').startTime).toBe(4);
        element.turn(french, 'showing');
        expect(cueOf(french, 'Dix').startTime).toBe(13);
    });

    it('offers the delay for a film track only while it is the one shown', async () => {
        expect(tracks.canAdjustSubtitleDelay()).toBe(false);
        await startFrench([]);
        expect(tracks.canAdjustSubtitleDelay()).toBe(false);

        tracks.setSubtitleTrack(frenchId());
        expect(tracks.canAdjustSubtitleDelay()).toBe(true);

        tracks.setSubtitleTrack(-1);
        expect(tracks.canAdjustSubtitleDelay()).toBe(false);
    });

    it('sets the film back to 0 with the files at a new source', async () => {
        await startFrench([line(10, 12, 'Dix')]);
        tracks.setSubtitleTrack(frenchId());
        tracks.setSubtitleDelay(2);
        // The relay lets the film go, then the player binds the next one.
        film.stop();

        tracks.setSource({ kind: 'native' });

        expect(tracks.getSubtitleDelay()).toBe(0);
        const french = await startFrench([line(10, 12, 'Dix')]);
        expect(times(french)).toEqual([[10, 12]]);
    });
});

/** The relay's bridge: one relay per open, its lines one read a second. */
function createRelayBridge() {
    const waiting: AudioRelaySubtitleCue[][] = [];
    let next = 0;
    let opened = 0;
    const bridge = {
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
        >(async () => {
            const cues = waiting.shift() ?? [];
            next += cues.length;
            return { tracks: FRENCH, cues, next };
        }),
    } satisfies AudioRelayBridge;
    return {
        bridge,
        send: (...cues: AudioRelaySubtitleCue[]): void => {
            waiting.push(cues);
        },
    };
}

describe('The player bridge and the audio relay, wired as html-video-player.component does (C291 b)', () => {
    let element: FilmElement;
    let adapter: WebVideoControlsAdapter;
    let options: () => WebVideoControlsOptions;
    let relayBridge: ReturnType<typeof createRelayBridge>;
    let relay: HtmlVideoAudioRelay;
    let bridge: WebVideoSourceControlsBridge;
    /** The player attaches its controls before it makes the relay. */
    let made: HtmlVideoAudioRelay | null;

    beforeEach(() => {
        localStorage.clear();
        setUpPage();
        element = filmElement();
        adapter = new WebVideoControlsAdapter();
        const attach = jest.spyOn(adapter, 'attach');
        options = () => attach.mock.calls[0]?.[1] ?? {};
        relayBridge = createRelayBridge();
        const audioRelay = new HtmlVideoAudioRelay({
            video: element.video,
            getStartTime: () => 0,
            onChange: () => adapter.refresh(),
            play: () => undefined,
            bridge: () => relayBridge.bridge,
        });
        relay = audioRelay;
        made = null;
        bridge = new WebVideoSourceControlsBridge({
            video: element.video,
            adapter,
            isLive: () => false,
            showCaptions: () => false,
            filmSubtitles: htmlVideoRelayControls(
                () => audioRelay,
                () => made,
                () => undefined
            ).filmSubtitles,
        });
    });

    afterEach(() => {
        bridge.destroy();
        relay.destroy();
        localStorage.clear();
        tearDownPage();
    });

    /** A film played as it is, then « Film subtitles » from the menu. */
    async function playWithFilmSubtitles(url: string): Promise<void> {
        bridge.attach();
        made = relay;
        relay.watch({ url });
        bridge.setSource({ kind: 'native' });
        adapter.commands.loadFilmSubtitles?.();
        await flush();
        await flush();
    }

    function choose(label: string): void {
        const found = adapter
            .state()
            .subtitleTracks.find((track) => track.label === label);
        if (!found) throw new Error(`« ${label} » is not in the menu`);
        adapter.commands.setSubtitleTrack(found.id);
    }

    it('5. offers the delay row for a film track, not with no subtitle; setSubtitleDelay(1.5) moves the film line', async () => {
        relayBridge.send(line(10, 12, 'Dix'));
        await playWithFilmSubtitles('http://panel.example/movie/one.mkv');
        const french = element.made[0];
        expect(relay.isActive).toBe(true);
        expect(times(french)).toEqual([[10, 12]]);
        expect(options().canAdjustSubtitleDelay?.()).toBe(false);

        choose('Français');
        expect(options().canAdjustSubtitleDelay?.()).toBe(true);
        expect(adapter.capabilities().subtitleDelay).toBe(true);

        adapter.commands.setSubtitleDelay(1.5);
        expect(options().getSubtitleDelay?.()).toBe(1.5);
        expect(adapter.state().subtitleDelaySeconds).toBe(1.5);
        const cue = cueOf(french, 'Dix');
        expect(cue.startTime).toBe(11.5);
        expect(cue.endTime).toBe(13.5);

        // A jump through the relay keeps it.
        relay.seek(5);
        expect(cueOf(french, 'Dix').startTime).toBe(6.5);

        adapter.commands.setSubtitleTrack(-1);
        expect(options().canAdjustSubtitleDelay?.()).toBe(false);
        expect(adapter.capabilities().subtitleDelay).toBe(false);
    });

    it('7. another film: the relay stops, the source changes, the delay is 0 and the next film lines are not moved', async () => {
        relayBridge.send(line(10, 12, 'Dix'));
        await playWithFilmSubtitles('http://panel.example/movie/one.mkv');
        choose('Français');
        adapter.commands.setSubtitleDelay(2);
        const french = element.made[0];
        expect(cueOf(french, 'Dix').startTime).toBe(12);

        relayBridge.send(line(30, 31, 'Trente'));
        await playWithFilmSubtitles('http://panel.example/movie/two.mkv');

        expect(relayBridge.bridge.closeAudioRelay).toHaveBeenCalledWith(
            'relay-1'
        );
        expect(options().getSubtitleDelay?.()).toBe(0);
        expect(adapter.state().subtitleDelaySeconds).toBe(0);
        // The next film takes « Français » back; its line is not moved.
        expect(element.made).toHaveLength(1);
        expect(times(french)).toEqual([[30, 31]]);
    });

    it('« Dialogue only » (idea 18), remembered, is on from the first line of a film, goes off at once, and holds from one film to the next', async () => {
        const words = {
            ...DEFAULT_SUBTITLE_STYLE,
            dialogueOnly: true as const,
        };
        persistSubtitleStyle(words);
        bridge.destroy();
        bridge = new WebVideoSourceControlsBridge({
            video: element.video,
            adapter,
            isLive: () => false,
            showCaptions: () => false,
            filmSubtitles: htmlVideoRelayControls(
                () => relay,
                () => made,
                () => undefined
            ).filmSubtitles,
        });
        const texts = () => element.made[0]?.placed.map((cue) => cue.text);
        const both = [line(1, 3, '(RIRES)'), line(10, 12, '[Jean] Bonjour.')];
        relayBridge.send(...both);
        await playWithFilmSubtitles('http://panel.example/movie/one.mkv');
        expect(texts()).toEqual(['Bonjour.']);
        expect(adapter.state().subtitleStyle).toEqual(words);
        choose('Français');

        adapter.commands.setSubtitleStyle(DEFAULT_SUBTITLE_STYLE);
        expect(texts()).toEqual(['(RIRES)', '[Jean] Bonjour.']);

        adapter.commands.setSubtitleStyle(words);
        expect(texts()).toEqual(['Bonjour.']);
        relayBridge.send(...both);
        await playWithFilmSubtitles('http://panel.example/movie/two.mkv');
        expect(texts()).toEqual(['Bonjour.']);
    });

    it('7 b. the relay alone letting go keeps the panel value (the files reset per source), and the film asked again takes it', async () => {
        relayBridge.send(line(10, 12, 'Dix'));
        await playWithFilmSubtitles('http://panel.example/movie/one.mkv');
        choose('Français');
        adapter.commands.setSubtitleDelay(2);
        const french = element.made[0];

        // The relay's <source> fails: the film plays as it is again.
        element.video.lastElementChild?.dispatchEvent(new Event('error'));

        expect(relay.isActive).toBe(false);
        expect(french?.mode).toBe('disabled');
        expect(options().getSubtitleDelay?.()).toBe(2);
        expect(options().canAdjustSubtitleDelay?.()).toBe(false);

        relayBridge.send(line(10, 12, 'Dix'));
        adapter.commands.loadFilmSubtitles?.();
        await flush();
        await flush();
        choose('Français');
        expect(options().canAdjustSubtitleDelay?.()).toBe(true);
        expect(cueOf(french, 'Dix').startTime).toBe(12);
    });
});
