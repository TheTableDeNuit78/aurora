import type {
    ElectronBridgePicturePlace,
    ElectronBridgePictureStill,
} from './electron-api.interface';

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
    /** Where the player asks for a film, by its sound as the provider names it. */
    film?(url: string, sound: string | null): string;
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
}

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
export function phoneFilmAddress(url: string, sound: string | null): string {
    return phoneApp()?.film?.(url, sound) ?? url;
}

/**
 * Android itself says « Copié » from its version 13 on, over our own message:
 * the two could not be read. Ours is for every other place.
 */
export function phoneSaysCopied(): boolean {
    return (phoneApp()?.android ?? 0) >= 33;
}
