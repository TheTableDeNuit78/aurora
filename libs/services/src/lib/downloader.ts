import { phoneApp, type ElectronBridgeApi } from '@iptvnator/shared/interfaces';

/** What the page may ask of what downloads, and nothing else of the bridge. */
export type Downloader = Pick<
    ElectronBridgeApi,
    Extract<
        keyof ElectronBridgeApi,
        `downloads${string}` | `onDownloads${string}`
    >
>;

/**
 * The one way from the page to what downloads: the bridge of the PC app, or
 * the phone app's own queue. Read again at each request, and `undefined` in a
 * browser, where nothing downloads: `RuntimeCapabilitiesService` says it.
 *
 * The phone has no folder to choose or to show and no other player
 * (`PhoneDownloads`): what asks for one is not shown there.
 */
export function downloader(): Downloader {
    return window.electron ?? (phoneApp()?.downloads as Downloader);
}

/**
 * The phone app downloads by itself: it has no folder to show, no other player
 * and no recycle bin. What only a PC has is not offered there.
 */
export function downloadsOnPhone(): boolean {
    return !!phoneApp()?.downloads;
}
