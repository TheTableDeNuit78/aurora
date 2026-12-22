import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';

/** As `XtreamCodeImportComponent` keeps an account. */
export function keepXtreamAccount(
    page: Page,
    account: {
        title: string;
        serverUrl: string;
        username: string;
        password: string;
    }
): Promise<boolean> {
    return keepSource(page, 'xtreams', {
        ...account,
        xtreamContentTypes: ['movie', 'live', 'series'],
    });
}

/** As `StalkerPortalImportComponent` keeps a portal that asks for no token. */
export function keepStalkerPortal(
    page: Page,
    portal: { title: string; portalUrl: string; macAddress: string }
): Promise<boolean> {
    return keepSource(page, 'stalker', {
        ...portal,
        username: '',
        password: '',
        isFullStalkerPortal: false,
    });
}

/**
 * The source kept as its add form keeps it (then
 * `PlaylistsService.addPlaylist`), and Movies opened, where the form leaves.
 * The forms themselves, from their door to Movies, are
 * `add-source-forms.e2e.ts`'s: a test that only needs an account does not
 * fill one in again (3O-CHASSE-3E-TOUR-VERIFICATIONS-DOUBLES-F4).
 *
 * The app must have been opened on this page; its state in memory is lost.
 * `false`, nothing written, on a page joined to a server: there the form also
 * sends the account to it.
 */
async function keepSource(
    page: Page,
    kind: 'xtreams' | 'stalker',
    source: Record<string, unknown>
): Promise<boolean> {
    const id = randomUUID();
    const kept = await page.evaluate(
        async (playlist) => {
            if (localStorage.getItem('iptvnator:source-server')) return false;
            const add = () =>
                new Promise<boolean>((resolve, reject) => {
                    const request = indexedDB.open('iptvnator', 1);
                    // The app has not made its database yet: leave that to it.
                    request.onupgradeneeded = () =>
                        request.transaction?.abort();
                    request.onerror = () => resolve(false);
                    request.onsuccess = () => {
                        const db = request.result;
                        const write = db.transaction('playlists', 'readwrite');
                        write.objectStore('playlists').add(playlist);
                        write.oncomplete = () => {
                            db.close();
                            resolve(true);
                        };
                        write.onabort = () => {
                            db.close();
                            reject(write.error);
                        };
                    };
                });
            const end = performance.now() + 20_000;
            while (!(await add())) {
                if (performance.now() > end)
                    throw new Error('The app never made its database');
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            return true;
        },
        {
            _id: id,
            ...source,
            importDate: new Date().toISOString(),
        }
    );
    if (!kept) return false;
    await page.goto(`/workspace/${kind}/${id}`);
    await page.waitForURL(new RegExp(`${kind}.*vod`));
    return true;
}
