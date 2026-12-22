import {
    nameAudioTracks,
    type NativeAudioTrackLike,
    trackLanguageNames,
    WebVideoNativeAudioTracks,
} from './web-video-native-audio-tracks';

interface FakeAudioTrack extends NativeAudioTrackLike {
    readonly language: string;
    readonly label: string;
}

/** A track whose every `enabled` write lands in `log` (« fre on »). */
function audioTrack(
    language: string,
    options: { label?: string; enabled?: boolean; log?: string[] } = {}
): FakeAudioTrack {
    let enabled = options.enabled ?? false;
    return {
        language,
        label: options.label ?? 'SoundHandler',
        get enabled() {
            return enabled;
        },
        set enabled(value: boolean) {
            options.log?.push(`${language || '?'} ${value ? 'on' : 'off'}`);
            enabled = value;
        },
    };
}

/** Blink's `AudioTrackList`: indexed, with its three events. */
class FakeAudioTrackList {
    [index: number]: FakeAudioTrack | undefined;
    length = 0;
    private readonly listeners = new Map<string, Set<EventListener>>();
    readonly addEventListener = jest.fn(
        (type: string, listener: EventListener) => {
            const set = this.listeners.get(type) ?? new Set<EventListener>();
            set.add(listener);
            this.listeners.set(type, set);
        }
    );
    readonly removeEventListener = jest.fn(
        (type: string, listener: EventListener) => {
            this.listeners.get(type)?.delete(listener);
        }
    );

    constructor(tracks: FakeAudioTrack[] = []) {
        this.replace(tracks);
    }

