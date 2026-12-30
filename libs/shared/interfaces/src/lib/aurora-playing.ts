import type { AuroraOthersSeenAgo } from './aurora-others-seen';
import type { AuroraPlayingFilm, AuroraPhoneFilm } from './aurora-playing-film';

/**
 * T3, step 5 (« le téléphone lit »): Hugo's plan has one place, and a phone's
 * video goes to the provider without passing by the PC's server — so the PC
 * would not know the phone reads, and one of its downloads could take the
 * place. The phone says what it reads to the PC's server, renewed while it
 * reads; the server keeps it in memory only, a while, and the PC hands it to
 * its page.
 */
/** The route, as the server's write hook names it to the PC (`changed`). */
export const AURORA_PLAYING_PATH = '/v1/aurora/playing';
export const AURORA_PLAYING_TTL_MS = 45_000;
/** The phone says it again this often while it reads. */
export const AURORA_PLAYING_RENEW_MS = 15_000;
/** At most this many streams per device, each this long at most. */
export const AURORA_PLAYING_MAX_STREAMS = 4;
export const AURORA_PLAYING_MAX_URL = 2048;
/**
 * C407 D: how long the server keeps a stream a device SAID it stopped — the
 * provider still counts it ~5 min (305 to 307 s, measured), and the PC's
 * « Compte plein » takes it for its own as long as its own stops
 * (`RELEASED_STREAM_GRACE_MS`, which a test keeps no longer than this).
 */
export const AURORA_PLAYING_STOPPED_MS = 6 * 60_000;

/** What a device sends: its streams now; none, it stopped. */
export interface AuroraPlayingReport {
    device: string;
    urls: string[];
    /**
     * 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1 (the 1st window, 22 Dec 2026, after
     * his film was cut by a parent on the same account): of `urls`, those
     * that hold no place there — the provider cut them for somebody else, or
     * refused them. Absent: each holds one, or an older phone.
     */
    lost?: string[];
    /**
     * The accounts this device saw somebody else on this evening, itself
     * (`aurora-others-seen.ts`). Absent: nobody, or an older phone.
     */
    seen?: AuroraOthersSeenAgo[];
    /**
     * Idea 174, the other way: the film or episode its player holds open,
     * read or not, for its PC's Home. Absent: none, or an older phone.
     */
    film?: AuroraPlayingFilm;
}

/** A stream a device said it stopped, this long ago (the server's clock). */
export interface AuroraPlayingStop {
    url: string;
    agoMs: number;
}

/** What the server answers: every device's streams, and when the first ends. */
export interface AuroraPlayingState {
    urls: string[];
    /** Milliseconds until the first report runs out; null: none kept. */
    expiresInMs: number | null;
    /**
     * 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1: of `urls`, those no device holds a
     * place with. Absent: none, or an older server.
     */
    lost?: string[];
    /**
     * C407 D: the streams a device said it stopped (never one whose report
     * ran out), `AURORA_PLAYING_STOPPED_MS` at most. Absent: an older server.
     */
    stopped?: AuroraPlayingStop[];
    /**
     * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B):
     * what the PC's players read now, as its page gave it — for its phone's
     * « Compte plein » to say « ton PC »; never to the PC itself (`?except=pc`).
     * Absent: the PC reads nothing, or an older server.
     */
    pc?: string[];
    /**
     * 3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1: the places the provider took back a
     * moment ago from the PC's films and downloads, as its page gave them: the
     * phone's own stops from before hide whoever took them. Never to the PC
     * itself. Absent: none, or an older server.
     */
    pcLost?: AuroraPlayingStop[];
    /**
     * The accounts somebody else was seen on this evening, by a phone or, for
     * a phone, by the PC (`aurora-others-seen.ts`). Absent: nobody, or an
     * older server.
     */
    othersSeen?: AuroraOthersSeenAgo[];
    /**
     * Idea 174: the film or episode the PC plays now, for its phone's Home
     * (« Sur ton PC »); never to the PC itself. Absent: none, or an older
     * server.
     */
    pcFilm?: AuroraPlayingFilm;
    /**
     * Idea 174, the other way: the film a phone plays, the last one started
     * of several, for the PC's Home (« Sur ton téléphone »); to the PC alone
     * (`?except=pc`). Absent: none, or an older server.
     */
    phoneFilm?: AuroraPhoneFilm;
}

