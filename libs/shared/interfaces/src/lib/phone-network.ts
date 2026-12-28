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
 * The network is paid by the gigabyte: what is heavy and can wait does.
 * Android's word in the phone app (4.38), the browser's anywhere else; a page
 * that cannot tell counts as Wi-Fi.
 */
export function onCountedNetwork(): boolean {
    const network = phoneApp()?.network;
    if (network) return network.counted || network.abroad;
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

/** Data saved on purpose: nothing heavy plays by itself. */
export function savesData(): boolean {
    const network = phoneApp()?.network;
    return network ? network.saving : browser()?.connection?.saveData === true;
}
