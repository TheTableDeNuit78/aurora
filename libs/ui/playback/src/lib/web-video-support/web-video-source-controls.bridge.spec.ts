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
});
