import {
    MpegTsPlaybackStage,
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
    SHAKA_ERROR_CODE,
} from '@iptvnator/playback/util';
import {
    type Channel,
    isLocalFilmUrl,
    phoneApp,
    type PhoneFilmSilence,
} from '@iptvnator/shared/interfaces';
import {
    announcedSoundIsDropped,
    forgetSoundlessFilm,
    isSoundlessFilm,
    rememberSoundlessFilm,
} from '../html-video-player/html-video-audio-relay-sound';
import {
    isNoPictureFilm,
    pictureNeedsRewrap,
    rememberNoPictureFilm,
} from '../html-video-player/html-video-no-picture';
import {
    type AskPlaceBeforeRestart,
    PlaceBeforeRestart,
} from '../web-video-support/place-before-restart';
import type { HtmlVideoPhone } from './html-video-phone';
import type { FilmHeaders } from './phone-video.model';

/** How many films the session keeps of each kind, the oldest forgotten. */
export const PHONE_FILMS_KEPT = 40;

/** In memory only: an address carries the account's password. */
class Films {
    private readonly urls = new Set<string>();

    add(url: string): void {
        this.urls.delete(url);
        this.urls.add(url);
        if (this.urls.size <= PHONE_FILMS_KEPT) return;
        const [oldest] = this.urls;
        this.urls.delete(oldest);
    }

    has(url: string): boolean {
        return this.urls.has(url);
    }

    clear(): void {
        this.urls.clear();
    }
}

/** The page's own player could not read them at all. */
const unreadable = new Films();
/** Android's player could not open them. */
const refused = new Films();
/** Several sounds, or subtitles: the page would play one, and list none. */
const unlisted = new Films();
/** The page plays all there is of them. */
const plain = new Films();

/** The tests empty the session's memory after each of theirs. */
export function forgetPhoneFilms(): void {
    unreadable.clear();
    refused.clear();
    unlisted.clear();
    plain.clear();
}

/** What another player may read where the page's cannot (`phone.js`, too). */
const UNREADABLE: readonly PlaybackDiagnosticCode[] = [
    PlaybackDiagnosticCode.UnsupportedCodec,
    PlaybackDiagnosticCode.UnsupportedContainer,
    PlaybackDiagnosticCode.MediaDecodeError,
    // A page only reads what a server lets pages read: no player has that rule (4.50).
    PlaybackDiagnosticCode.BrowserAccessError,
];

/**
 * mpegts.js had its media in hand when Chromium refused a track of it (a Dolby
 * sound): its server refused nothing, and its connection is still open.
 */
const wasRead = ({ mpegTs }: PlaybackDiagnostic) =>
    mpegTs?.stage === MpegTsPlaybackStage.MediaSource;

/**
 * Shaka (DASH) got no answer, and has nothing to show. Its server lets no page
 * read it, or cannot be reached: Shaka has one word for both, where hls.js says
 * which. No player has the first rule (4.23). Later on, it is a cut.
 */
const neverAnswered = (
    { shaka }: PlaybackDiagnostic,
    { readyState }: HTMLVideoElement
) => shaka?.engineCode === SHAKA_ERROR_CODE.HTTP_ERROR && readyState === 0;

/** A control character could smuggle another header in: thrown away, as on the PC. */
const CONTROL = /\p{Cc}/u;

function headerValue(said: string | null | undefined): string {
    const value = said?.trim() ?? '';
    return CONTROL.test(value) ? '' : value;
}

function originOf(address: string): string {
    try {
        return new URL(address).origin;
    } catch {
        return '';
    }
}

/**
 * APK-MOBILE.md, 4.22: what a channel's list, or its account, says to send with
 * each request. As on the PC (`request-header-overrides.service.ts`), « Origin »
 * is its « Referer »'s when nothing says it.
 */
export function headersOf(
    http: Partial<Channel['http']> | null | undefined
): FilmHeaders {
    const referer = headerValue(http?.referrer);
    const said = {
        'User-Agent': headerValue(http?.['user-agent']),
        Referer: referer,
        Origin: headerValue(http?.origin) || originOf(referer),
    };
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(said)) {
        if (value) headers[name] = value;
    }
    return headers;
}

/** No page can send them: asked for by it, the film would be refused. */
export function wantsHeaders(headers: FilmHeaders | undefined): boolean {
    return !!headers && Object.keys(headers).length > 0;
}

/** What is known of a film before any of it loads. */
export interface FilmToOpen {
    readonly url: string;
    readonly headers?: FilmHeaders;
    /** As its provider announces them. */
    readonly audioCodec?: string | null;
    readonly videoNalLengthSize?: number | null;
}

