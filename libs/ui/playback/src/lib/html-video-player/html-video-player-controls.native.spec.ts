import {
    createEnvironmentInjector,
    EnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ControlsTitleMemory } from '../player-controls/controls-title-memory';
import { WebVideoControlsAdapter } from '../player-controls/web-video-controls.adapter';
import { HtmlVideoPlayerControlsBridge } from './html-video-player-controls.bridge';
import {
    bindNativeTracks,
    createTextTrack,
    createVideo,
} from './html-video-player-controls.spec-fixtures';

interface RelayAudioTrack {
    enabled: boolean;
    readonly language: string;
    readonly label: string;
}

/** A track of the relay's fMP4, as Electron 43.8.7 lists it (2 Dec. 2026). */
function relayTrack(language: string, enabled = false): RelayAudioTrack {
    return { enabled, language, label: 'SoundHandler' };
}

/** The element's `audioTracks` (Blink's `AudioTrackList`). */
class FakeAudioTrackList {
    [index: number]: RelayAudioTrack | undefined;
    length = 0;
    private readonly listeners = new Map<string, Set<EventListener>>();

    constructor(tracks: RelayAudioTrack[] = []) {
        this.replace(tracks);
    }

    addEventListener(type: string, listener: EventListener): void {
        const set = this.listeners.get(type) ?? new Set<EventListener>();
        set.add(listener);
        this.listeners.set(type, set);
    }

    removeEventListener(type: string, listener: EventListener): void {
        this.listeners.get(type)?.delete(listener);
    }

    /** What `video.load()` does: the old tracks go, the new ones come. */
    replace(tracks: RelayAudioTrack[]): void {
        for (let index = 0; index < this.length; index += 1) {
            this[index] = undefined;
        }
        tracks.forEach((track, index) => {
            this[index] = track;
        });
        this.length = tracks.length;
    }

    emit(type: string): void {
        for (const listener of [...(this.listeners.get(type) ?? [])]) {
            listener(new Event(type));
        }
    }

    listenerCount(): number {
        let count = 0;
        this.listeners.forEach((set) => {
            count += set.size;
        });
        return count;
    }
}

/** The title key format of controls-title-memory.spec.ts. */
const FILM = '4:vod|2:p1|2:42|0:|0:|0:';

