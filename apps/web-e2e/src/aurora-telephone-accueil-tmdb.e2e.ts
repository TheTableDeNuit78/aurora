import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    AURORA_STORAGE_BACKEND_URL,
    newAuroraServerPage,
} from './aurora-storage-backend.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 3R-TEL-ACCUEIL-TMDB-F5 (le point 19, les maquettes du téléphone : son
 * Accueil a « Recommandations » et « Tendances de la semaine », comme le PC) :
 * le téléphone servi par le PC trouve les titres TMDB dans les catalogues
 * qu'il garde (IndexedDB `aurora-catalog`, envoyés par le PC), sans réseau,
 * par la règle du PC (`DB_MATCH_TITLES`). Avant : ces rangées n'existaient
 * qu'au PC (le chercheur de titres était celui de la base du PC).
 *
 * Le relais TMDB du PC est joué par `page.route`, comme
 * aurora-telephone-acteur-tmdb.e2e.ts ; le catalogue gardé est semé avant le
 * démarrage de l'app. Données synthétiques.
 */
const PORTAL = { id: 'phone-tmdb-home', title: 'Phone TMDB home' };
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-tmdb-home-code';
const RELAY = `${AURORA_STORAGE_BACKEND_URL}/tmdb`;
const TELEPHONE = { width: 390, height: 844 };
const KEPT = { title: 'Synthetic Trend', xtreamId: 4242, categoryId: 101 };

