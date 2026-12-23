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
}

/** The app around the page, or null in any browser. */
export function phoneApp(): PhoneApp | null {
    const app = (globalThis as { AuroraPhone?: Partial<PhoneApp> }).AuroraPhone;
    return typeof app?.tell === 'function' ? (app as PhoneApp) : null;
}