/** Its provider's, in the one container that says its languages at its start. */
const COUNTED = /^https?:[^?#]*\.mkv(?:[?#]|$)/i;

/**
 * The page could play this one, and would say nothing of its other sounds nor
 * of its subtitles: the app counts them first ({@link PhoneFilms.countsFirst}).
 * Known already, or an app from before: nothing to ask.
 */
export function isToCount(url: string): boolean {
    const app = phoneApp();
    if (!app?.player || !app.filmLanguages || !COUNTED.test(url)) return false;
    return !plain.has(url) && !refused.has(url);
}

/** What {@link PhoneFilms.countsFirst} found of a film. */
export interface FilmCounted {
    /** Than the page would list: {@link PhoneFilms.playWhole} is next. */
    readonly more: boolean;
    /** Where the page loads it (`PhoneFilmLanguages`); none: as always. */
    readonly address?: string;
}

/**
 * A programme kept on the phone (6.5): one stream, « .ts ». The page would play
 * it from its start and jump nowhere in it (mpegts.js); Android's player jumps.
 */
function isKeptStream(url: string): boolean {
    return (
        isLocalFilmUrl(url) &&
        resolvePlaybackUrlSourceKind(url) === PlaybackSourceKind.MpegTs
    );
}

/** The page cannot ask for it, read it, or not whole: its sounds, its picture. */
function pageFailsOn(film: FilmToOpen, video: HTMLVideoElement): boolean {
    const { url, headers, audioCodec, videoNalLengthSize } = film;
    return (
        wantsHeaders(headers) ||
        unreadable.has(url) ||
        isSoundlessFilm(url) ||
        isNoPictureFilm(url) ||
        unlisted.has(url) ||
        isKeptStream(url) ||
        pictureNeedsRewrap(videoNalLengthSize) ||
        announcedSoundIsDropped(audioCodec, video)
    );
}

/**
 * Before its player is drawn: Android's will take it ({@link PhoneFilms.takes}).
 * Asked by the page too (`FilmAhead`), it would hold two places.
 */
export function isAndroidsToOpen(
    film: FilmToOpen,
    video: HTMLVideoElement
): boolean {
    const there = phoneApp()?.player === true;
    return there && !refused.has(film.url) && pageFailsOn(film, video);
}

export interface PhoneFilmsHost {
    readonly phone: Pick<HtmlVideoPhone, 'isThere' | 'plays' | 'refused'>;
    readonly video: () => HTMLVideoElement;
    /** Its address; null: the page's alone, as a channel given as a list. */
    readonly film: () => string | null;
    /** {@link headersOf}; none for a film of the phone's own. */
    readonly headers: () => FilmHeaders;
    readonly isLive: () => boolean;
    /** Its sound and its picture, as its provider announces them. */
    readonly audioCodec: () => string | null;
    readonly videoNalLengthSize: () => number | null;
    /** Where the view above wants the film. */
    readonly startTime: () => number;
    readonly askPlace: () => AskPlaceBeforeRestart | null;
    /** The same film again, at that second: {@link PhoneFilms.takes} is asked. */
    readonly play: (at: number) => void;
    /** A failure nobody makes up for. */
    readonly say: (issue: PlaybackDiagnostic) => void;
}

/**
 * APK-MOBILE.md, 4.19: which films Android's player takes in the phone app —
 * those the page's own player cannot read, or plays without their sound or
 * their picture, or whose other sounds and subtitles it lists nowhere (Hugo,
 * 29 Dec 2026). Every other film stays with the page. A channel too (4.24),
 * but only once it was seen so: what its provider announces is not read.
 * And at once, either of them, when its provider wants headers (4.22); a
 * programme kept on the phone, too (6.5).
 *
 * A film changes hands at the second it had reached, once each way at most:
 * what one player could not do is remembered for the session.
 */
export class PhoneFilms {
    /** Where the film changed hands; null: it starts where it is wanted. */
    private at: number | null = null;
    /** Android never showed it: the page keeps it, until it is chosen again. */
    private kept = false;
    private question: PlaceBeforeRestart | null = null;

    constructor(private readonly host: PhoneFilmsHost) {}

    /** Something opens. `at`: said by {@link PhoneFilmsHost.play} alone. */
    opens(at: number | null = null): void {
        this.question?.drop();
        this.question = null;
        if (at === null) this.kept = false;
        this.at = at;
    }

    startTime(): number {
        return this.at ?? this.host.startTime();
    }

    /** It changes players on the way: the other one just let it go. */
    changedHands(): boolean {
        return this.at !== null;
    }

    /** Asked before anything loads: Android's player opens this one. */
    takes(): boolean {
        const url = this.reachable();
        if (url === null) return false;
        const { host } = this;
        const announced = !host.isLive() && {
            audioCodec: host.audioCodec(),
            videoNalLengthSize: host.videoNalLengthSize(),
        };
        const film = { url, headers: host.headers(), ...announced };
        return pageFailsOn(film, host.video());
    }

    /** The phone app: a list played mute asks for its one stream (`takes`). */
    isThere(): boolean {
        return this.host.phone.isThere();
    }

    /** The page has it, and Android could: its sound is worth watching. */
    mayTake(): boolean {
        return this.reachable() !== null && !this.host.phone.plays();
    }

    /** Before the page loads it. Null: there is nothing to ask. */
    countsFirst(
        patience: number
    ): Promise<FilmCounted | PhoneFilmSilence> | null {
        const url = this.reachable();
        if (url === null || this.host.isLive() || !isToCount(url)) return null;
        const count = phoneApp()?.filmLanguages?.(url, patience);
        if (!count) return null;
        return count.then(
            (found) => {
                if (!found) return { more: false };
                if ('silent' in found) return found;
                const more = found.sounds > 1 || found.subtitles > 0;
                if (!more) plain.add(url);
                return { more, address: found.address };
            },
            () => ({ more: false })
        );
    }

    /** The page plays it without one of these. True: Android has it now. */
    playWhole(missing: 'sound' | 'picture' | 'languages'): boolean {
        const url = this.reachable();
        if (url === null || this.host.phone.plays()) return false;
        if (missing === 'languages') unlisted.add(url);
        else if (missing === 'sound') rememberSoundlessFilm(url);
        else rememberNoPictureFilm(url);
        this.host.play(this.place());
        return true;
    }

    /**
     * Android's player never showed a picture of a channel the page did: the
     * page has it again. False: the page cannot read it, nor ask for it.
     */
    takesBack(): boolean {
        const url = this.host.film();
        if (url === null || unreadable.has(url)) return false;
        if (wantsHeaders(this.host.headers())) return false;
        this.kept = true;
        // Chosen again, its picture comes from the page, at once.
        forgetSoundlessFilm(url);
        this.host.play(this.place());
        return true;
    }

    /** The phone, unlocked, opens it again: no choice, still the page's. */
    keptAt(): number | undefined {
        return this.kept ? 0 : undefined;
    }

    /** True: the other player is tried, and there is nothing to say yet. */
    makesUpFor(issue: PlaybackDiagnostic): boolean {
        const url = this.reachable();
        if (url === null) return false;
        if (this.host.phone.plays()) {
            if (!this.host.phone.refused()) return false;
            refused.add(url);
            // Without its sound, it plays in the page; unreadable, nowhere.
            if (unreadable.has(url)) return false;
            this.host.play(this.place());
            return true;
        }
        // A server that answered without a byte: no player finds more there.
        if (issue.sourceAnsweredEmpty) return false;
        const isUnreadable =
            UNREADABLE.includes(issue.code) ||
            neverAnswered(issue, this.host.video());
        if (!isUnreadable) return false;
        this.askThenPlay(url, issue);
        return true;
    }

    /**
     * Chromium says « not supported » of a connection its server refused, too:
     * asked for again, the film could take the place of whoever holds it.
     * Not when the page was reading it: the place its account counts is ours.
     */
    private askThenPlay(url: string, issue: PlaybackDiagnostic): void {
        const at = this.place();
        this.question?.drop();
        this.question = new PlaceBeforeRestart(
            wasRead(issue) ? async () => 'free' : this.host.askPlace()
        );
        this.question.before({
            restart: () => {
                unreadable.add(url);
                this.host.play(at);
            },
            tryLater: () => false,
            fail: () => this.host.say(issue),
        });
    }

    /** The film's address, where Android's player may still take it. */
    private reachable(): string | null {
        const url = this.host.film();
        if (!url || this.kept || refused.has(url)) return null;
        return this.host.phone.isThere() ? url : null;
    }

    /**
     * The second it reached; nothing read of it yet, the one it was to. A
     * channel has none: its present.
     */
    private place(): number {
        if (this.host.isLive()) return 0;
        const { readyState, currentTime } = this.host.video();
        return readyState > 0 ? currentTime : this.startTime();
    }
}
