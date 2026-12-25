import type {
    AudioRelayAudioTrack,
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelaySubtitleTrack,
} from '@iptvnator/shared/interfaces';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import {
    elementLocale,
    filmSubtitleLabel,
} from '../web-video-support/web-video-film-subtitle-label';
import type { AudioRelayBridge } from './html-video-audio-relay-bridge';
import { relaySoundLines } from './html-video-wanted-sound';

/**
 * C416 A — the film's language on the phone (Hugo, 8 Dec 2026 at 22:48:
 * « B , fait aussi l'audio dutelephone »; the design: `notes/JOURNAL.md`,
 * « ### C416 »). Chrome on a phone has no `video.audioTracks`: it plays the
 * first sound of the file and lists none. The PC reads the film's tracks
 * when ⚙ opens (1 MB at most, no relay yet) — or with the relay's opening —
 * and the « Language » menu lists them; choosing one restarts the film
 * through the PC's relay, at the second reached, with that one sound only
 * (`-map 0:a:N`).
 */

/** Films whose chosen sound the session keeps, as the soundless ones. */
export const FILM_AUDIO_CHOICES_KEPT = 40;

/**
 * The sound chosen per film this session (its address carries the account's
 * password: in memory only). A resume, the next episode's relaunch of the
 * same address, plays it again through the relay.
 */
const filmAudioChoices = new Map<string, number>();

/** `track` is the `-map 0:a:N` index; 0, the film's first, forgets it. */
export function rememberFilmAudio(url: string, track: number): void {
    filmAudioChoices.delete(url);
    if (track <= 0) return;
    filmAudioChoices.set(url, track);
    if (filmAudioChoices.size > FILM_AUDIO_CHOICES_KEPT) {
        const oldest = filmAudioChoices.keys().next();
        if (!oldest.done) filmAudioChoices.delete(oldest.value);
    }
}

export function rememberedFilmAudio(url: string): number {
    return filmAudioChoices.get(url) ?? 0;
}

/** The tests empty the session's memory after each of theirs. */
export function forgetFilmAudios(): void {
    filmAudioChoices.clear();
}

/** What the PC needs to reach the film: its address and its headers. */
export function filmPayload(source: {
    readonly url: string;
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
}): AudioRelayOpenPayload {
    return {
        url: source.url,
        userAgent: source.userAgent || null,
        referer: source.referer || null,
        origin: source.origin || null,
    };
}

/** The element lists its own sound tracks (the PC's Chromium). */
export function listsOwnAudioTracks(video: HTMLVideoElement): boolean {
    return (video as { audioTracks?: unknown }).audioTracks !== undefined;
}

/** How many sound tracks the element lists; null: it cannot list them. */
export function ownSoundTracks(video: HTMLVideoElement): number | null {
    const { audioTracks } = video as { audioTracks?: { length?: number } };
    return typeof audioTracks?.length === 'number' ? audioTracks.length : null;
}

/** What the film's sounds need of the relay (`HtmlVideoAudioRelay`). */
export interface RelayFilmAudioHost {
    readonly video: HTMLVideoElement;
    /** The film watched, as the PC reaches it; null: none. */
    readonly film: () => AudioRelayOpenPayload | null;
    /** The relay playing it (its chosen sound is set here); null: as it is. */
    readonly relayed: () => {
        offsetSeconds: number;
        audioTrack?: number;
    } | null;
    /** A relay is opening: a choice meanwhile would open another. */
    readonly opening: () => boolean;
    readonly bridge: () => AudioRelayBridge | null;
    /** The relayed film restarts at a second of it, with its sound. */
    readonly seek: (seconds: number) => void;
    /** The film played as it is moves to the relay; true when it did. */
    readonly takeOver: () => Promise<boolean>;
    readonly onChange: () => void;
}

/**
 * 3R-TEL-SOUS-TITRES-EMBLEE-F5: ⚙'s lines of the film's subtitles before the
 * relay, named as the relay's tracks will be; `wanted`, the one chosen while
 * the relay opens. Their ids are the film's indexes (`-map 0:s:N`).
 */
export function filmSubtitleLines(
    listed: readonly AudioRelaySubtitleTrack[],
    locale: string,
    wanted: number | null
): PlayerTrack[] {
    return listed.map((track) => ({
        id: track.index,
        label: filmSubtitleLabel(track, locale),
        selected: track.index === wanted,
        ...(track.language ? { language: track.language } : {}),
        ...(track.picture ? { picture: true } : {}),
    }));
}

/** The film's sound tracks the PC read, and the one the phone plays. */
export class RelayFilmAudio {
    private url: string | null = null;
    private listed: readonly AudioRelayAudioTrack[] | null = null;
    /** 3R-TEL-SOUS-TITRES-EMBLEE-F5: its subtitles, by the same read. */
    private subtitles: readonly AudioRelaySubtitleTrack[] | null = null;
    /** Told with `subtitles`, read only beside an empty list of them. */
    private pictures = false;
    /** The PC answered ⚙ for this film: never asked twice. */
    private answered = false;
    private subtitleWanted: number | null = null;
    private chosen = 0;
    private asking = false;
    private generation = 0;

    constructor(private readonly host: RelayFilmAudioHost) {}

