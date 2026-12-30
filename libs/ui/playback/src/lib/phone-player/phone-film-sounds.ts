import {
    type AudioRelayAudioTrack,
    type AudioRelayFilmTracks,
    phoneApp,
    phoneFilmAddress,
    phoneListsSounds,
} from '@iptvnator/shared/interfaces';
import { loadElement } from '../html-video-player/html-video-audio-relay-element';
import {
    relaySoundLines,
    type WantedSound,
    wantedRelayTrack,
} from '../html-video-player/html-video-wanted-sound';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import type { WebVideoFilmSubtitles } from '../web-video-support/web-video-film-subtitles';
import { setNativeVideoSource } from '../web-video-support/web-video-native-source.util';
import type { FilmCounted } from './phone-films';

/** What the sounds of a film need of its player. */
export interface PhoneFilmSoundsHost {
    readonly video: () => HTMLVideoElement;
    /** As its provider announces it. */
    readonly audioCodec: () => string | null;
    /** Remembered for the title, else the settings' language. */
    readonly wanted: () => WantedSound | null;
    /** The same film loads again, to start at that second. */
    readonly startsAt: (seconds: number) => void;
    readonly play: () => void;
    readonly changed: () => void;
    /** Of a film the page reads itself ({@link PhoneFilms.countsFirst}). */
    readonly countsFirst: () => Promise<FilmCounted> | null;
    /** To the player that lists them all; false: the page keeps the film. */
    readonly playElsewhere: () => boolean;
}

/**
 * The sounds of a film the phone app reads for the page (`phone.js`, `/film`):
 * Android gave it back, for a picture no decoder of the phone reads. The
 * page's own player plays the first sound of a film and lists none, so Fight
 * Club played in English, its French nowhere to be chosen (Hugo, 29 Dec 2026).
 * The app says them before the film loads, on the one connection it plays
 * with, and gives the one asked for as the first. Its subtitles, that the page
 * shows none of either, the app reads as the film goes by: they come as those
 * of a film the PC relays (`WebVideoFilmSubtitles`), whatever its sound.
 */
export class PhoneFilmSounds {
    private url = '';
    private listed: readonly AudioRelayAudioTrack[] = [];
    private playing = 0;
    private generation = 0;

    constructor(private readonly host: PhoneFilmSoundsHost) {}

    /** Another film, or none: an answer on its way loads nothing any more. */
    reset(): void {
        this.generation += 1;
        this.listed = [];
        this.playing = 0;
    }

    /**
     * Where the page reads the film: `load` at once, or once the app said its
     * sounds, in the one wanted. No answer: as it is, and the film says why.
     * `subtitles`: whoever shows the player's; their own `reset()` stops them.
     */
    open(
        url: string,
        subtitles: Pick<WebVideoFilmSubtitles, 'start'>,
        load: (address: string) => void
    ): void {
        this.reset();
        this.url = url;
        const ask = phoneListsSounds(url, this.host.audioCodec())
            ? phoneApp()?.filmTracks?.(url)
            : null;
        if (!ask) return this.openOnceCounted(load);
        // The film of before stops now, not once this one answers.
        loadElement(this.host.video());
        const { generation } = this;
        const start = (tracks: AudioRelayFilmTracks | null) => {
            if (generation !== this.generation) return;
            this.listed = tracks?.audioTracks ?? [];
            this.playing = wantedRelayTrack(this.listed, this.host.wanted());
            load(this.address());
            const read = tracks && phoneApp()?.filmSubtitles;
            // The page plays the film's own seconds, from its 0.
            if (read) subtitles.start(url, 0, read, '/film');
            this.host.changed();
        };
        ask.then(start, () => start(null));
    }

    /** The page reads it itself: with nothing to choose from, or untold. */
    private openOnceCounted(load: (address: string) => void): void {
        const count = this.host.countsFirst();
        if (!count) return load(this.address());
        // The film of before stops now, here too.
        loadElement(this.host.video());
        const { generation } = this;
        void count.then(({ more, address }) => {
            if (generation !== this.generation) return;
            if (more && this.host.playElsewhere()) return;
            load(address ?? this.address());
        });
    }

    /** The « Language » menu's lines; none for a single sound. */
    menu(): PlayerTrack[] {
        return this.listed.length < 2
            ? []
            : relaySoundLines(this.listed, this.playing);
    }

    /** The film again in that sound, at its second, paused if it was. */
    select(id: number): void {
        if (id === this.playing) return;
        if (!this.listed.some(({ index }) => index === id)) return;
        const video = this.host.video();
        const { currentTime, paused, playbackRate } = video;
        this.playing = id;
        this.host.startsAt(currentTime);
        setNativeVideoSource(video, this.address());
        loadElement(video);
        // Nothing read yet, it is where the film will start: its place never
        // falls to 0 meanwhile, on the bar nor in what is kept of it.
        video.currentTime = currentTime;
        // load() puts the rate back to its default, and its `autoplay` starts
        // the film again: only pause() takes that back.
        video.playbackRate = playbackRate;
        if (paused) video.pause();
        else this.host.play();
        this.host.changed();
    }

    private address(): string {
        return phoneFilmAddress(this.url, this.host.audioCodec(), this.playing);
    }
}
