import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Le cadenas du lecteur du Direct au téléphone (3R-TEL-LECTEUR-DIRECT-CADENAS-F5) :
 * celui des fiches (3R-TEL-LECTEUR-VERROU, `aurora-telephone-verrou.e2e.ts`),
 * dans le coin du grand lecteur du Direct (`lecteur.html`, vue « Direct »,
 * l. 711), à gauche du coin des commandes (ⓘ). Verrouillé : ni commandes ni
 * ‹, la chaîne continue, un toucher montre le rond, le rond déverrouille ; le
 * « retour » d'Android ne fait que montrer le rond ; en plein écran, le
 * cadenas et sa couche y entrent. Le PC n'a pas de cadenas.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-direct-cadenas`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const COMPTE = { username: 'marketing', password: 'marketing' };
const LANGUE = 'iptvnator:preferred-language';
const DEBOUT = { width: 390, height: 844 };
const COUCHE = { width: 844, height: 390 };
const PC = { width: 1280, height: 800 };

/** Six secondes de H.264 + AAC (fixtures/README.md du faux serveur). */
const SEGMENT = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const SEGMENT_SECONDES = 6;
const CORS = { 'Access-Control-Allow-Origin': '*' };

const lecteur = (page: Page) =>
    page.locator(
        'app-live-stream-layout .video-player, .mini-parking .video-player'
    );
const video = (page: Page) => lecteur(page).locator('video');
const retour = (page: Page) =>
    page.locator('[data-testid="live-player-phone-back"]');
const barreDuHaut = (page: Page) => page.locator('.live-player-phone__top');
const dock = (page: Page) => page.locator('.player-controls__bar');
const couche = (page: Page) =>
    page.locator('[data-testid="live-player-lock-layer"]');
const mini = (page: Page) => page.locator('[data-testid="mini-player"]');
const tuiles = (page: Page) =>
    page.locator('app-grid-list#live-channel-tiles mat-card.grid-card--tile');
const cadenas = (page: Page) =>
    page.getByRole('button', { name: 'Verrouiller l’écran', exact: true });
const rond = (page: Page) =>
    page.getByRole('button', { name: 'Déverrouiller l’écran', exact: true });

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/**
 * Les chaînes du faux serveur jouent (il les renvoie vers une adresse que
 * l'essai coupe : la carte d'erreur ôterait le cadenas) : un direct HLS dont
 * la fenêtre de trois segments glisse toutes les 6 s, comme
 * `hls-live-recovery.e2e.ts`.
 */
async function chainesQuiJouent(page: Page): Promise<void> {
    const debut = Date.now();
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/live/'),
        async (route) => {
            const chemin = new URL(route.request().url()).pathname;
            if (!chemin.endsWith('.m3u8')) {
                return route.fulfill({
                    contentType: 'video/mp2t',
                    headers: CORS,
                    body: SEGMENT,
                });
            }
            const premier = Math.floor(
                (Date.now() - debut) / 1000 / SEGMENT_SECONDES
            );
            const lignes = [
                '#EXTM3U',
                '#EXT-X-VERSION:3',
                `#EXT-X-TARGETDURATION:${SEGMENT_SECONDES}`,
                `#EXT-X-MEDIA-SEQUENCE:${premier}`,
                `#EXT-X-DISCONTINUITY-SEQUENCE:${premier}`,
            ];
            for (let rang = premier; rang < premier + 3; rang++) {
                lignes.push(
                    '#EXT-X-DISCONTINUITY',
                    `#EXTINF:${SEGMENT_SECONDES}.0,`,
                    `${MOCK_SERVER}/live/cadenas/segment-${rang}.ts`
                );
            }
            return route.fulfill({
                contentType: 'application/vnd.apple.mpegurl',
                headers: { ...CORS, 'Cache-Control': 'no-store' },
                body: `${lignes.join('\n')}\n`,
            });
        }
    );
}

/** Le compte, l'app en français, les chaînes du Direct. */
async function leDirect(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(tuiles(page).nth(3)).toBeVisible({ timeout: 20_000 });
}

/** La 1re chaîne touchée, en grand ; elle joue. */
async function jouer(page: Page): Promise<void> {
    await tuiles(page).first().click();
    await expect(lecteur(page)).toHaveClass(/live-player-phone/, {
        timeout: 15_000,
    });
    await expect(lecteur(page)).not.toHaveClass(/live-player-phone--mini/);
    await expect
        .poll(() => avance(page), { timeout: 20_000 })
        .toBeGreaterThan(0);
}

