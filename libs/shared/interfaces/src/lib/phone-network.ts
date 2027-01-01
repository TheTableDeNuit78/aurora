import { phoneApp } from './phone-app';

/** What a browser says of its network, where it does: Chromium on a phone. */
interface BrowserConnection {
    readonly type?: string;
    readonly saveData?: boolean;
}

/**
 * The page's browser. Typed by hand: the server (`apps/web-backend`) compiles
 * this library too, without the browser's types.
 */
const browser = () =>
    (
        globalThis as {
            navigator?: {
                readonly onLine?: boolean;
                readonly connection?: BrowserConnection;
            };
        }
    ).navigator;

/**
 * What is heavy and can wait does, never what he asks for himself. The phone
 * app's word (4.16): his « Mettre à jour et télécharger en Wi-Fi seulement »,
 * abroad, data saved. Anywhere else the browser's: a page that cannot tell
 * counts as Wi-Fi.
 */
export function heavyWaits(): boolean {
    const network = phoneApp()?.network;
    if (network) return network.waits;
    return browserCosts();
}

/** The browser's word: a mobile network, or data saved on purpose. */
function browserCosts(): boolean {
    const connection = browser()?.connection;
    return connection?.type === 'cellular' || connection?.saveData === true;
}

/**
 * Nothing outside can answer: no network, which the browser tells, or a Wi-Fi
 * whose own page comes first, which it calls « online »: Android alone knows.
 */
export function lacksInternet(): boolean {
    return (
        browser()?.onLine === false || phoneApp()?.network?.state === 'signIn'
    );
}

/**
 * Android reached the Internet through this network: a provider that stays
 * silent is alone to blame. Never in a browser, which cannot know.
 */
export function internetWorks(): boolean {
    return phoneApp()?.network?.state === 'internet';
}

/** Data saved on purpose: nothing goes out by itself, however light. */
export function savesData(): boolean {
    const network = phoneApp()?.network;
    return network ? network.saving : browser()?.connection?.saveData === true;
}

/**
 * A film plays by itself, unasked (4.62): never on a network paid by the
 * gigabyte, abroad, or with data saved. Stricter than `heavyWaits`, which lets
 * his lists come over such a network (C729).
 */
export function dataCosts(): boolean {
    const network = phoneApp()?.network;
    if (network) return network.counted || network.abroad;
    return browserCosts();
}
