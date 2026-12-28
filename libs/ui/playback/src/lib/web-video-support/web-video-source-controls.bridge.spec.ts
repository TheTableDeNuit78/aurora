import {
    NO_TRACKS,
    type PhoneVideoSession,
} from '../phone-player/phone-video.model';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import type {
    WebVideoControlsAdapter,
    WebVideoControlsOptions,
} from '../player-controls/web-video-controls.adapter';
import {
    WebVideoSourceControlsBridge,
    type WebVideoSourceControlsBridgeConfig,
} from './web-video-source-controls.bridge';

// 3R-TEL-SOUS-TITRES-EMBLEE-F5 (Stryker, 9 Dec. 2026): the bridge hands the
// adapter the lines the PC named for the phone, and their choice; a player
// that gives no film subtitles (or not these two) still works.
describe('WebVideoSourceControlsBridge — the film subtitle lines named before the relay', () => {
    const FRENCH: PlayerTrack = {
        id: 2,
        label: 'Français',
        selected: false,
        language: 'fr',
    };
    let bridge: WebVideoSourceControlsBridge | null = null;

    afterEach(() => {
        bridge?.destroy();
        bridge = null;
    });

    /** The bridge attached; what it gives the adapter. */
    function attach(
        filmSubtitles?: WebVideoSourceControlsBridgeConfig['filmSubtitles']
    ): WebVideoControlsOptions {
        const given: { opts?: WebVideoControlsOptions } = {};
        const adapter = {
            attach: (
                _video: HTMLVideoElement,
                opts: WebVideoControlsOptions
            ) => {
                given.opts = opts;
            },
            refresh: () => undefined,
            detach: () => undefined,
        } as unknown as WebVideoControlsAdapter;
        bridge = new WebVideoSourceControlsBridge({
            video: document.createElement('video'),
            adapter,
            isLive: () => false,
            showCaptions: () => false,
            filmSubtitles,
        });
        bridge.attach();
        if (!given.opts) throw new Error('the adapter was not attached');
        return given.opts;
    }

    it('gives the adapter the lines the relay named, as they are', () => {
        const opts = attach({
            state: () => null,
            load: () => undefined,
            lines: () => [FRENCH],
        });

        expect(opts.getFilmSubtitleLines?.()).toEqual([FRENCH]);
    });

    it('gives no line when the player has no film subtitles, or no lines for them', () => {
        expect(attach().getFilmSubtitleLines?.()).toEqual([]);
        bridge?.destroy();
        expect(
            attach({
                state: () => null,
                load: () => undefined,
            }).getFilmSubtitleLines?.()
        ).toEqual([]);
    });

    it('relays the chosen line by its index', () => {
        const choose = jest.fn();
        const opts = attach({
            state: () => null,
            load: () => undefined,
            choose,
        });

        opts.chooseFilmSubtitle?.(3);

        expect(choose).toHaveBeenCalledWith(3);
    });

    it('a choice breaks nothing without film subtitles, or without their choice', () => {
        expect(() => attach().chooseFilmSubtitle?.(1)).not.toThrow();
        bridge?.destroy();
        expect(() =>
            attach({
                state: () => null,
                load: () => undefined,
            }).chooseFilmSubtitle?.(1)
        ).not.toThrow();
    });

    // APK-MOBILE.md, 4.24: no jump moves a channel in Android's player.
    it('gives the way to the present of what Android plays now, and of nothing else', () => {
        const toPresent = () => undefined;
        const film: PhoneVideoSession = {
            tracks: () => NO_TRACKS,
            pick: () => undefined,
            setLines: () => undefined,
            subscribe: () => () => undefined,
        };
        const channel = { ...film, toPresent: () => toPresent };
        const opts = attach();
        expect(opts.toPresent?.()).toBeNull();

        bridge?.setSource({ kind: 'phone', session: channel });
        expect(opts.toPresent?.()).toBe(toPresent);
        bridge?.setSource({ kind: 'phone', session: film });
        expect(opts.toPresent?.()).toBeNull();

        bridge?.setSource({ kind: 'phone', session: channel });
        bridge?.clearSource();
        expect(opts.toPresent?.()).toBeNull();
    });
});

// 3R-SOUS-TITRES-FICHIER-FILM-RELAYE-DECALES-F5: a file picked in ⚙ on a
// relayed film sits where the film is, and follows the relay's next start.
describe("WebVideoSourceControlsBridge — a loaded subtitle file follows the relay's start", () => {
    class FakeVTTCue {
        constructor(
            public startTime: number,
            public endTime: number,
            public text: string
        ) {}
    }

    afterEach(() => {
        delete (globalThis as { VTTCue?: unknown }).VTTCue;
        jest.restoreAllMocks();
    });

    it("places the file's lines at the film's second less the relay's start, then moves them at the element's next start", async () => {
        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
        const cues: FakeVTTCue[] = [];
        // jsdom's element (its events, its class list), its tracks faked.
        const video = document.createElement('video');
        Object.defineProperty(video, 'textTracks', {
            value: Object.assign([], {
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            }),
        });
        Object.defineProperty(video, 'addTextTrack', {
            value: () => ({
                mode: 'hidden',
                addCue: (cue: FakeVTTCue) => cues.push(cue),
                removeCue: () => undefined,
            }),
        });
        const given: { opts?: WebVideoControlsOptions } = {};
        const adapter = {
            attach: (
                _video: HTMLVideoElement,
                opts: WebVideoControlsOptions
            ) => {
                given.opts = opts;
            },
            refresh: () => undefined,
            detach: () => undefined,
        } as unknown as WebVideoControlsAdapter;
        let start = 1500;
        const bridge = new WebVideoSourceControlsBridge({
            video,
            adapter,
            isLive: () => false,
            showCaptions: () => false,
            timeline: () => ({
                offsetSeconds: start,
                durationSeconds: 5400,
                seek: () => undefined,
            }),
        });
        bridge.attach();
        bridge.setSource({ kind: 'native' });
        const make = document.createElement.bind(document);
        const opened: { picker?: HTMLInputElement } = {};
        jest.spyOn(document, 'createElement').mockImplementation(
            (tag: string) => {
                const made = make(tag);
                if (tag === 'input') opened.picker = made as HTMLInputElement;
                return made;
            }
        );

        given.opts?.addExternalSubtitleFile?.();
        const srt = '1\n00:25:10,000 --> 00:25:12,000\nVingt-cinq\n';
        const bytes = new TextEncoder().encode(srt).buffer;
        const input = opened.picker;
        if (!input) throw new Error('no file picker opened');
        Object.defineProperty(input, 'files', {
            value: [{ name: 'film.srt', arrayBuffer: async () => bytes }],
        });
        input.dispatchEvent(new Event('change'));
        for (let i = 0; i < 10; i += 1) await Promise.resolve();

        expect(cues.map((cue) => [cue.startTime, cue.endTime])).toEqual([
            [10, 12],
        ]);
        start = 1508;
        video.dispatchEvent(new Event('loadstart'));
        expect(cues.map((cue) => [cue.startTime, cue.endTime])).toEqual([
            [2, 4],
        ]);

        // Idea 19: made for 23.976, on a film at 25 — each second of the
        // file × 23.976 / 25, then the relay's start.
        expect(given.opts?.getSubtitleFrameRate?.()).toBe('film');
        given.opts?.setSubtitleFrameRate?.('23.976');
        expect(given.opts?.getSubtitleFrameRate?.()).toBe('23.976');
        expect(cues[0].startTime).toBeCloseTo(1510 / (25025 / 24000) - 1508, 9);
        bridge.destroy();
    });
});