    /** Another film (`url`), or none: its own list and choice. */
    reset(url: string | null): void {
        this.generation += 1;
        this.url = url;
        this.listed = null;
        this.subtitles = null;
        this.answered = false;
        this.subtitleWanted = null;
        this.asking = false;
        this.chosen = url ? rememberedFilmAudio(url) : 0;
    }

    /** The film's subtitles the PC read; null while unread. */
    filmSubtitles(): readonly AudioRelaySubtitleTrack[] | null {
        return this.ownSounds() ? null : this.subtitles;
    }

    /** 3R-MENU-SOUS-TITRES-EN-IMAGE: what ⚙ says of a film with none to show. */
    noSubtitleState(): 'none' | 'pictures' {
        return this.pictures ? 'pictures' : 'none';
    }

    /**
     * What the PC answered of them, to ⚙ or with the relay's opening: ⚙ has
     * nothing more to ask then. Unread: what was known stays.
     */
    takeSubtitles(
        answer: Pick<
            AudioRelayFilmTracks,
            'subtitleTracks' | 'pictureSubtitlesOnly'
        >
    ): void {
        if (!answer.subtitleTracks) return;
        this.subtitles = answer.subtitleTracks;
        this.pictures = answer.pictureSubtitlesOnly === true;
    }

    /** ⚙'s lines of them before the relay; none while unread or relayed. */
    subtitleLines(): PlayerTrack[] {
        const listed = this.filmSubtitles();
        if (!listed || this.host.relayed()) return [];
        const locale = elementLocale(this.host.video);
        return filmSubtitleLines(listed, locale, this.subtitleWanted);
    }

    /** The line chosen, checked while its relay opens; null: given back. */
    wantSubtitle(index: number | null): void {
        this.subtitleWanted = index;
    }

    /**
     * 3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5: ⚙'s read is on its way — the
     * panel says so, with no line to touch before the film's own ones.
     */
    reading(): boolean {
        return this.asking;
    }

    /** The `-map 0:a:N` the relay plays; 0: the film's first. */
    get choice(): number {
        return this.chosen;
    }

    /**
     * The relay's opening told the tracks: no need to ask the PC again — the
     * same PC, serving this page, reads the subtitles the same way, so an
     * opening that named none means a second read names none either (C423 B:
     * no second read).
     */
    take(tracks: readonly AudioRelayAudioTrack[]): void {
        this.listed = tracks;
        this.answered = true;
    }

    /**
     * The « Language » menu's lines; none while unread, or a single one,
     * nor where the element lists its own (the PC). The one checked is the
     * sound heard: the relay's, or the film's first.
     */
    menu(): PlayerTrack[] {
        const listed = this.listed;
        if (!listed || listed.length < 2 || this.ownSounds()) return [];
        // C423 B: the same lines the wanted sound is found among.
        return relaySoundLines(listed, this.playing());
    }

    /**
     * ⚙ opened: the PC reads the film's tracks once — not at each start, so
     * no connection to the provider until then; a relayed film got them with
     * its opening. A failure leaves them unread: the next ⚙ asks again.
     * The panel is told of the read's start and of its end, failed or not.
     */
    list(): void {
        const host = this.host;
        const film = host.film();
        const bridge = host.bridge();
        const ask = bridge?.listAudioRelayTracks;
        if (!film || this.answered || this.asking) return;
        if (this.ownSounds() || host.relayed() || host.opening()) return;
        if (typeof ask !== 'function') return;
        this.asking = true;
        const generation = this.generation;
        const ended = (answer: AudioRelayFilmTracks | null) => {
            if (generation !== this.generation) return;
            this.asking = false;
            if (answer) {
                this.answered = true;
                this.listed = answer.audioTracks;
                // 3R-TEL-SOUS-TITRES-EMBLEE-F5: ⚙ names them at once.
                this.takeSubtitles(answer);
            }
            host.onChange();
        };
        ask.call(bridge, film).then(ended, () => ended(null));
        host.onChange();
    }

    /**
     * The menu chose `id`. The relayed film restarts with it at the second
     * reached; a film played as it is moves to the relay there (paused if it
     * was). The sound heard already is only kept for the film's next start.
     * A refused relay gives the choice of before back.
     */
    select(id: number): void {
        const host = this.host;
        const known = this.listed?.some((track) => track.index === id);
        if (!known || !host.film() || host.opening() || this.ownSounds())
            return;
        const before = this.chosen;
        this.set(id);
        if (id === this.playing()) return host.onChange();
        const relayed = host.relayed();
        if (relayed) {
            relayed.audioTrack = id;
            host.seek(relayed.offsetSeconds + host.video.currentTime);
            return;
        }
        const generation = this.generation;
        host.onChange();
        void host.takeOver().then((taken) => {
            if (taken || generation !== this.generation) return;
            this.set(before);
            host.onChange();
        });
    }

    /** The choice played (or given back), kept for the film's address. */
    private set(track: number): void {
        this.chosen = track;
        if (this.url) rememberFilmAudio(this.url, track);
    }

    /** The sound heard: the relay's chosen one, or the film's first. */
    private playing(): number {
        return this.host.relayed()?.audioTrack ?? 0;
    }

    private ownSounds(): boolean {
        return listsOwnAudioTracks(this.host.video);
    }
}
