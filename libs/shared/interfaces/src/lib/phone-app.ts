import type {
    ElectronBridgeApi,
    ElectronBridgePicturePlace,
    ElectronBridgePictureStill,
} from './electron-api.interface';
import type {
    AudioRelayFilmTracks,
    AudioRelaySubtitlesUpdate,
} from './vod-source.interface';

/**
 * The phone app around the page (`mobile-shell/`). Its own server adds
 * `phone.js` before the bundle, which sets `window.AuroraPhone`; nothing else
 * does, so this is also how the page knows it is in the app.
 */
export interface PhoneApp {
    /** Page to app: an order, taken by the part of the app that knows it. */
    tell(order: string, ...args: unknown[]): void;
    /** The phone is hot or short of battery (`PHONE_CALM` follows it). */
    readonly calm?: boolean;
    /** Its network as Android knows it; not said yet: undefined. */
    readonly network?: PhoneNetwork;
    /** The phone's Android, by the number of its API (33: Android 13). */
    readonly android?: number;
    /**
     * Where the player asks for a film, by its sound as the provider names it;
     * `track`: the place, among its sounds, of the one to play.
     */
    film?(url: string, sound: string | null, track?: number): string;
    /**
     * The sounds of a film the app reads for the page (`film`), said before it
     * loads, on the connection it plays with; null: the app could read none.
     * `patience`: see {@link PhoneFilmSilence}.
     */
    filmTracks?(
        url: string,
        patience?: number
    ): Promise<AudioRelayFilmTracks | PhoneFilmSilence | null>;
    /**
     * How many sounds and subtitles a film the page could play has: the page
     * lists neither, Android's player both. Null: the app could not tell.
     */
    filmLanguages?(
        url: string,
        patience?: number
    ): Promise<PhoneFilmLanguages | PhoneFilmSilence | null>;
    /** The page leaves a silent film: its place is free once this answers. */
    filmLeft?(url: string): Promise<unknown>;
    /**
     * What went by of that film's subtitles since `after`, as the PC's relay
     * says them, their pictures at `/film/subtitle/<id>.png`; null: the app
     * reads another film now, or none of this one's.
     */
    filmSubtitles?(
        url: string,
        after: number
    ): Promise<AudioRelaySubtitlesUpdate | null>;
    /** The app plays films itself, under the page's `<video>` (4.19). */
    readonly player?: boolean;
    /**
     * A photo of the page at that place, as the PC's (`photographPicture`);
     * without a place, of the film the app plays, alone and whole. Null when
     * there is none.
     */
    photograph?(
        place?: ElectronBridgePicturePlace
    ): Promise<ElectronBridgePictureStill | null>;
    /** The page is in Android's small window. */
    readonly small?: boolean;
    /** The app keeps a database for its page (4.12); not said yet by any. */
    readonly base?: boolean;
    /** The app downloads films itself (6.3). */
    readonly downloads?: PhoneDownloads;
}

/**
 * In the place of an answer: for `patience` seconds, the film's provider took
 * the question and sent nothing. Asked again, the app waits on, on the same
 * connection, until `filmLeft`. One older than the page waits to the end, 30 s.
 */
export interface PhoneFilmSilence {
    readonly silent: true;
}

export interface PhoneFilmLanguages {
    readonly sounds: number;
    readonly subtitles: number;
    /**
     * Where the page goes on with the film, on the very connection they were
     * read on: it has nothing to choose from. None: that one was given back.
     */
    readonly address?: string;
}

/**
 * What downloads on the phone, under the names the PC's bridge gives it, but
 * what only a PC has: a folder to choose or to show, another player.
 */
export type PhoneDownloads = Partial<
    Pick<
        ElectronBridgeApi,
        Extract<
            keyof ElectronBridgeApi,
            `downloads${string}` | 'onDownloadsUpdate'
        >
    >
> & {
    /**
     * The accounts whose last place is taken by what he watches: their films
     * wait in the phone's own queue, the page asleep or not.
     */
    downloadsWatches?(accounts: readonly string[]): Promise<unknown>;
};

/** The phone's network (`PhoneNetwork.java`; the mobile app, 4.38). */
export interface PhoneNetwork {
    /**
     * `none`: no network at all; `signIn`: a Wi-Fi that wants its own page
     * first (a hotel); `unproven`: Android has not reached the Internet
     * through it, or not yet; `internet`: it has.
     */
    readonly state: 'none' | 'signIn' | 'unproven' | 'internet';
    /** Paid by the gigabyte. */
    readonly counted: boolean;
    /** Another country's. */
    readonly abroad: boolean;
    /** « Économiseur de données » is on, and this network is counted. */
    readonly saving: boolean;
    /** What is heavy and can wait does (`heavyWaits`). */
    readonly waits: boolean;
}

/**
 * The page's database of the TMDB sheets the app keeps (`phone-tmdb-sheets.ts`).
 * TMDB gives them again: the copy of the page leaves it out (`phone-copy.ts`).
 */
export const PHONE_TMDB_BASE = 'aurora-tmdb';

/** The app around the page, or null in any browser. */
export function phoneApp(): PhoneApp | null {
    const app = (globalThis as { AuroraPhone?: Partial<PhoneApp> }).AuroraPhone;
    return typeof app?.tell === 'function' ? (app as PhoneApp) : null;
}

/** A film's address for the player: the app reads some for the page (`phone.js`). */
export function phoneFilmAddress(
    url: string,
    sound: string | null,
    track = 0
): string {
    return phoneApp()?.film?.(url, sound, track) ?? url;
}

/** The app reads this film for the page, and says its sounds before it loads. */
export function phoneListsSounds(url: string, sound: string | null): boolean {
    return !!phoneApp()?.filmTracks && phoneFilmAddress(url, sound) !== url;
}

/**
 * Android itself says « Copié » from its version 13 on, over our own message:
 * the two could not be read. Ours is for every other place.
 */
export function phoneSaysCopied(): boolean {
    return (phoneApp()?.android ?? 0) >= 33;
}