    /** What `video.load()` does: the old tracks go, the new ones come. */
    replace(tracks: FakeAudioTrack[]): void {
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

/** `'jsdom'` keeps jsdom's own always-empty list. */
function mount(list: unknown) {
    const video = document.createElement('video');
    if (list !== 'jsdom') {
        Object.defineProperty(video, 'audioTracks', {
            configurable: true,
            value: list,
        });
    }
    const refresh = jest.fn();
    const tracks = new WebVideoNativeAudioTracks({ video, refresh });
    tracks.bind();
    return { tracks, refresh };
}

/** The relay's fMP4 as measured in Electron 43.8.7 (2 Dec. 2026). */
function relayTracks(log?: string[]): FakeAudioTrack[] {
    return [
        audioTrack('eng', { enabled: true, log }),
        audioTrack('fre', { log }),
        audioTrack('ger', { log }),
    ];
}

describe('WebVideoNativeAudioTracks', () => {
    const lang = document.documentElement.lang;

    beforeEach(() => {
        document.documentElement.lang = 'fr';
    });

    afterEach(() => {
        document.documentElement.lang = lang;
    });

    it('lists nothing, and switches nothing, without audioTracks', () => {
        for (const list of [undefined, null, 'jsdom', { length: 2 }]) {
            const { tracks } = mount(list);
            expect(tracks.getAudioTracks()).toEqual([]);
            expect(() => tracks.setAudioTrack(0)).not.toThrow();
            expect(() => tracks.clear()).not.toThrow();
        }
    });

    it('names every relayed track by its language, never « SoundHandler »', () => {
        const { tracks } = mount(new FakeAudioTrackList(relayTracks()));

        expect(tracks.getAudioTracks()).toEqual([
            { id: 0, label: 'Anglais', selected: true, language: 'eng' },
            { id: 1, label: 'VFF', selected: false, language: 'fre' },
            { id: 2, label: 'Allemand', selected: false, language: 'ger' },
        ]);
    });

    it('names the languages in the interface language', () => {
        document.documentElement.lang = 'en';
        const { tracks } = mount(new FakeAudioTrackList(relayTracks()));

        // French is named by its version in every language (C313).
        expect(tracks.getAudioTracks().map(({ label }) => label)).toEqual([
            'English',
            'VFF',
            'German',
        ]);
    });

    it('keeps a real title, drops handler names and bare language words', () => {
        const { tracks } = mount(
            new FakeAudioTrackList([
                audioTrack('eng', { label: 'Commentaires', enabled: true }),
                audioTrack('fra', { label: 'Français 5.1' }),
                audioTrack('deu', { label: 'Deutsch' }),
                audioTrack('spa', { label: 'GPAC ISO Audio Handler' }),
                audioTrack('ita', { label: 'ita' }),
                audioTrack('und', { label: 'SoundHandle' }),
                audioTrack('', { label: 'Audio 7' }),
                audioTrack('', { label: 'VF' }),
                audioTrack('fr-CA', { label: '' }),
            ])
        );

        expect(tracks.getAudioTracks().map(({ label }) => label)).toEqual([
            'Anglais · Commentaires',
            'VFF · 5.1',
            'Allemand',
            'Espagnol',
            'Italien',
            'Audio 6',
            'Audio 7',
            'VFF',
            'VFQ',
        ]);
    });

    it('tells two tracks of one language apart', () => {
        const { tracks } = mount(
            new FakeAudioTrackList([
                audioTrack('fre', { enabled: true }),
                audioTrack('eng'),
                audioTrack('fre'),
                audioTrack('eng'),
                audioTrack('fra'),
            ])
        );

        // Never « Français 2 » (C313): the French ones by their version.
        expect(tracks.getAudioTracks().map(({ label }) => label)).toEqual([
            'VFF',
            'Anglais',
            'VF (autre)',
            'Anglais 2',
            'VF (autre) 2',
        ]);
    });

    it('names any list of audio tracks by the same rule, for the other players', () => {
        // No element here: the facts a player knows of its tracks (an HLS
        // manifest's NAME and LANGUAGE, an MPV track's title and lang).
        expect(
            nameAudioTracks(
                [
                    { language: 'fre', label: 'SoundHandler' },
                    { language: 'eng', label: 'Commentaires' },
                    { language: 'fra' },
                    { label: 'Audio 4' },
                    { language: 'deu', label: 'Deutsch' },
                ],
                'fr'
            )
        ).toEqual([
            'VFF',
            'Anglais · Commentaires',
            'VF (autre)',
            'Audio 4',
            'Allemand',
        ]);
        expect(nameAudioTracks([{ language: 'fre' }], 'en')).toEqual(['VFF']);
        expect(nameAudioTracks([], 'fr')).toEqual([]);
        // A player's own translated fallback, only for a track with neither
        // language nor a real title; namesakes still numbered.
        expect(
            nameAudioTracks(
                [{ language: 'fre' }, { label: 'Audio 7' }, {}],
                'fr',
                (position) => `Piste ${position}`
            )
        ).toEqual(['VFF', 'Piste 2', 'Piste 3']);
    });

    it("drops the provider's format and the language's names from its titles (3R-NOMS-PISTES-REDITE-F5)", () => {
        // « Un Noël à couper le souffle (2026) »: before, « VFF · AAC LC
        // 2.0 @ 128 kb/s » and « Anglais · English - AAC LC 2.0 @ 128 kb/s ».
        expect(
            nameAudioTracks(
                [
                    {
                        language: 'fre',
                        label: 'French - AAC LC 2.0 @ 128 kb/s',
                    },
                    {
                        language: 'eng',
                        label: 'English - AAC LC 2.0 @ 128 kb/s',
                    },
                ],
                'fr'
            )
        ).toEqual(['VFF', 'Anglais']);
        // A Spanish release: the names it gives in Spanish, a surround kept.
        expect(
            nameAudioTracks(
                [
                    { language: 'spa', label: 'Castellano E-AC3 5.1' },
                    { language: 'spa', label: 'Latino' },
                    { language: 'eng', label: 'Inglés' },
                    { language: 'fre', label: 'Français AC3 5.1' },
                    { label: 'AAC 2.0' },
                ],
                'fr'
            )
        ).toEqual([
            'Espagnol · Castellano 5.1',
            'Espagnol · Latino',
            'Anglais',
            'VFF · 5.1',
            'Audio 5',
        ]);
        // An interface locale the browser cannot name in: no error, the
        // other languages still name the track (3R-NOMS-PISTES-REDITE-F5).
        const names = trackLanguageNames('fre', 'fr', '%%');
        expect(names).toEqual(expect.arrayContaining(['fre', 'fr', 'French']));
    });

    it('shows only the track the element plays as chosen', () => {
        const { tracks } = mount(
            new FakeAudioTrackList([
                audioTrack('eng'),
                audioTrack('fre', { enabled: true }),
                audioTrack('ger', { enabled: true }),
            ])
        );

        expect(tracks.getAudioTracks().map(({ selected }) => selected)).toEqual(
            [false, true, false]
        );
    });

    it('switches to the picked track alone, the pick switched on first', () => {
        const log: string[] = [];
        const list = new FakeAudioTrackList(relayTracks(log));
        const { tracks } = mount(list);

        tracks.setAudioTrack(1);

        expect(log).toEqual(['fre on', 'eng off']);
        expect([0, 1, 2].map((index) => list[index]?.enabled)).toEqual([
            false,
            true,
            false,
        ]);
        expect(tracks.getAudioTracks().map(({ selected }) => selected)).toEqual(
            [false, true, false]
        );
    });

    it('writes nothing for the playing track, an unknown id or a bad one', () => {
        const log: string[] = [];
        const { tracks } = mount(new FakeAudioTrackList(relayTracks(log)));

        tracks.setAudioTrack(0);
        for (const id of [3, -1, 0.5, NaN, Infinity]) {
            tracks.setAudioTrack(id);
        }

        expect(log).toEqual([]);
    });

    it('refreshes on addtrack, removetrack and change, and not after clear', () => {
        const list = new FakeAudioTrackList();
        const { tracks, refresh } = mount(list);

        list.emit('addtrack');
        list.emit('removetrack');
        list.emit('change');
        expect(refresh).toHaveBeenCalledTimes(3);

        const registered = [...list.addEventListener.mock.calls];
        tracks.clear();
        expect(list.removeEventListener).toHaveBeenCalledTimes(3);
        for (const [event, listener] of registered) {
            expect(list.removeEventListener).toHaveBeenCalledWith(
                event,
                listener
            );
        }
        expect(list.listenerCount()).toBe(0);
        list.emit('addtrack');
        list.emit('change');
        expect(refresh).toHaveBeenCalledTimes(3);
    });

    it('rebinding drops the old listeners first', () => {
        const list = new FakeAudioTrackList();
        const { tracks, refresh } = mount(list);

        tracks.bind();
        list.emit('change');

        expect(list.listenerCount()).toBe(3);
        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('lists the tracks the relay brings once it takes the element over', () => {
        const list = new FakeAudioTrackList();
        const { tracks, refresh } = mount(list);
        expect(tracks.getAudioTracks()).toEqual([]);

        list.replace(relayTracks());
        list.emit('addtrack');

        expect(refresh).toHaveBeenCalledTimes(1);
        expect(tracks.getAudioTracks()).toHaveLength(3);
    });

    it('plays the picked track again after a jump reloads the list', () => {
        const list = new FakeAudioTrackList(relayTracks());
        const { tracks } = mount(list);
        tracks.setAudioTrack(2);

        // A jump in the relayed film: load() brings new tracks, first on.
        const log: string[] = [];
        const reloaded = relayTracks(log);
        list.replace([]);
        list.emit('removetrack');
        list.replace(reloaded);
        list.emit('addtrack');

        expect(reloaded.map((track) => track.enabled)).toEqual([
            false,
            false,
            true,
        ]);
        expect(log).toEqual(['ger on', 'eng off']);

        // Applied once per track: a later change is not fought back.
        reloaded[0].enabled = true;
        reloaded[2].enabled = false;
        log.length = 0;
        list.emit('change');
        expect(log).toEqual([]);
    });

    it('never applies the pick to another language at its place', () => {
        const list = new FakeAudioTrackList(relayTracks());
        const { tracks } = mount(list);
        tracks.setAudioTrack(1);

        const log: string[] = [];
        list.replace([
            audioTrack('eng', { enabled: true, log }),
            audioTrack('ita', { log }),
        ]);
        list.emit('addtrack');

        expect(log).toEqual([]);
    });

    it('forgets the pick when the source is cleared', () => {
        const list = new FakeAudioTrackList(relayTracks());
        const { tracks } = mount(list);
        tracks.setAudioTrack(1);
        tracks.clear();
        tracks.bind();

        const log: string[] = [];
        list.replace(relayTracks(log));
        list.emit('addtrack');

        expect(log).toEqual([]);
    });
});