describe('HtmlVideoPlayerControlsBridge native text tracks', () => {
    it('projects only captions/subtitles with stable IDs and fallback labels', () => {
        const first = createTextTrack({
            kind: 'captions',
            label: 'English CC',
            mode: 'showing',
        });
        const ignored = createTextTrack({
            kind: 'metadata',
            label: 'Cue metadata',
            mode: 'showing',
        });
        const second = createTextTrack({
            kind: 'subtitles',
            language: 'de',
        });
        const third = createTextTrack({ kind: 'captions' });
        const { adapter, bridge, textTracks } = bindNativeTracks([
            first,
            ignored,
            second,
            third,
        ]);

        // A bare language reads in clear (3R-ST-FILM-NOM-PISTE): « German ».
        expect(adapter.state().subtitleTracks).toEqual([
            { id: 0, label: 'English CC', selected: true },
            { id: 1, label: 'German', selected: false, language: 'de' },
            { id: 2, label: 'Subtitle 3', selected: false },
        ]);

        textTracks.remove(first);
        expect(adapter.state().subtitleTracks).toEqual([
            { id: 1, label: 'German', selected: false, language: 'de' },
            { id: 2, label: 'Subtitle 3', selected: false },
        ]);
        bridge.destroy();
    });

    it('uses native text tracks for MPEG-TS sources too', () => {
        const subtitle = createTextTrack({
            kind: 'subtitles',
            label: 'English',
            mode: 'showing',
        });
        const { adapter, bridge } = bindNativeTracks(
            [subtitle],
            true,
            'mpegts'
        );

        expect(adapter.state().subtitleTracks).toEqual([
            { id: 0, label: 'English', selected: true },
        ]);
        bridge.destroy();
    });

    it('selects a valid native track and hides other eligible tracks', () => {
        const first = createTextTrack({
            kind: 'captions',
            mode: 'showing',
        });
        const second = createTextTrack({
            kind: 'subtitles',
            mode: 'hidden',
        });
        const ignored = createTextTrack({
            kind: 'metadata',
            mode: 'showing',
        });
        const { adapter, bridge } = bindNativeTracks([first, second, ignored]);

        adapter.commands.setSubtitleTrack(1);

        expect(first.mode).toBe('hidden');
        expect(second.mode).toBe('showing');
        expect(ignored.mode).toBe('showing');
        bridge.destroy();
    });

    it('supports explicit native subtitle off', () => {
        const first = createTextTrack({
            kind: 'captions',
            mode: 'showing',
        });
        const second = createTextTrack({
            kind: 'subtitles',
            mode: 'showing',
        });
        const { adapter, bridge } = bindNativeTracks([first, second]);

        adapter.commands.setSubtitleTrack(-1);

        expect(first.mode).toBe('hidden');
        expect(second.mode).toBe('hidden');
        bridge.destroy();
    });

    it('ignores invalid, non-integer, and stale native track IDs', () => {
        const removed = createTextTrack({
            kind: 'captions',
            mode: 'hidden',
        });
        const remaining = createTextTrack({
            kind: 'subtitles',
            mode: 'showing',
        });
        const { adapter, bridge, textTracks } = bindNativeTracks([
            removed,
            remaining,
        ]);
        textTracks.remove(removed);

        adapter.commands.setSubtitleTrack(0);
        adapter.commands.setSubtitleTrack(0.5);
        adapter.commands.setSubtitleTrack(-2);
        adapter.commands.setSubtitleTrack(8);
        adapter.commands.setSubtitleTrack(NaN);

        expect(remaining.mode).toBe('showing');
        bridge.destroy();
    });

    it('refreshes on addtrack, removetrack, and change', () => {
        const { adapter, bridge, textTracks } = bindNativeTracks([]);
        const refreshSpy = jest.spyOn(adapter, 'refresh');

        textTracks.emit('addtrack');
        textTracks.emit('removetrack');
        textTracks.emit('change');

        expect(refreshSpy).toHaveBeenCalledTimes(3);
        bridge.destroy();
    });

    it('removes exact native listener references on rebind and destroy', () => {
        const { bridge, textTracks } = bindNativeTracks([]);
        const firstRegistrations = [...textTracks.addEventListener.mock.calls];

        bridge.setSource({ kind: 'mpegts' });

        expect(textTracks.removeEventListener).toHaveBeenCalledTimes(3);
        for (const [event, listener] of firstRegistrations) {
            expect(textTracks.removeEventListener).toHaveBeenCalledWith(
                event,
                listener
            );
        }
        expect(
            textTracks.removeEventListener.mock.calls.every(
                (call) => call.length === 2
            )
        ).toBe(true);

        bridge.destroy();
        expect(textTracks.removeEventListener).toHaveBeenCalledTimes(6);
    });
});

