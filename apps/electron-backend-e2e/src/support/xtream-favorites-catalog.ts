import { createServer } from 'node:http';
import type { Page } from '@playwright/test';
import type { ElectronBridgeXtreamFavorite } from '@iptvnator/shared/interfaces';
import {
    expect,
    expectRefreshInPlace,
    openSources,
    refreshSource,
    type RefreshInPlaceEnd,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from '../electron-test-fixtures';
import { refreshOpenAccount } from '../workspace-bar.helpers';
import { enterAccountFirstSection } from './open-active-account';

export type FavoritesCatalogMode =
    | { kind: 'normal' | 'empty' | 'failure' | 'offline' }
    | { kind: 'omit' | 'duplicate'; xtreamId: number };

export interface FavoritesCatalogProxy {
    origin: string;
    setMode(mode: FavoritesCatalogMode): void;
    responseCount(action: string): number;
    close(): Promise<void>;
}

/** Main-process HTTP cannot be intercepted by Playwright's page.route(). */
export async function createFavoritesCatalogProxy(): Promise<FavoritesCatalogProxy> {
    let mode: FavoritesCatalogMode = { kind: 'normal' };
    const responses = new Map<string, number>();
    const pending = new Set<AbortController>();
    const server = createServer((request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        // Only path/query may vary: an absolute request target must never select
        // a different upstream host for this local test proxy.
        const url = new URL(xtreamMockServer);
        url.pathname = incoming.pathname;
        url.search = incoming.search;
        const action = url.searchParams.get('action') ?? 'get_account_info';
        const requestMode = mode;
        response.once('finish', () => {
            responses.set(action, (responses.get(action) ?? 0) + 1);
        });
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');

        if (
            requestMode.kind === 'offline' ||
            (action === 'get_vod_streams' && requestMode.kind === 'failure')
        ) {
            response.writeHead(503).end('{"error":"fixture-unavailable"}');
            return;
        }
        if (action === 'get_vod_streams' && requestMode.kind === 'empty') {
            response.end('[]');
            return;
        }

        const controller = new AbortController();
        pending.add(controller);
        const timeout = setTimeout(() => controller.abort(), 10_000);
        void (async () => {
            try {
                const upstream = await fetch(url, {
                    redirect: 'manual',
                    signal: controller.signal,
                });
                let body = await upstream.text();
                if (
                    action === 'get_vod_streams' &&
                    requestMode.kind === 'omit'
                ) {
                    const movies = JSON.parse(body) as {
                        stream_id: number | string;
                    }[];
                    body = JSON.stringify(
                        movies.filter(
                            (movie) =>
                                Number(movie.stream_id) !== requestMode.xtreamId
                        )
                    );
                }
                if (requestMode.kind === 'duplicate') {
                    if (action === 'get_vod_categories') {
                        body = JSON.stringify([
                            ...JSON.parse(body),
                            {
                                category_id: '987654',
                                category_name: 'Compatible duplicate',
                                parent_id: 0,
                            },
                        ]);
                    } else if (action === 'get_vod_streams') {
                        const movies = JSON.parse(body) as Record<
                            string,
                            unknown
                        >[];
                        const original = movies.find(
                            (movie) =>
                                Number(movie['stream_id']) ===
                                requestMode.xtreamId
                        );
                        if (original)
                            movies.push({
                                ...original,
                                category_id: '987654',
                                name: 'Compatible duplicate movie',
                            });
                        body = JSON.stringify(movies);
                    } else if (
                        action === 'get_vod_info' &&
                        Number(url.searchParams.get('vod_id')) ===
                            requestMode.xtreamId
                    ) {
                        const detail = JSON.parse(body);
                        Object.assign(detail.info, {
                            tmdb_id: 100,
                            tmdb: 100,
                            releasedate: '1995-01-01',
                        });
                        body = JSON.stringify(detail);
                    }
                }
                response.writeHead(upstream.status).end(body);
            } catch {
                if (!response.destroyed) {
                    response
                        .writeHead(502)
                        .end('{"error":"fixture-upstream-failed"}');
                }
            } finally {
                clearTimeout(timeout);
                pending.delete(controller);
            }
        })();
    });

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Favorites fixture did not bind a TCP port');
    }
    return {
        origin: `http://127.0.0.1:${address.port}`,
        setMode: (next) => {
            mode = next;
        },
        responseCount: (action) => responses.get(action) ?? 0,
        close: () =>
            new Promise<void>((resolve, reject) => {
                pending.forEach((controller) => controller.abort());
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}

export function readSavedFavorites(page: Page, playlistId: string) {
    return page.evaluate(
        (id) => window.electron.dbGetFavorites(id),
        playlistId
    );
}

/** Exclude the replaceable catalog link while retaining every user-owned field. */
export function savedFavoriteIdentity(rows: ElectronBridgeXtreamFavorite[]) {
    return rows.map((row) => ({
        favoriteId: row.favorite_id,
        xtreamId: row.xtream_id,
        title: row.title,
        addedAt: row.added_at,
        position: row.position,
    }));
}

/**
 * « Refresh » since R5 (C216 a): the catalog is updated in place
 * (`expectRefreshInPlace`); `expectedEnd` says whether its lists were read
 * and applied, or one of them could not be read and nothing changed.
 */
export async function refreshFavoriteCatalog(
    page: Page,
    proxy: FavoritesCatalogProxy,
    playlistId: string,
    title: string,
    entry: 'sources' | 'header',
    expectedEnd: RefreshInPlaceEnd = 'updated'
): Promise<void> {
    if (entry === 'header') {
        // Since S2-6, « Comptes » shows the account's poster, not its row:
        // the account opens from its card there (R3: the switcher is gone),
        // on the section a click on its row opened (vu par la 5,
        // favorites.e2e.ts:479, le 29 nov. à 03:31).
        await enterAccountFirstSection(page, title);
        await waitForXtreamWorkspaceReady(page);
    } else {
        await openSources(page);
    }
    const requestsBefore = proxy.responseCount('get_vod_streams');
    await expectRefreshInPlace(
        page,
        title,
        () =>
            entry === 'sources'
                ? refreshSource(page, title)
                : // From inside the account: « Refresh » of the open
                  // section's toolbar, since R3 took the switcher (and its
                  // row menu) out and the palette left the app.
                  refreshOpenAccount(page),
        expectedEnd
    );
    // The update in place downloaded the lists again, through the proxy.
    expect(proxy.responseCount('get_vod_streams')).toBeGreaterThan(
        requestsBefore
    );
    // Not the destructive re-import: the import status was never rewritten.
    expect(
        await page.evaluate(
            (id) =>
                window.electron.dbGetAppState(
                    `xtream-import-status:${id}:movie`
                ),
            playlistId
        )
    ).toBe('completed');
    await expect(
        page.locator(
            '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
        )
    ).toHaveCount(0, {
        timeout: 30_000,
    });
}
