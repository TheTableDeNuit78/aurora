import type { APIRequestContext } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    AURORA_STORAGE_BACKEND_URL,
    newAuroraServerPage,
} from './aurora-storage-backend.helpers';
import { enterAccount } from './sources-pwa.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 3R-TEL-ACTEUR-TMDB-F5 (Hugo, 8 déc. 2026 à 02:50, C400 « 1 A » ; 02:59 :
 * « Pour le 1, donc tu gardes A ») : le téléphone, servi par le PC et sans
 * clé TMDB à lui, ouvre la fiche d'un acteur par le TMDB du PC — il demande
 * au serveur du PC (`/tmdb/3/…`), qui ajoute la clé du PC ; la clé ne quitte
 * jamais le PC et le téléphone n'appelle jamais TMDB lui-même. Le PC sans
 * TMDB : le serveur dit « pas prêt » et le téléphone n'a pas de TMDB.
 *
 * Le serveur des e2e n'a pas de PC derrière lui (pas de clé) : la 1re partie
 * le prouve sur le vrai serveur ; la 2e joue un PC qui prête TMDB par
 * `page.route` (le relais côté serveur a ses specs :
 * `tmdb-proxy-router.spec.ts`, `main.hosted.spec.ts`).
 */
const PORTAL = { id: 'phone-tmdb', title: 'Phone TMDB portal' };
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-tmdb-code';
const PERSON = 31;
const RELAY = `${AURORA_STORAGE_BACKEND_URL}/tmdb`;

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

test.describe('@telephone la fiche acteur par le TMDB du PC @self-hosted', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test('le PC sans TMDB : « pas prêt » ; le PC prête TMDB : la fiche acteur passe par lui, sans clé', async ({
        browser,
        request,
    }) => {
        test.setTimeout(90_000);
        await test.step('le serveur sans TMDB au PC : « pas prêt », 503, et rien hors de la liste', async () => {
            const status = await request.get(`${RELAY}/status`);
            expect(status.ok()).toBe(true);
            expect(await status.json()).toEqual({ available: false });
            expect(
                (await request.get(`${RELAY}/3/person/${PERSON}`)).status()
            ).toBe(503);
            // Hors de la liste fermée : jamais transmis, même avec une clé.
            expect((await request.get(`${RELAY}/3/account`)).status()).toBe(
                404
            );
            expect((await request.get(`${RELAY}/3/person/abc`)).status()).toBe(
                404
            );
            expect(
                (await request.post(`${RELAY}/3/person/${PERSON}`)).status()
            ).toBe(405);
        });

        await test.step('le PC prête TMDB : la fiche acteur passe par lui, sans clé, jamais vers TMDB', async () => {
            await seedPortal(request);
            const page = await newAuroraServerPage(browser);
            try {
                const relayed: string[] = [];
                const direct: string[] = [];
                page.on('request', (sent) => {
                    if (new URL(sent.url()).hostname === 'api.themoviedb.org')
                        direct.push(sent.url());
                });
                await page.route(/^https:\/\//, (route) => route.abort());
                await page.route(`${RELAY}/status`, (route) =>
                    route.fulfill({ json: { available: true } })
                );
                await page.route(`${RELAY}/3/**`, async (route) => {
                    relayed.push(route.request().url());
                    expect(route.request().headers()['authorization']).toBe(
                        `Bearer ${CODE}`
                    );
                    await route.fulfill({
                        json: {
                            id: PERSON,
                            name: 'Example Actor',
                            biography: 'Une biographie venue du PC.',
                            known_for_department: 'Acting',
                            combined_credits: { cast: [], crew: [] },
                        },
                    });
                });

                await page.goto(`/#c=${CODE}`);
                await expect.poll(() => new URL(page.url()).hash).toBe('');
                await expect(page.locator('html')).toHaveAttribute(
                    'lang',
                    'en',
                    {
                        timeout: 20_000,
                    }
                );
                await enterAccount(page, PORTAL.title, 'Movies');
                // The bar's tab navigates after its click: the account's own
                // address once Movies is open (still the dashboard's before).
                await page.waitForURL(
                    new RegExp(`/xtreams/${PORTAL.id}/vod(/|\\?|$)`)
                );
                const base = new URL(page.url()).pathname.replace(
                    /\/vod.*$/,
                    ''
                );
                await page.goto(`${base}/actor/${PERSON}`);

                await expect(page.locator('app-actor-view h1')).toHaveText(
                    'Example Actor',
                    { timeout: 20_000 }
                );
                expect(relayed.length).toBeGreaterThan(0);
                for (const url of relayed) {
                    expect(new URL(url).pathname).toMatch(/^\/tmdb\/3\//);
                    expect(new URL(url).searchParams.has('api_key')).toBe(
                        false
                    );
                }
                expect(direct).toEqual([]);
                // La clé du PC n'est jamais gardée par le téléphone.
                const stored = await page.evaluate(() =>
                    JSON.stringify({ ...localStorage })
                );
                expect(stored).not.toMatch(/api_key|tmdbApiKey":"[^"]/);
            } finally {
                await page.context().close();
            }
        });
    });
});