describe('HtmlVideoPlayerControlsBridge native audio tracks (C288)', () => {
    const lang = document.documentElement.lang;
    const injectors: EnvironmentInjector[] = [];

    beforeEach(() => {
        document.documentElement.lang = 'fr';
    });

    afterEach(() => {
        document.documentElement.lang = lang;
        for (const injector of injectors.splice(0)) {
            injector.destroy();
        }
    });

    /**
     * The shared controls of the built-in player on a native source, with
     * the memory per title around them and « fr » as the preferred audio
     * language, as the player view provides it.
     */
    function mountNative(
        list: FakeAudioTrackList,
        kind: 'native' | 'mpegts' = 'native'
    ) {
        const video = createVideo({ duration: 90, seekableEnds: [80] });
        Object.defineProperty(video, 'audioTracks', {
            configurable: true,
            value: list,
        });
        const adapter = new WebVideoControlsAdapter();
        const bridge = new HtmlVideoPlayerControlsBridge({
            video,
            adapter,
            isLive: () => false,
            showCaptions: () => true,
        });
        bridge.attach();
        bridge.setSource({ kind });
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        const memory = injector.runInContext(
            () =>
                new ControlsTitleMemory(() => adapter, {
                    sessionKey: signal<string | null>(FILM),
                    store: { read: () => null, write: () => undefined },
                    preferredLanguages: {
                        audio: signal('fr'),
                        subtitles: signal(''),
                    },
                })
        );
        TestBed.tick();
        return { adapter, bridge, memory };
    }

    it('offers every relayed track, plays the preferred one alone, and a pick switches the sound', () => {
        // As loaded, the film's AC-3 track is one Chromium cannot play.
        const list = new FakeAudioTrackList();
        const { adapter, bridge, memory } = mountNative(list);
        expect(adapter.capabilities().audioTracks).toBe(false);
        expect(adapter.state().audioTracks).toEqual([]);

        // The relay takes the element over: its fMP4 brings every track.
        const relayed = [
            relayTrack('eng', true),
            relayTrack('fre'),
            relayTrack('ger'),
        ];
        list.replace(relayed);
        list.emit('addtrack');
        TestBed.tick();

        // What the settings menu lists (controls-view-model.ts:51).
        expect(adapter.capabilities().audioTracks).toBe(true);
        expect(adapter.state().audioTracks).toEqual([
            { id: 0, label: 'Anglais', selected: false, language: 'eng' },
            // French by its version (C313).
            { id: 1, label: 'VFF', selected: true, language: 'fre' },
            { id: 2, label: 'Allemand', selected: false, language: 'ger' },
        ]);
        expect(relayed.map((track) => track.enabled)).toEqual([
            false,
            true,
            false,
        ]);

        memory.controller().commands.setAudioTrack(2);

        expect(relayed.map((track) => track.enabled)).toEqual([
            false,
            false,
            true,
        ]);
        expect(
            adapter.state().audioTracks.map((track) => track.selected)
        ).toEqual([false, false, true]);

        // A jump in the relayed film reloads it, first track on: the pick
        // follows the new list.
        const reloaded = [
            relayTrack('eng', true),
            relayTrack('fre'),
            relayTrack('ger'),
        ];
        list.replace([]);
        list.emit('removetrack');
        list.replace(reloaded);
        list.emit('addtrack');
        TestBed.tick();

        expect(reloaded.map((track) => track.enabled)).toEqual([
            false,
            false,
            true,
        ]);

        bridge.destroy();
        expect(list.listenerCount()).toBe(0);
    });

    it('offers no audio menu for a single track, on native and mpegts', () => {
        for (const kind of ['native', 'mpegts'] as const) {
            const list = new FakeAudioTrackList([relayTrack('fre', true)]);
            const { adapter, bridge } = mountNative(list, kind);

            expect(adapter.state().audioTracks).toEqual([
                { id: 0, label: 'VFF', selected: true, language: 'fre' },
            ]);
            expect(adapter.capabilities().audioTracks).toBe(false);
            bridge.destroy();
        }
    });

    it('changes nothing without the element audioTracks', () => {
        const { adapter, bridge } = bindNativeTracks([]);

        expect(adapter.state().audioTracks).toEqual([]);
        expect(adapter.capabilities().audioTracks).toBe(false);
        bridge.destroy();
    });

    it('rebinds the audio listeners on a new source and drops them on clear', () => {
        const list = new FakeAudioTrackList();
        const { bridge } = mountNative(list);
        expect(list.listenerCount()).toBe(3);

        bridge.setSource({ kind: 'mpegts' });
        expect(list.listenerCount()).toBe(3);

        bridge.clearSource();
        expect(list.listenerCount()).toBe(0);
        bridge.destroy();
    });
});
