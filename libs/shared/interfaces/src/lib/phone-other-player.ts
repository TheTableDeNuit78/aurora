import type { PlaybackPositionData } from './playback-position.interface';
import type {
    PlayerContentInfo,
    ResolvedPortalPlayback,
} from './portal-playback.interface';
import { isRefusalClip, leastTitleSeconds } from './refusal-clip';

/** Pauses and waits of a film watched to its end in another player. */
const PAUSES_MAX_SECONDS = 600;

/** A pause this long may have given the place away (`LONG_PAUSE_MS`). */
const LONG_PAUSE_SECONDS = 180;

/**
 * A title handed to the phone's other player (VLC), as the app keeps it until
 * that player is closed, then says it again with where it stopped
 * (`OtherPlayer.java`): the page may have been closed meanwhile. The PC's app
 * says it the same way (`vlc-place.ts`).
 */
export interface PhoneHandedFilm {
    readonly url: string;
    readonly content: PlayerContentInfo;
    /** Where it was handed over from. */
    readonly startSeconds: number;
    /** Its length, by what is known before it plays; 0: nobody knows. */
    readonly durationSeconds: number;
    /** When it was handed over: a phone's sleep is a pause too. */
    readonly handedAt?: number;
    /**
     * What the history keeps of it, by the sheet it left from. None from our
     * own player: its start holds it (`PlaybackHistoryGate`).
     */
    readonly seen?: unknown;
}

/** That title back, at the place to write. */
export interface PhoneFilmBack {
    readonly film: PhoneHandedFilm;
    readonly position: PlaybackPositionData;
    /** When the other player was closed (`Date.now()`). */
    readonly at: number;
    /**
     * He closed it while it was read, or saw it to its end: its provider still
     * counts it for minutes, as one closed here. Not said of a film left in
     * pause for long: somebody may have taken its place.
     */
    readonly wasRead: boolean;
}

/**
 * The words the app keeps for the page; null: nothing is awaited back, the
 * title has no place of its own (a live channel, a file).
 */
export function phoneHandedFilm(
    {
        streamUrl,
        startTime,
        contentInfo,
        knownDurationSeconds,
    }: Pick<
        ResolvedPortalPlayback,
        'streamUrl' | 'startTime' | 'contentInfo' | 'knownDurationSeconds'
    >,
    seen?: unknown
): string | null {
    if (!contentInfo) return null;
    const film: PhoneHandedFilm = {
        url: streamUrl,
        content: contentInfo,
        startSeconds: startTime ?? 0,
        durationSeconds: knownDurationSeconds ?? 0,
        handedAt: Date.now(),
        seen,
    };
    return JSON.stringify(film);
}

/** Where a title handed over is, in the player it went to. */
export interface HandedFilmPlace {
    /** The words given with it (`phoneHandedFilm`). */
    readonly film: string;
    readonly seconds: number;
    /** The file's own length; 0: that player does not say it. */
    readonly fileSeconds: number;
    /** Since when the title was there: the time its device slept left out. */
    readonly since: number;
    readonly at: number;
}

/** The same on his PC, said while the player is open too. */
export interface OtherPlayerPlace extends HandedFilmPlace {
    /** Still there, and already said once. */
    readonly goesOn: boolean;
}

/**
 * The films open in the other players of his PC, all of them each time: one
 * address per window.
 */
export interface OtherPlayerReads {
    /** Read there now: each holds a place of its account. */
    readonly playing: readonly string[];
    /** In pause for long, or over: the window alone is still there. */
    readonly resting: readonly string[];
    /**
     * The one he just closed while it was read, or watched to its end: its
     * provider still counts it for minutes, as one closed here. Not said of a
     * film that stopped by itself: somebody may have taken its place.
     */
    readonly left?: string;
}

/**
 * What an `aurora:app` event says of it. Null: it is another order, or there
 * is nothing to write and the place the title had stays.
 */
export function phoneFilmBack(event: Event): PhoneFilmBack | null {
    const { order, args } = (
        event as CustomEvent<{ order: string; args: unknown[] }>
    ).detail;
    if (order !== 'otherPlayerClosed') return null;
    const [film, seconds, fileSeconds, since, at] = args as [
        string,
        number,
        number,
        number,
        number,
    ];
    return handedFilmBack({ film, seconds, fileSeconds, since, at });
}

/** That title, at the place to write; null: the one it had stays. */
export function handedFilmBack({
    film: said,
    seconds,
    fileSeconds,
    since,
    at,
}: HandedFilmPlace): PhoneFilmBack | null {
    const film = JSON.parse(said) as PhoneHandedFilm;
    const { content, startSeconds, durationSeconds } = film;
    const least = leastTitleSeconds({
        knownDurationSeconds: durationSeconds,
        startTime: startSeconds,
    });
    if (isRefusalClip(fileSeconds, least)) return null;
    if (seconds > 0) {
        const position = {
            ...content,
            positionSeconds: seconds,
            durationSeconds: fileSeconds || durationSeconds || undefined,
        };
        return { film, position, at, wasRead: readUntil(film, seconds, at) };
    }
    // VLC says zero of a film played to its end (it forgets both before it
    // closes), of one cut on the way, and of one closed before it began, or
    // began again after he had left it: open for as long as was left, and
    // hardly more, it was played.
    const left = durationSeconds - startSeconds;
    const pauses = (at - since) / 1000 - left;
    if (durationSeconds <= 0 || left <= 0) return null;
    if (pauses < 0 || pauses > PAUSES_MAX_SECONDS) return null;
    const position = {
        ...content,
        positionSeconds: durationSeconds,
        durationSeconds,
    };
    return { film, position, at, wasRead: true };
}

/**
 * Whether no long pause can hide between the two: open for less than one, or
 * for about what the film moved by. A longer jump, either way, hides them.
 */
function readUntil(
    { handedAt = NaN, startSeconds }: PhoneHandedFilm,
    seconds: number,
    at: number
): boolean {
    const open = (at - handedAt) / 1000;
    const moved = seconds - startSeconds;
    return Math.min(open, Math.abs(open - moved)) < LONG_PAUSE_SECONDS;
}