async function seedPortal(request: APIRequestContext): Promise<void> {
    await request.delete(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
    );
    const created = await request.put(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`,
        {
            data: {
                _id: PORTAL.id,
                title: PORTAL.title,
                serverUrl: MOCK_SERVER,
                ...ACCOUNT,
            },
        }
    );
    expect(created.ok()).toBe(true);
}

/** The films the PC sent this phone, kept as it keeps them, before boot. */
async function seedKeptFilms(page: Page): Promise<void> {
    await page.route('**/__indexeddb-seed__', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    await page.goto('/__indexeddb-seed__');
    await page.evaluate(
        ({ account, kept }) =>
            new Promise<void>((resolve, reject) => {
                const request = indexedDB.open('aurora-catalog', 1);
                request.onerror = () => reject(request.error);
                request.onupgradeneeded = () =>
                    request.result.createObjectStore('catalogs');
                request.onsuccess = () => {
                    const db = request.result;
                    const transaction = db.transaction('catalogs', 'readwrite');
                    transaction.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    transaction.onerror = () => reject(transaction.error);
                    transaction.objectStore('catalogs').put(
                        {
                            version: 'v-home',
                            type: 'movie',
                            categories: [
                                {
                                    id: 1,
                                    name: 'Films',
                                    xtream_id: kept.categoryId,
                                    fr: 1,
                                },
                                {
                                    id: 2,
                                    name: 'NL | Films',
                                    xtream_id: 102,
                                    fr: 0,
                                },
                            ],
                            items: [
                                {
                                    id: 11,
                                    category_id: 1,
                                    title: kept.title,
                                    xtream_id: kept.xtreamId,
                                    fr: 1,
                                },
                                {
                                    id: 13,
                                    category_id: 1,
                                    title: 'Synthetic Solo (2026) (US)',
                                    xtream_id: 4513,
                                    fr: 1,
                                },
                                {
                                    id: 14,
                                    category_id: 1,
                                    title: 'Synthetic Twin (2026) (CA)',
                                    xtream_id: 4514,
                                    fr: 1,
                                },
                                {
                                    id: 15,
                                    category_id: 1,
                                    title: 'Synthetic Twin (2026) (US)',
                                    xtream_id: 4515,
                                    fr: 1,
                                },
                                {
                                    id: 12,
                                    category_id: 2,
                                    title: 'Synthetic Foreign',
                                    xtream_id: 4343,
                                    fr: 0,
                                },
                            ],
                        },
                        `${account}:movie`
                    );
                };
            }),
        { account: PORTAL.id, kept: KEPT }
    );
}

test.describe('@telephone l’Accueil et le TMDB du PC @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test('« Tendances » trouve un titre du catalogue gardé et l’ouvre dans son compte', async ({
        browser,
        request,
    }) => {
        test.setTimeout(90_000);
        await seedPortal(request);
        const page = await newAuroraServerPage(browser);
        try {
            await page.setViewportSize(TELEPHONE);
            const direct: string[] = [];
            page.on('request', (sent) => {
                if (new URL(sent.url()).hostname === 'api.themoviedb.org')
                    direct.push(sent.url());
            });
            await page.route(/^https:\/\//, (route) => route.abort());
            await page.route(`${RELAY}/status`, (route) =>
                route.fulfill({ json: { available: true } })
            );
            // Le relais répond avant d'avoir retrouvé internet : la rangée
            // vient d'elle-même, l'Accueil resté ouvert
            // (DEFAUT-RANGEES-TMDB-ECHEC-F3).
            let refused = 0;
            await page.route(`${RELAY}/3/**`, (route) => {
                const path = new URL(route.request().url()).pathname;
                if (path.endsWith('/trending/movie/week')) {
                    if (refused === 0) {
                        refused++;
                        return route.fulfill({ status: 502, json: {} });
                    }
                    return route.fulfill({
                        json: {
                            results: [
                                {
                                    id: 503,
                                    title: 'Synthetic Solo',
                                    release_date: '2026-01-01',
                                    popularity: 99,
                                },
                                {
                                    id: 504,
                                    title: 'Synthetic Twin',
                                    release_date: '2026-01-01',
                                    popularity: 95,
                                },
                                {
                                    id: 501,
                                    title: KEPT.title,
                                    release_date: '2026-01-01',
                                    popularity: 90,
                                },
                                {
                                    id: 502,
                                    title: 'Synthetic Foreign',
                                    release_date: '2026-01-01',
                                    popularity: 80,
                                },
                            ],
                        },
                    });
                }
                if (path.endsWith('/trending/tv/week')) {
                    return route.fulfill({ json: { results: [] } });
                }
                return route.fulfill({ status: 404, json: {} });
            });

            await seedKeptFilms(page);
            await page.goto(`/#c=${CODE}`);
            await expect.poll(() => new URL(page.url()).hash).toBe('');

            const rail = page.locator(
                '[data-test-id="dashboard-tmdb-trending-rail"]'
            );
            await expect(rail).toBeVisible({ timeout: 30_000 });
            expect(refused).toBe(1);
            const card = rail.getByRole('link', { name: KEPT.title });
            await expect(card).toBeVisible();
            // « Français seulement » coché au téléphone : le titre d'une
            // catégorie étrangère n'est pas « dans ta bibliothèque » — sa
            // carte n'est pas dans la rangée (C486 B, Hugo, 10 déc. 2026 à
            // 15:44 : « ne pas les mettre que des films français dans […]
            // tendances de la semaine » ; avant, elle menait à une recherche
            // vide).
            await expect(rail.getByRole('link')).toHaveCount(3);
            await expect(
                rail.getByRole('link', { name: 'Synthetic Foreign' })
            ).toHaveCount(0);

            // 4.35: as on the PC, a closing country stays only where it tells
            // two titles apart, then in full.
            try {
                await expect(rail).toContainText(
                    /Synthetic Twin \(2026\) \((?:Canada|United States|États-Unis)\)/
                );
                await expect(rail).toContainText('Synthetic Solo (2026)');
                await expect(rail).not.toContainText(/\((?:CA|US)\)/);
            } finally {
                await page.screenshot({ path: 'dist/accueil-tel-pays.png' });
            }

            await card.click();
            await expect(page).toHaveURL(
                new RegExp(
                    `/xtreams/${PORTAL.id}/vod/${KEPT.categoryId}/${KEPT.xtreamId}`
                )
            );
            expect(direct).toEqual([]);
        } finally {
            await page.context().close();
        }
    });
});
