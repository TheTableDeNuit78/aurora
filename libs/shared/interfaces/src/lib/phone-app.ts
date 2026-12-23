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
    /** The phone's Android, by the number of its API (33: Android 13). */
    readonly android?: number;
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

/**
 * Android itself says « Copié » from its version 13 on, over our own message:
 * the two could not be read. Ours is for every other place.
 */
export function phoneSaysCopied(): boolean {
    return (phoneApp()?.android ?? 0) >= 33;
}
