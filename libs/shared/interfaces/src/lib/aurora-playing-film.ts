import { AURORA_PLAYING_DEVICE_PATTERN } from './aurora-playing';
import type { PhoneAppFilm } from './phone-app-film';

/**
 * Idea 174 (Hugo's, taken on 22 Dec 2026): « Sur ton PC : le titre —
 * Continuer ici ». A film or an episode plays on the PC; the phone's Home
 * says so, and one touch stops it there and starts it here, at the same
 * second. Never a channel: it has no second to go on from.
 *
 * The PC's page says what plays to its server as it changes (the card), and
 * lets it go when the phone asks (`take-film`, `aurora-tv.ts`): the answer is
 * the film as the phone app keeps its own to open it again (3.14).
 *
 * And the other way: the phone says its film with what it reads
 * (`AuroraPlayingReport`), and the PC's Home says « Sur ton téléphone ».
 */
export interface AuroraPlayingFilm {
    /** As the player writes it: « Insecure · S01E01 ». */
    readonly title: string;
    readonly image?: string;
}

/** The film a phone plays, and the name it goes by, to ask it for it. */
export interface AuroraPhoneFilm extends AuroraPlayingFilm {
    readonly device: string;
}

/**
 * On the PC's page: its phone's film (null: none), set by its main process
 * with what the phone reads, same event (`AURORA_ELSEWHERE_PLAYING_EVENT`).
 */
export const AURORA_PHONE_FILM_GLOBAL = '__auroraPhoneFilm';

/**
 * « Continuer ici » on the PC, at its server (`aurora-phone-film-router.ts`):
 * the phone listens (GET), the PC asks (POST), the phone gives (PUT).
 */
export const AURORA_PHONE_FILM_PATH = '/v1/aurora/playing/take';
/** How long the phone's request stays open; its page gives up at 15 s. */
export const AURORA_PHONE_FILM_HOLD_MS = 10_000;
/** The PC waits this long for the phone to hear, then for its film. */
export const AURORA_PHONE_FILM_WAIT_MS = 8_000;

/** What the phone gives: its film, or null (it plays none any more). */
export interface AuroraPhoneFilmGiven {
    device: string;
    film: PhoneAppFilm | null;
}

/**
 * On the page that plays, the PC's or the phone's: closes the player as its
 * own ✕ does, and promises the film it let go, or null (nothing to go on
 * from). The other device asked for it.
 */
export const AURORA_TAKE_PC_FILM_GLOBAL = '__auroraTakePcFilm';

const MAX_TITLE = 512;
const MAX_ADDRESS = 2048;

const isText = (value: unknown, max: number): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= max;

const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** What a page said it plays, or null: nothing, or not a film. */
export function parseAuroraPlayingFilm(
    value: unknown
): AuroraPlayingFilm | null {
    const film = value as Partial<AuroraPlayingFilm> | null | undefined;
    if (!isText(film?.title, MAX_TITLE)) return null;
    // An http(s) picture only: the other device cannot open a file here.
    return isText(film.image, MAX_ADDRESS) && /^https?:\/\//i.test(film.image)
        ? { title: film.title, image: film.image }
        : { title: film.title };
}

/** The phone's film, with its name, as the PC's server says it. */
export function parseAuroraPhoneFilm(value: unknown): AuroraPhoneFilm | null {
    const film = parseAuroraPlayingFilm(value);
    const device = (value as Partial<AuroraPhoneFilm> | null)?.device;
    return film &&
        typeof device === 'string' &&
        AURORA_PLAYING_DEVICE_PATTERN.test(device)
        ? { ...film, device }
        : null;
}

/**
 * The film a page let go, or null when it is not one: its page is one of the
 * app's (`/workspace/…`), the same on the PC and on its phone.
 */
export function parseTakenPcFilm(value: unknown): PhoneAppFilm | null {
    const film = value as Partial<PhoneAppFilm> | null | undefined;
    const position = film?.position;
    return isText(film?.playlistId, MAX_TITLE) &&
        isText(film.url, MAX_ADDRESS) &&
        film.url.startsWith('/workspace/') &&
        isCount(film.at) &&
        isCount(position?.contentXtreamId) &&
        isCount(position.positionSeconds) &&
        (position.contentType === 'vod' || position.contentType === 'episode')
        ? (film as PhoneAppFilm)
        : null;
}

/** The same film, its account by its other id: its sheet's address and state too. */
export function withFilmAccount(film: PhoneAppFilm, id: string): PhoneAppFilm {
    if (id === film.playlistId) return film;
    const written = (text: string) => JSON.stringify(text).slice(1, -1);
    return JSON.parse(
        JSON.stringify(film).split(written(film.playlistId)).join(written(id))
    );
}
