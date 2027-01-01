import {
    type AudioRelayAudioTrack,
    type AudioRelayFilmTracks,
    phoneApp,
    phoneFilmAddress,
    type PhoneFilmSilence,
    phoneListsSounds,
} from '@iptvnator/shared/interfaces';
import { loadElement } from '../html-video-player/html-video-audio-relay-element';
import {
    relaySoundLines,
    type WantedSound,
    wantedRelayTrack,
} from '../html-video-player/html-video-wanted-sound';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import { SILENT_SOON_S } from '../web-video-support/silent-stream';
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
    readonly countsFirst: (
        patience: number
    ) => Promise<FilmCounted | PhoneFilmSilence> | null;
    /** To the player that lists them all; false: the page keeps the film. */
    readonly playElsewhere: () => boolean;
    /** Another copy may follow a film that sends nothing: left sooner. */
    readonly anotherVersion: () => boolean;
    /** Nothing came of it for `seconds`, and the page let it go. */
    readonly silent: (seconds: number) => void;
}

function isSilent(said: object | null | undefined): said is PhoneFilmSilence {
    return !!said && 'silent' in said;
}

/** A film the app was asked about, and has not answered for yet. */
interface FilmAsked {
    readonly url: string;
}

/**
 * The last one, whichever player asked: the app reads one film at a time, and
 * holds the account's place for it meanwhile (FilmRelay.java).
 */
let asked: FilmAsked | null = null;

/** Its connection is cut, and the account's place given back. */
async function leaveFilm(url: string): Promise<void> {
    await phoneApp()
        ?.filmLeft?.(url)
        .catch(() => undefined);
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
    private question: FilmAsked | null = null;

    constructor(private readonly host: PhoneFilmSoundsHost) {}

    /** Another film, or none: an answer on its way loads nothing any more. */
    reset(): void {
        this.generation += 1;
        this.listed = [];
        this.playing = 0;
        const left = this.settle();
        if (!left) return;
        // DEFAUT-TELEPHONE-FILM-MUET-FERME-GARDE-PLACE-F8: its provider silent,
        // the app held the place up to 30 s, and the channel opened next was
        // one connection too many. The same film opened again at once, in this
        // player or another, goes on with that very connection.
        queueMicrotask(() => {
            if (asked?.url !== left.url) void leaveFilm(left.url);
        });
    }

    /** Nothing is waited for any more: answered, or let go. */
    private settle(): FilmAsked | null {
        const { question } = this;
        if (asked === question) asked = null;
        this.question = null;
        return question;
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
        const ask = () =>
            phoneListsSounds(url, this.host.audioCodec())
                ? phoneApp()?.filmTracks?.(url, SILENT_SOON_S)
                : null;
        const first = ask();
        if (!first) return this.openOnceCounted(load);
        // The film of before stops now, not once this one answers.
        loadElement(this.host.video());
        void this.onceHeard<AudioRelayFilmTracks>(first, ask, (tracks) => {
            this.listed = tracks?.audioTracks ?? [];
            this.playing = wantedRelayTrack(this.listed, this.host.wanted());
            load(this.address());
            const read = tracks && phoneApp()?.filmSubtitles;
            // The page plays the film's own seconds, from its 0.
            if (read) subtitles.start(url, 0, read, '/film');
            this.host.changed();
        });
    }

    /** The page reads it itself: with nothing to choose from, or untold. */
    private openOnceCounted(load: (address: string) => void): void {
        const ask = () => this.host.countsFirst(SILENT_SOON_S);
        const first = ask();
        if (!first) return load(this.address());
        // The film of before stops now, here too.
        loadElement(this.host.video());
        void this.onceHeard<FilmCounted>(first, ask, (counted) => {
            if (counted?.more && this.host.playElsewhere()) return;
            load(counted?.address ?? this.address());
        });
    }

    /**
     * BASCULE-AUTO-4, in the app: no `loadstart` yet, so nobody watches
     * ({@link HtmlVideoOpeningWatch}), and the app waits 30 s for a provider
     * that sends nothing. Another copy is asked for at each silence only: an
     * episode's are looked for once it is slow. Without one, the same
     * connection is waited for: a slow provider is never asked twice.
     */
    private async onceHeard<T extends AudioRelayFilmTracks | FilmCounted>(
        first: Promise<T | PhoneFilmSilence | null>,
        askAgain: () => Promise<T | PhoneFilmSilence | null> | null | undefined,
        then: (said: T | null) => void
    ): Promise<void> {
        const { generation, url } = this;
        const isOurs = () => generation === this.generation;
        asked = { url };
        this.question = asked;
        let answer: typeof first | null | undefined = first;
        for (;;) {
            const said = await Promise.resolve(answer).catch(() => null);
            if (!isOurs()) return;
            if (!isSilent(said)) {
                this.settle();
                return then(said ?? null);
            }
            // Out of sight, nothing else opens in his pocket.
            if (!document.hidden && this.host.anotherVersion()) break;
            answer = askAgain();
        }
        this.settle();
        // Its place first: the other copy may be the same account's.
        await leaveFilm(url);
        if (isOurs()) this.host.silent(SILENT_SOON_S);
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
