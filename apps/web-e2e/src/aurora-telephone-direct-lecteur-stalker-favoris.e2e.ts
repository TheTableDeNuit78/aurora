import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { chainesQuiJouent } from './live-channels-playing.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
} from './stalker-portal.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Le lecteur du Direct au téléphone, hors du Direct d'Xtream
 * (3R-TEL-LECTEUR-DIRECT-STALKER-F5, 3R-TEL-LECTEUR-DIRECT-FAVORIS-F5) : une
 * chaîne de Stalker ou des Favoris joue sur tout l'écran noir, avec ‹ et son
 * nom (`lecteur.html`, vue « Direct »), jamais dans la mise en page du PC ;
 * ‹ la met en petit sur la page où elle a été touchée — la grille de Stalker,
 * ou la liste, qui prend alors toute la page, sans le guide ; ✕ l'arrête. Le
 * PC ne change pas.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-direct-lecteur-stalker-favoris`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const COMPTE = { username: 'marketing', password: 'marketing' };
const LANGUE = 'iptvnator:preferred-language';
const DEBOUT = { width: 390, height: 844 };
const PC = { width: 1280, height: 800 };
/** Un faux boîtier à lui : l'état du faux portail ne se partage pas. */
const MAC = '00:1A:79:7D:00:01';

const STALKER = 'app-stalker-live-stream-layout';
const FAVORIS = 'app-unified-live-tab';

/** Le lecteur de la page : dans elle, ou garé sous body en petit. */
const lecteur = (page: Page, hote: string) =>
    page.locator(`${hote} .video-player, .mini-parking .video-player`);
const retour = (page: Page) =>
    page.locator('[data-testid="live-player-phone-back"]');
const mini = (page: Page) => page.locator('[data-testid="mini-player"]');
const grille = (page: Page) =>
    page.locator(`${STALKER} app-stalker-itv-all-items mat-card`);

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/** Touchée : la chaîne joue, sa vidéo est là. */
async function jouer(page: Page, hote: string, cible: Locator) {
    await cible.tap();
    await expect(lecteur(page, hote)).toBeVisible({ timeout: 15_000 });
    await expect(lecteur(page, hote).locator('video')).toHaveCount(1, {
        timeout: 15_000,
    });
}

/** Le lecteur couvre tout l'écran, ‹ et le nom de la chaîne en haut. */
async function toutLEcran(page: Page, hote: string) {
    await expect(lecteur(page, hote)).toHaveClass(/live-player-phone/);
    await expect(lecteur(page, hote)).not.toHaveClass(
        /live-player-phone--mini/
    );
    await expect
        .poll(async () => {
            const b = await boite(lecteur(page, hote));
            return [b.x, b.y, Math.round(b.width), Math.round(b.height)];
        })
        .toEqual([0, 0, DEBOUT.width, DEBOUT.height]);
    await expect(retour(page)).toBeVisible();
    await expect(page.locator('.live-player-phone__title')).not.toBeEmpty();
}

/** ⏮ ou ⏭ touché ; la barre, si elle s'est cachée, ramenée d'abord. */
async function changerDeChaine(
    page: Page,
    sens: 'before' | 'after'
): Promise<void> {
    await expect(async () => {
        const barre = lecteur(page, FAVORIS).locator('.player-controls__bar');
        const classes = (await barre.getAttribute('class')) ?? '';
        if (!classes.includes('player-controls__bar--visible')) {
            const b = await boite(lecteur(page, FAVORIS).locator('video'));
            await page.touchscreen.tap(
                b.x + b.width / 2,
                b.y + b.height * 0.15
            );
        }
        await lecteur(page, FAVORIS)
            .getByTestId(`player-controls-channel-${sens}`)
            .click({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

/** Les boutons du mini : montrés d'un toucher s'ils ne le sont pas. */
async function boutonDuMini(page: Page, testId: string): Promise<Locator> {
    const bouton = page.locator(`[data-testid="${testId}"]`);
    if (!(await bouton.isVisible())) {
        await mini(page).tap();
    }
    await expect(bouton).toBeVisible();
    return bouton;
}

/** ‹ : en petit, « Direct », la page dessous ; puis ✕ l'arrête. */
async function enPetitPuisFerme(page: Page, hote: string) {
    await retour(page).tap();
    await expect(mini(page)).toBeVisible();
    await expect(lecteur(page, hote)).toHaveClass(/live-player-phone--mini/);
    await expect(page.locator('video')).toHaveCount(1);
    await expect(page.locator('[data-testid="mini-live"]')).toBeVisible();
    const m = await boite(mini(page));
    expect(m.width).toBeLessThan(DEBOUT.width);
    expect(m.x + m.width).toBeLessThanOrEqual(DEBOUT.width);
    expect(m.y + m.height).toBeLessThanOrEqual(DEBOUT.height);
    await expect(page.locator(`${hote} .epg`)).toHaveCount(0);
}

async function fermer(page: Page, hote: string) {
    await (await boutonDuMini(page, 'mini-close')).tap();
    await expect(lecteur(page, hote)).toHaveCount(0);
    await expect(page.locator('video')).toHaveCount(0);
}

/**
 * Au téléphone, les catégories sont dans le tiroir de l'en-tête, son seul
 * accès (`mobile-layout.e2e.ts`) ; en toucher une ferme le tiroir.
 */
async function toucherUneCategorie(page: Page) {
    await page.getByTestId('context-drawer-toggle').tap();
    const categorie = page.locator('.context-panel .category-item').nth(1);
    await expect(categorie).toBeVisible({ timeout: 10_000 });
    await categorie.tap();
}

/** La liste prend la page sous le mini : plus de la moitié de l'écran. */
async function laListeEstLaPage(page: Page, hote: string) {
    const liste = await boite(page.locator(`${hote} > .sidebar`));
    expect(liste.height).toBeGreaterThan(DEBOUT.height / 2);
    expect(Math.round(liste.width)).toBe(DEBOUT.width);
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.describe('@telephone @stalker le lecteur du Direct de Stalker', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );

    test.beforeEach(async ({ page }) => {
        await configureMockProviderBackend(page);
        await interceptStalkerRequests(page);
        await page.goto('/');
        await addStalkerPortal(page, { name: 'Direct au doigt', mac: MAC });
        await page.goto(page.url().replace(/\/vod.*$/, '/itv'));
        await expect(grille(page).first()).toBeVisible({ timeout: 20_000 });
    });

    test.describe('tenu debout', () => {
        test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

        test('la grille : tout l’écran ; ‹ en petit sur la grille ; ✕ la laisse seule ; une catégorie : de même, sur sa liste, qui prend la page, sans le guide', async ({
            page,
        }) => {
            test.setTimeout(60_000);
            await jouer(page, STALKER, grille(page).first());
            await toutLEcran(page, STALKER);
            // La grille reste vivante dessous, pour le mini.
            await expect(grille(page).first()).toBeAttached();
            await enPetitPuisFerme(page, STALKER);
            await expect(grille(page).nth(1)).toBeVisible();
            await fermer(page, STALKER);
            await expect(grille(page).first()).toBeVisible();

            // Une catégorie : tout l'écran ; ‹ en petit sur sa liste, qui
            // prend la page, sans le guide.
            await toucherUneCategorie(page);
            const chaines = page.locator(
                `${STALKER} .sidebar [data-test-id="channel-item"]`
            );
            await expect(chaines.first()).toBeVisible({ timeout: 20_000 });

            await jouer(page, STALKER, chaines.first());
            await toutLEcran(page, STALKER);
            await enPetitPuisFerme(page, STALKER);
            await laListeEstLaPage(page, STALKER);
            await fermer(page, STALKER);
            await expect(chaines.first()).toBeVisible();
        });
    });

    test.describe('le PC', () => {
        test.use({ viewport: PC });

        test('rien ne change : le lecteur et le guide du PC, sans ‹', async ({
            page,
        }) => {
            await grille(page).first().click();
            await expect(lecteur(page, STALKER)).toBeVisible({
                timeout: 15_000,
            });
            await expect(lecteur(page, STALKER)).not.toHaveClass(
                /live-player-phone/
            );
            await expect(retour(page)).toHaveCount(0);
            await expect(mini(page)).toHaveCount(0);
            await expect(page.locator(`${STALKER} .epg`)).toHaveCount(1);
            const b = await boite(lecteur(page, STALKER));
            expect(b.width).toBeLessThan(PC.width);
        });
    });
});

test.describe('@telephone le lecteur du Direct des Favoris', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test.beforeEach(async ({ page, request }) => {
        await request.post(
            `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
        );
        await page.route(/^https:\/\//, (route) => route.abort());
        await configureMockProviderBackend(page);
        await page.goto('/');
        await interceptXtreamRequests(page);
    });

    test('une chaîne favorite : tout l’écran ; ⏭ puis ⏮, la favorite d’après et celle d’avant ; ‹ en petit sur la liste, qui prend la page ; ✕', async ({
        page,
    }) => {
        test.setTimeout(60_000);
        // Elles jouent : tombée, une chaîne montre sa carte d'erreur, sans les
        // commandes ni leurs deux boutons.
        await chainesQuiJouent(page);
        // L'étoile posée au doigt sur les deux premières chaînes du Direct
        // (aurora-telephone-favoris.e2e.ts, etoilerUneChaine).
        await addXtreamPortal(page, COMPTE);
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        await page.goto(page.url().replace(/\/vod.*$/, '/live'));
        const tuiles = page.locator(
            'app-grid-list#live-channel-tiles mat-card.grid-card--tile'
        );
        await expect(tuiles.first()).toBeVisible({ timeout: 20_000 });
        for (const rang of [0, 1]) {
            const etoile = tuiles.nth(rang).getByTestId('grid-card-fav');
            await etoile.tap();
            await expect(etoile).toHaveAttribute('aria-pressed', 'true');
        }

        await page.goto('/workspace/global-favorites');
        const pastille = page.locator('.fav-pills .fav-pill[data-pill="live"]');
        await pastille.tap();
        await expect(pastille).toHaveAttribute('aria-pressed', 'true');
        const chaine = page.locator(`${FAVORIS} app-channel-list-item`).first();
        await expect(chaine).toBeVisible({ timeout: 20_000 });
        await expect(
            page.locator(`${FAVORIS} app-channel-list-item`)
        ).toHaveCount(2);

        await jouer(page, FAVORIS, chaine);
        await toutLEcran(page, FAVORIS);

        // De chaque côté de Lecture : l'autre favorite, puis la première,
        // sans repasser par la liste (3.35).
        const nom = page.locator('.live-player-phone__title');
        const premiere = await nom.innerText();
        await changerDeChaine(page, 'after');
        await expect(nom).not.toHaveText(premiere);
        await toutLEcran(page, FAVORIS);
        await expect(page.locator('video')).toHaveCount(1);
        await changerDeChaine(page, 'before');
        await expect(nom).toHaveText(premiere);
        await enPetitPuisFerme(page, FAVORIS);
        await laListeEstLaPage(page, FAVORIS);
        await fermer(page, FAVORIS);
        await expect(chaine).toBeVisible();
    });
});
