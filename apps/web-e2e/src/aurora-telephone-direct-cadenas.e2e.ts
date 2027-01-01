import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { chainesQuiJouent } from './live-channels-playing.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import { tropPetits } from './touch-target.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Le cadenas du lecteur du Direct au téléphone (3R-TEL-LECTEUR-DIRECT-CADENAS-F5) :
 * celui des fiches (3R-TEL-LECTEUR-VERROU, `aurora-telephone-verrou.e2e.ts`),
 * dans le coin du grand lecteur du Direct (`lecteur.html`, vue « Direct »,
 * l. 711), à gauche du coin des commandes. Verrouillé : ni commandes ni
 * ‹, la chaîne continue, un toucher montre le rond, le rond déverrouille ; le
 * « retour » d'Android ne fait que montrer le rond ; en plein écran, le
 * cadenas et sa couche y entrent. Le PC n'a pas de cadenas.
 * En plein écran, la liste des chaînes a son bouton dans le même coin (4.57) :
 * le bord gauche, où elle s'ouvrait sans rien dire, est rendu à l'image.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-direct-cadenas`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const COMPTE = { username: 'marketing', password: 'marketing' };
const LANGUE = 'iptvnator:preferred-language';
const DEBOUT = { width: 390, height: 844 };
const COUCHE = { width: 844, height: 390 };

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
const liste = (page: Page) => page.getByTestId('fullscreen-channel-panel');
const boutonListe = (page: Page) =>
    page.getByRole('button', { name: 'Liste des chaînes', exact: true });
const LISTE_OUVERTE = /fullscreen-channel-panel--open/;
const image = (page: Page, nom: string) =>
    page.screenshot({ path: test.info().outputPath(nom) });

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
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

/** La liste ouverte et posée : elle glisse, puis se tient à `bord` px. */
async function listePosee(page: Page, bord: number): Promise<void> {
    await expect(liste(page)).toHaveClass(LISTE_OUVERTE);
    await expect.poll(async () => (await boite(liste(page))).x).toBe(bord);
    await expect(liste(page)).toHaveCSS('opacity', '1');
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
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    // La carte d'erreur ôterait le cadenas : les chaînes jouent.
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

        test('dans le coin, sur la ligne de ‹ ; verrouillé : ni commandes ni ‹, la chaîne continue, un toucher montre le rond ; le rond déverrouille ; plein écran : le cadenas et sa couche y sont ; couché : une seule ligne ; « retour » verrouillé montre le rond, déverrouillé il met la chaîne en petit', async ({
            page,
        }) => {
            test.setTimeout(150_000);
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

            // Plein écran : le cadenas y est ; verrouillé, la couche aussi ;
            // le rond déverrouille.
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
            // L'app y pose le cadenas à « fullscreenchange », qui part après
            // que `fullscreenElement` a changé : on l'attend.
            await expect
                .poll(() => dansLePleinEcran('live-player-lock'))
                .toBe(true);
            await expect(cadenas(page)).toHaveCount(1);

            await image(page, 'telephone-liste-bouton.png');
            // 4.57 : le bord gauche touché n'ouvre plus rien, l'image répond.
            await expect(liste(page)).toHaveCount(1);
            await toucherLaVue(page, 0.03, 0.4);
            // eslint-disable-next-line playwright/no-wait-for-timeout -- rien ne dit qu'elle ne s'ouvrira pas : le temps de le voir
            await page.waitForTimeout(600);
            await expect(liste(page)).not.toHaveClass(LISTE_OUVERTE);
            // Le bouton, à droite du cadenas ; le nom s'arrête avant eux.
            await expect(async () => {
                if (!(await boutonListe(page).isVisible()))
                    await toucherLaVue(page, 0.5, 0.15);
                const [c, l, t] = await Promise.all([
                    boite(cadenas(page)),
                    boite(boutonListe(page)),
                    boite(
                        page.locator(':fullscreen .live-player-phone__title')
                    ),
                ]);
                expect(c.x + c.width).toBeLessThanOrEqual(l.x);
                expect(t.x + t.width).toBeLessThanOrEqual(c.x);
            }).toPass({ timeout: 15_000 });
            await toucherEnHaut(page, boutonListe(page));
            await listePosee(page, 8);
            // Ouverte, le cadenas s'efface : debout, il était sur sa croix.
            await expect(cadenas(page)).toHaveCount(0);
            await page.getByTestId('fullscreen-channel-panel-search').fill('a');
            await image(page, 'telephone-liste-debout.png');
            await expect
                .poll(() => tropPetits(page), {
                    message: 'la liste, trop petits sous le doigt',
                })
                .toEqual([]);
            await page.getByTestId('fullscreen-channel-panel-close').tap();
            await expect(liste(page)).not.toHaveClass(LISTE_OUVERTE);
            await expect
                .poll(() => page.evaluate(() => !!document.fullscreenElement))
                .toBe(true);

            await toucherEnHaut(page, cadenas(page));
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
            await expect
                .poll(() => dansLePleinEcran('live-player-lock-layer'))
                .toBe(true);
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
            await page.evaluate(() => document.exitFullscreen());
            await expect
                .poll(() => page.evaluate(() => !!document.fullscreenElement))
                .toBe(false);

            // Couché, une seule ligne : ‹ · le nom · le cadenas, à côté du
            // coin des commandes. Couchées, les chaînes disent « Tourne ton
            // téléphone » : la chaîne s'est touchée debout, puis le téléphone
            // se couche avec elle.
            await page.setViewportSize(COUCHE);
            await expect(cadenas(page)).toHaveCount(1);
            const cCouche = await boite(cadenas(page));
            const rCouche = await boite(retour(page));
            const nCouche = await boite(
                page.locator('.live-player-phone__title')
            );
            expect(nCouche.x).toBeGreaterThan(rCouche.x + rCouche.width);
            expect(cCouche.x).toBeGreaterThanOrEqual(nCouche.x + nCouche.width);
            expect(
                Math.abs(
                    cCouche.y +
                        cCouche.height / 2 -
                        (rCouche.y + rCouche.height / 2)
                )
            ).toBeLessThan(4);
            await seulDansSonCoin(page);

            // Couché, en plein écran : la liste d'un côté, l'image de
            // l'autre ; toucher l'image la ferme, sans mettre en pause.
            await toucherEnHaut(
                page,
                dock(page).getByRole('button', {
                    name: 'Passer en plein écran',
                    exact: true,
                })
            );
            await toucherEnHaut(page, boutonListe(page));
            await listePosee(page, 16);
            await image(page, 'telephone-liste-couche.png');
            await toucherLaVue(page, 0.8, 0.5);
            await expect(liste(page)).not.toHaveClass(LISTE_OUVERTE);
            // read once: le toucher a fait son effet ; attendre pardonnerait une pause
            expect(await enPause(page)).toBe(false);
            await page.evaluate(() => document.exitFullscreen());
            await expect
                .poll(() => page.evaluate(() => !!document.fullscreenElement))
                .toBe(false);
            await expect(boutonListe(page)).toHaveCount(0);

            await toucherEnHaut(page, cadenas(page));
            await expect(lecteur(page)).toHaveClass(/player-shell--locked/);
            await expect(
                lecteur(page).locator('button').filter({ visible: true })
            ).toHaveCount(0);
            await toucherLaVue(page);
            await rond(page).tap();
            await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
            await page.setViewportSize(DEBOUT);

            // Verrouillé, « retour » ne ferme rien et montre le rond ;
            // déverrouillé, « retour » met la chaîne en petit.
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
    });
});