const enPause = (page: Page) =>
    video(page).evaluate((v: HTMLVideoElement) => v.paused);
const avance = (page: Page) =>
    video(page).evaluate((v: HTMLVideoElement) =>
        v.paused ? 0 : v.currentTime
    );

/** Le point du doigt sur l'image : `x`, `y` en fractions de la vidéo. */
async function toucherLaVue(page: Page, x = 0.5, y = 0.5): Promise<void> {
    const b = await boite(video(page));
    await page.touchscreen.tap(b.x + b.width * x, b.y + b.height * y);
}

/** Touche un bouton, montré d'un toucher sur l'image (loin du milieu, où se
 * tient le bouton lecture) si les commandes sont cachées. */
async function toucherEnHaut(page: Page, bouton: Locator): Promise<void> {
    await expect(async () => {
        const classes = (await barreDuHaut(page).getAttribute('class')) ?? '';
        if (classes.includes('live-player-phone__top--hidden')) {
            await toucherLaVue(page, 0.5, 0.15);
        }
        await bouton.tap({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

/** Aucun bouton des commandes, en haut, sous le cadenas. */
async function seulDansSonCoin(page: Page): Promise<void> {
    const c = await boite(cadenas(page));
    const autres = await page
        .locator('app-player-controls button')
        .filter({ visible: true })
        .all();
    for (const autre of autres) {
        const b = await boite(autre);
        const chevauche =
            b.x < c.x + c.width &&
            c.x < b.x + b.width &&
            b.y < c.y + c.height &&
            c.y < b.y + b.height;
        expect(chevauche).toBe(false);
    }
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await chainesQuiJouent(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone le cadenas du lecteur du Direct au téléphone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );

    test.describe('tenu debout', () => {
        test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

        test('dans le coin, sur la ligne de ‹ ; verrouillé : ni commandes ni ‹, la chaîne continue, un toucher montre le rond ; le rond déverrouille', async ({
            page,
        }) => {
            await leDirect(page);
            await jouer(page);

            // 1. Le cadenas, en haut à droite, sur la ligne de ‹, à côté du
            // coin des commandes sans le couvrir.
            await expect(cadenas(page)).toHaveCount(1);
            const c = await boite(cadenas(page));
            const r = await boite(retour(page));
            expect(c.width).toBe(44);
            expect(c.height).toBe(44);
            expect(c.x).toBeGreaterThan(DEBOUT.width / 2);
            expect(c.x + c.width).toBeLessThanOrEqual(DEBOUT.width);
            expect(
                Math.abs(c.y + c.height / 2 - (r.y + r.height / 2))
            ).toBeLessThan(4);
            await seulDansSonCoin(page);

            // 2. Touché : tout part, la chaîne continue.
            await toucherEnHaut(page, cadenas(page));
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
            await expect(retour(page)).toHaveCount(0);
            await expect(
                lecteur(page).locator('button').filter({ visible: true })
            ).toHaveCount(0);
            // La couche couvre tout l'écran : c'est elle qu'un doigt touche.
            expect(
                await page.evaluate(
                    ({ x, y }) =>
                        document
                            .elementFromPoint(x, y)
                            ?.getAttribute('data-testid') ?? null,
                    { x: DEBOUT.width / 2, y: DEBOUT.height * 0.3 }
                )
            ).toBe('live-player-lock-layer');
            const avant = await avance(page);
            await expect
                .poll(() => avance(page), { timeout: 8_000 })
                .toBeGreaterThanOrEqual(avant + 1);
            // Le dock se cache seul : verrouillé, un toucher ne le montre plus.
            await expect(dock(page)).not.toHaveClass(
                /player-controls__bar--visible/,
                { timeout: 10_000 }
            );

            // 3. Un toucher au milieu (là où se tient le bouton lecture) :
            // ni pause ni commandes ; le rond et ses mots.
            await toucherLaVue(page);
            await expect(rond(page)).toBeVisible();
            await expect(page.getByText('Écran verrouillé')).toBeVisible();
            await expect(
                page.getByText('Touche le cadenas pour déverrouiller')
            ).toBeVisible();
            expect(await enPause(page)).toBe(false);
            await expect(dock(page)).not.toHaveClass(
                /player-controls__bar--visible/
            );
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);

            // 4. Le rond part seul (3 s) ; un toucher puis le rond : tout
            // revient, les commandes montrées.
            await expect(rond(page)).toBeHidden({ timeout: 4_500 });
            await toucherLaVue(page);
            await rond(page).tap();
            await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
            await expect(couche(page)).toHaveCount(0);
            await expect(retour(page)).toBeVisible();
            await expect(cadenas(page)).toBeVisible();
            await expect(dock(page)).toHaveClass(
                /player-controls__bar--visible/
            );
            expect(await enPause(page)).toBe(false);
        });

        test('verrouillé, « retour » ne ferme rien et montre le rond ; déverrouillé, « retour » met la chaîne en petit', async ({
            page,
        }) => {
            await leDirect(page);
            await jouer(page);
            await toucherEnHaut(page, cadenas(page));
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
            const adresse = page.url();
            const entrees = await page.evaluate(() => history.length);

            await page.goBack();
            await expect(couche(page)).toBeVisible();
            await expect(rond(page)).toBeVisible();
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
            await expect(mini(page)).toHaveCount(0);
            expect(page.url()).toBe(adresse);
            expect(await page.evaluate(() => history.length)).toBe(entrees);
            expect(await enPause(page)).toBe(false);

            await rond(page).tap();
            await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
            await page.goBack();
            await expect(mini(page)).toBeVisible();
            await expect(couche(page)).toHaveCount(0);
            await expect(cadenas(page)).toHaveCount(0);
        });

        test('plein écran : le cadenas y est ; verrouillé, la couche aussi ; le rond déverrouille', async ({
            page,
        }) => {
            await leDirect(page);
            await jouer(page);
            await toucherEnHaut(
                page,
                dock(page).getByRole('button', {
                    name: 'Passer en plein écran',
                    exact: true,
                })
            );
            await expect
                .poll(() => page.evaluate(() => !!document.fullscreenElement))
                .toBe(true);
            const dansLePleinEcran = (testId: string) =>
                page.evaluate(
                    (id) =>
                        !!document.fullscreenElement?.querySelector(
                            `[data-testid="${id}"]`
                        ),
                    testId
                );
            expect(await dansLePleinEcran('live-player-lock')).toBe(true);
            await expect(cadenas(page)).toHaveCount(1);

            await toucherEnHaut(page, cadenas(page));
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
            expect(await dansLePleinEcran('live-player-lock-layer')).toBe(true);
            await expect(couche(page)).toHaveCount(1);
            await expect(
                lecteur(page).locator('button').filter({ visible: true })
            ).toHaveCount(0);

            await toucherLaVue(page);
            await expect(rond(page)).toBeVisible();
            expect(await dansLePleinEcran('live-player-unlock')).toBe(true);
            expect(await enPause(page)).toBe(false);

            await rond(page).tap();
            await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
            expect(
                await page.evaluate(() => !!document.fullscreenElement)
            ).toBe(true);
        });
    });

    test.describe('couché', () => {
        // Couchées, les chaînes disent « Tourne ton téléphone » : la chaîne
        // se touche debout, puis le téléphone se couche avec elle.
        test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

        test('une seule ligne : ‹ · le nom · le cadenas, à côté du coin des commandes', async ({
            page,
        }) => {
            await leDirect(page);
            await jouer(page);
            await page.setViewportSize(COUCHE);
            await expect(cadenas(page)).toHaveCount(1);
            const c = await boite(cadenas(page));
            const r = await boite(retour(page));
            const n = await boite(page.locator('.live-player-phone__title'));
            expect(n.x).toBeGreaterThan(r.x + r.width);
            expect(c.x).toBeGreaterThanOrEqual(n.x + n.width);
            expect(
                Math.abs(c.y + c.height / 2 - (r.y + r.height / 2))
            ).toBeLessThan(4);
            await seulDansSonCoin(page);

            await toucherEnHaut(page, cadenas(page));
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
            await expect(
                lecteur(page).locator('button').filter({ visible: true })
            ).toHaveCount(0);
        });
    });

    test.describe('le PC', () => {
        test.use({ viewport: PC });

        test('aucun cadenas, rien ne change', async ({ page }) => {
            await leDirect(page);
            await tuiles(page).first().click();
            await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
            await expect(lecteur(page)).not.toHaveClass(/live-player-phone/);
            await expect(cadenas(page)).toHaveCount(0);
            await expect(couche(page)).toHaveCount(0);
            await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
        });
    });
});