/**
 * The page's side on the PC: the main process sets the global, then fires
 * the event; a service reads the global (it may come before the service).
 */
export const AURORA_ELSEWHERE_PLAYING_EVENT = 'aurora-elsewhere-playing';
export const AURORA_ELSEWHERE_PLAYING_GLOBAL = '__auroraElsewherePlaying';
/** C407 D: the phone's said stops, `{ url, at }` (the PC's clock), same event. */
export const AURORA_ELSEWHERE_STOPPED_GLOBAL = '__auroraElsewhereStopped';
/** Of what the phone reads, what holds no place (`lost`), same event. */
export const AURORA_ELSEWHERE_LOST_GLOBAL = '__auroraElsewhereLost';
/** Who the phone saw on an account, `{ username, at }` (the PC's clock), same event. */
export const AURORA_ELSEWHERE_SEEN_GLOBAL = '__auroraElsewhereSeen';

/** A stop as the page keeps it: when, on the PC's clock. */
export interface AuroraElsewhereStop {
    url: string;
    at: number;
}

/** At most this many said stops kept or read: 16 devices' 4 streams each. */
export const AURORA_PLAYING_MAX_STOPPED = 16 * AURORA_PLAYING_MAX_STREAMS;

/** A device's name on the server: a phone's, made once and kept. */
export const AURORA_PLAYING_DEVICE_PATTERN = /^[\w-]{1,64}$/;
/** Where a phone keeps its name (`aurora-playing-report.ts`). */
export const AURORA_PLAYING_DEVICE_KEY = 'aurora-playing-device';
/**
 * C407 D, the other way: the PC's own stops — its players' and the streams
 * its probes opened —, which its page gives its server, go by this name. A
 * phone never reports under it (the server refuses), and the PC reads the
 * route without it (`?except=`): it counts its own stops itself.
 */
export const AURORA_PLAYING_PC_DEVICE = 'pc';
/** The query that leaves a device's own streams and stops out of the answer. */
export const AURORA_PLAYING_EXCEPT_QUERY = 'except';

function isPlayingUrl(url: unknown): url is string {
    return (
        typeof url === 'string' &&
        url.length <= AURORA_PLAYING_MAX_URL &&
        /^https?:\/\//i.test(url)
    );
}

/** The streams in a global or a body: http(s) addresses, each once. */
export function parseAuroraPlayingUrls(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const urls = new Set<string>();
    for (const url of value) if (isPlayingUrl(url)) urls.add(url);
    return [...urls];
}

/**
 * C407 D: the said stops in the server's body (`agoMs`) — one per stop, as
 * this app counts its own (`PlayingStreamsService.stoppedWithin`): the same
 * film stopped twice held two places.
 */
export function parseAuroraPlayingStopped(value: unknown): AuroraPlayingStop[] {
    return parseStops(value, 'agoMs').map(({ url, time }) => ({
        url,
        agoMs: time,
    }));
}

/** C407 D: the said stops in the page's global (`at`), one per stop. */
export function parseAuroraElsewhereStops(
    value: unknown
): AuroraElsewhereStop[] {
    return parseStops(value, 'at').map(({ url, time }) => ({ url, at: time }));
}

function parseStops(
    value: unknown,
    key: 'agoMs' | 'at'
): { url: string; time: number }[] {
    if (!Array.isArray(value)) return [];
    const stops: { url: string; time: number }[] = [];
    for (const entry of value) {
        if (stops.length >= AURORA_PLAYING_MAX_STOPPED) break;
        const { url, [key]: time } = (entry ?? {}) as Record<string, unknown>;
        if (
            isPlayingUrl(url) &&
            typeof time === 'number' &&
            Number.isFinite(time) &&
            time >= 0
        )
            stops.push({ url, time });
    }
    return stops;
}
