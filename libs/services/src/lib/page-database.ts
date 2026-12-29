import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';

/** What the page may ask of its database, and nothing else of the bridge. */
export type PageDatabase = Pick<
    ElectronBridgeApi,
    Extract<
        keyof ElectronBridgeApi,
        | `db${string}`
        | 'onDbOperationEvent'
        | 'onDbSaveContentProgress'
        | 'removeDbSaveContentProgress'
    >
>;

/**
 * The one way from the page to its database: today the bridge of the PC app.
 * Read again at each request, and `undefined` in a browser, where there is
 * none: `RuntimeCapabilitiesService` says what is there.
 */
export function pageDatabase(): PageDatabase {
    return window.electron;
}
