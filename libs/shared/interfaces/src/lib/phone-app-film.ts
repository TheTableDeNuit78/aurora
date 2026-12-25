import { phoneApp } from './phone-app';
import { phoneAppPage } from './phone-app-page';
import type { PlaybackPositionData } from './playback-position.interface';

/** In the state of the history entry a phone's full player adds over its sheet's. */
export const FULL_PLAYER_STATE_KEY = 'auroraMiniPlayerFull';

/** The film that plays, as the phone app keeps it to open it again (`Reopen.java`). */
export interface PhoneAppFilm {
    readonly playlistId: string;
    readonly position: PlaybackPositionData;
    /** When it was there (`Date.now()`). */
    readonly at: number;
    /** The history entry it plays on: its sheet's, or the full player's over it. */
    readonly url: string;
    readonly state: unknown;
}

export interface PhoneAppFilmTeller {
    /** `exact`: this very second, not up to `STEP_SECONDS` behind. */
    tell(
        playlistId: string,
        position: PlaybackPositionData,
        exact?: boolean
    ): void;
    /** Its player is closed: nothing to open again. */
    forget(): void;
}

/**
 * The app may be closed in front of the user, the page with no time to write
 * anything: what it was told last is what comes back, 5 s behind at most
 * (APK-MOBILE.md, 3.14).
 */
const STEP_SECONDS = 4;

/**
 * Whose film the app holds. A small player and another sheet's each have their
 * own teller: closing the one must not forget the other's.
 */
let holder: object | null = null;

/** What it was told last, told to an app or not: a PC's page has none. */
let told: PhoneAppFilm | null = null;

/** While a film is let go: its teller's last word, before it forgets it. */
let taking: ((film: PhoneAppFilm) => void) | null = null;

/** One for each position writer; in a browser, it is only kept. */
export function createPhoneAppFilmTeller(): PhoneAppFilmTeller {
    const self = {};
    let entry: Pick<PhoneAppFilm, 'url' | 'state'> | null = null;
    let last: PlaybackPositionData | null = null;

    return {
        tell(playlistId, position, exact = false) {
            const moved =
                holder !== self ||
                last?.contentXtreamId !== position.contentXtreamId
                    ? Infinity
                    : Math.abs(position.positionSeconds - last.positionSeconds);
            if (moved < (exact ? 1 : STEP_SECONDS)) return;
            const { location, history } = phoneAppPage();
            // An episode that follows in the small player starts over any
            // page: its sheet is the one the player was last full on.
            if (!entry || history.state?.[FULL_PLAYER_STATE_KEY] === true) {
                entry = {
                    url: location.pathname + location.search + location.hash,
                    state: history.state,
                };
            }
            holder = self;
            last = position;
            const film: PhoneAppFilm = {
                playlistId,
                position,
                at: Date.now(),
                ...entry,
            };
            told = film;
            taking?.(film);
            // A string: the app keeps it as it is, and hands it back so.
            phoneApp()?.tell('film', JSON.stringify(film));
        },
        forget() {
            last = null;
            if (holder !== self) return;
            holder = null;
            told = null;
            phoneApp()?.tell('film', null);
        },
    };
}

/**
 * Idea 174: closes the player (`close`, at once) and answers the film it was
 * at, its last second included — a player tells it on its way out, then
 * forgets it. Null: it had not played yet, or was no film.
 */
export function letGoFilm(close: () => void): PhoneAppFilm | null {
    let film = told;
    taking = (last) => (film = last);
    try {
        close();
    } finally {
        taking = null;
    }
    return film;
}

/** The film opened again was left before it played; one that plays has its teller. */
export function forgetUnplayedPhoneAppFilm(): void {
    if (!holder) phoneApp()?.tell('film', null);
}
