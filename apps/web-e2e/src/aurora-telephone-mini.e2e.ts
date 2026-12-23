import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    routeMovieClip,
} from './xtream-series-playback.fixture';

/**
 * Le mini-lecteur du téléphone (3R-TEL-MINI-LECTEUR-F5, T-TEL-MINI-LECTEUR,
 * et 3R-TEL-MINI-AUTRE-FICHE ; la maquette mini-lecteur) : le ‹ du lecteur
 * en plein écran le met en petit, en bas à droite, sans couper le film ; le
 * 2e retour quitte la fiche et le mini reste ; « en grand » ramène la fiche
 * gardée telle quelle, même après une autre fiche ouverte entre-temps ; ✕
 * ferme. L'image tirée vers le bas fait comme ‹ (idée 179). Sur le PC, rien
 * ne change : « Fermer le lecteur » ferme.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-mini`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const DEBOUT = { width: 390, height: 844 };
const FICHE = /\/vod\/[^/]+\/[^/]+/;

const lecteur = (page: Page) =>
    page.locator('app-portal-inline-player section.player-shell');
const retour = (page: Page) =>
    page.locator('[data-testid="inline-player-phone-back"]');
const mini = (page: Page) => page.locator('[data-testid="mini-player"]');
const titre = (page: Page) => page.locator('.details__title').first();

/** Le .mkv du faux serveur irait à hls.js : la fiche le reçoit en .mp4. */
async function ficheEnMp4(page: Page): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_vod_info') {
            return route.fallback();
        }
        const url = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') url.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        body.payload.movie_data.container_extension = 'mp4';
        await route.fulfill({ response, json: body });
    });
}

/** Le compte, l'app en français, la liste des films. */
async function lesFilms(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    const base = page.url().replace(/\/vod.*$/, '');
    await page.goto(`${base}/vod`);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(page.locator('app-grid-list mat-card').first()).toBeVisible({
        timeout: 20_000,
    });
}

/** La fiche du film n° `rang` de la liste ; rend son titre. */
async function ouvrirFiche(page: Page, rang: number): Promise<string> {
    const avant = page.url();
    await page.locator('app-grid-list mat-card').nth(rang).click();
    await page.waitForURL(
        (url) => FICHE.test(url.toString()) && url.toString() !== avant,
        { timeout: 15_000 }
    );
    await expect(titre(page)).not.toBeEmpty({ timeout: 20_000 });
    return (await titre(page).innerText()).trim();
}

/** « Lire » sur la fiche ouverte, puis la vidéo marquée pour la suivre. */
async function lire(page: Page): Promise<void> {
    const bouton = page.locator('[data-testid="vod-primary-action"]');
    await expect(bouton).toBeVisible({ timeout: 20_000 });
    await bouton.click();
    await expect(lecteur(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('video')).toHaveCount(1, { timeout: 15_000 });
    await page
        .locator('video')
        .evaluate((video) => video.setAttribute('data-marque', 'le-film'));
}

/**
 * ‹ touché ; la barre du haut se cache 2,5 s après le dernier geste : un
 * toucher sur l'image (loin du bouton lecture) la ramène d'abord.
 */
async function reduire(page: Page): Promise<void> {
    await expect(async () => {
        const classes =
            (await page
                .locator('.player-shell__phone-top')
                .getAttribute('class')) ?? '';
        if (classes.includes('player-shell__phone-top--hidden')) {
            const b = await page.locator('video').boundingBox();
            if (b) {
                await page.touchscreen.tap(
                    b.x + b.width / 2,
                    b.y + b.height * 0.15
                );
            }
        }
        await retour(page).click({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

/**
 * Un doigt qui tire l'image vers le bas, de `part` de sa hauteur (idée 179) :
 * de vrais touchers, que Chromium peut prendre pour lui (`touch-action`).
 */
async function tirer(
    page: Page,
    part: number,
    avantDeLacher?: () => Promise<void>
): Promise<void> {
    const b = await page.locator('video').boundingBox();
    expect(b).not.toBeNull();
    if (!b) return;
    const doigt = await page.context().newCDPSession(page);
    const envoyer = (type: 'touchStart' | 'touchMove', fait: number) =>
        doigt.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: [
                {
                    x: b.x + b.width / 2,
                    y: b.y + b.height * (0.25 + part * fait),
                },
            ],
        });
    await envoyer('touchStart', 0);
    for (const fait of [0.3, 0.6, 1]) await envoyer('touchMove', fait);
    await avantDeLacher?.();
    await doigt.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
    });
    await doigt.detach();
}

/** Les boutons du mini : montrés d'un toucher s'ils ne le sont pas. */
async function boutonDuMini(page: Page, testId: string) {
    const bouton = page.locator(`[data-testid="${testId}"]`);
    if (!(await bouton.isVisible())) {
        await mini(page).click();
    }
    await expect(bouton).toBeVisible();
    return bouton;
}

/** Les largeurs dessinées des boutons du milieu : −10 s, pause, +10 s. */
async function largeursDuMilieu(page: Page): Promise<number[]> {
    const largeurs: number[] = [];
    for (const id of ['mini-back-10', 'mini-toggle', 'mini-forward-10']) {
        const b = await (await boutonDuMini(page, id)).boundingBox();
        largeurs.push(Math.round(b?.width ?? 0));
    }
    return largeurs;
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await routeMovieClip(page);
    await ficheEnMp4(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone le mini-lecteur au téléphone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test('‹ : le même film en petit, en bas à droite dans l’écran, avec ses 6 commandes, plus grandes une fois agrandi ; 2e retour, « en grand » ramène la fiche gardée, sans la recharger, même après une autre fiche ouverte ; ✕ : plus aucun film dans la page', async ({
        page,
    }, testInfo) => {
        test.setTimeout(60_000);
        await lesFilms(page);
        const nom = await ouvrirFiche(page, 0);
        const adresse = page.url();
        await lire(page);
        const demandes: string[] = [];
        page.on('request', (r) => {
            if (r.url().includes('get_vod_info')) demandes.push(r.url());
        });
        await reduire(page);

        await expect(mini(page)).toBeVisible();
        await expect(page.locator('app-portal-inline-player')).toHaveClass(
            /portal-inline-player--mini/
        );
        // Le même <video>, jamais un 2e.
        await expect(page.locator('video')).toHaveCount(1);
        await expect(page.locator('video[data-marque="le-film"]')).toHaveCount(
            1
        );
        // En bas à droite, tout entier dans l'écran.
        const b = await mini(page).boundingBox();
        expect(b).not.toBeNull();
        if (b) {
            expect(b.x).toBeGreaterThanOrEqual(0);
            expect(b.y).toBeGreaterThanOrEqual(0);
            expect(b.x + b.width).toBeLessThanOrEqual(DEBOUT.width);
            expect(b.y + b.height).toBeLessThanOrEqual(DEBOUT.height);
            expect(b.x + b.width / 2).toBeGreaterThan(DEBOUT.width / 2);
            expect(b.y + b.height / 2).toBeGreaterThan(DEBOUT.height / 2);
            expect(b.width).toBeLessThan(DEBOUT.width);
        }
        for (const id of [
            'mini-close',
            'mini-expand',
            'mini-back-10',
            'mini-toggle',
            'mini-forward-10',
        ]) {
            await boutonDuMini(page, id);
        }
        await expect(page.locator('[data-testid="mini-resize"]')).toBeVisible();
        // La maquette : 40, 46 et 40 px à l'ouverture (212 px de large).
        await expect.poll(() => largeursDuMilieu(page)).toEqual([40, 46, 40]);

        // 2e retour : la fiche part, le mini reste ; « en grand » ramène la
        // fiche gardée, sans la recharger.
        await page.goBack();
        await expect.poll(() => FICHE.test(page.url())).toBe(false);
        await expect(mini(page)).toBeVisible();
        // Le film attend sous body, seul.
        await expect(page.locator('.mini-parking video')).toHaveCount(1);
        await expect(page.locator('video')).toHaveCount(1);

        await (await boutonDuMini(page, 'mini-expand')).click();
        await page.waitForURL(adresse, { timeout: 15_000 });
        await expect(mini(page)).toHaveCount(0);
        await expect(lecteur(page)).toBeVisible();
        await expect(titre(page)).toHaveText(nom);
        await expect(page.locator('video[data-marque="le-film"]')).toHaveCount(
            1
        );
        expect(demandes).toEqual([]);

        // Une autre fiche ouverte sans lancer pendant le mini : « en grand »
        // ramène la 1re, son film toujours là — repris à son début : il ne
        // dure que 30 s.
        await page.locator('video').evaluate((video: HTMLVideoElement) => {
            video.currentTime = 0;
        });
        // Le mini gardé en grand d'une fois sur l'autre, sur toute la largeur
        // (3R-TEL-MINI-BOUTONS-AGRANDIS-F1) : ses boutons ont grandi avec lui.
        await page.evaluate(() =>
            localStorage.setItem(
                'aurora:mini-lecteur',
                JSON.stringify({ x: 12, y: 600, width: 366 })
            )
        );
        // L'idée 179 : tirée un peu, l'image remonte ; plus loin, elle suit le
        // doigt et devient la petite vidéo, le même film.
        const haut = async () =>
            Math.round((await lecteur(page).boundingBox())?.y ?? -1);
        await tirer(page, 0.07, async () => {
            await expect.poll(haut).toBe(Math.round(DEBOUT.height * 0.07));
        });
        await expect.poll(haut).toBe(0);
        await expect(mini(page)).toHaveCount(0);
        await tirer(page, 0.4, async () => {
            await expect.poll(haut).toBe(Math.round(DEBOUT.height * 0.4));
            await page.screenshot({
                path: testInfo.outputPath('tirer-vers-le-bas.png'),
            });
        });
        await expect(mini(page)).toBeVisible();
        await expect(page.locator('video[data-marque="le-film"]')).toHaveCount(
            1
        );
        await expect.poll(() => largeursDuMilieu(page)).toEqual([48, 56, 48]);
        await page.screenshot({
            path:
                process.env['CAPTURE_PNG'] ||
                testInfo.outputPath('mini-agrandi.png'),
        });
        await page.goBack();
        await expect.poll(() => FICHE.test(page.url())).toBe(false);

        // 3R-TEL-MINI-AUTRE-FICHE : la 2e fiche vide puis remplit la
        // sélection du magasin avec son film.
        const autre = await ouvrirFiche(page, 1);
        const adresseDeLAutre = page.url();
        expect(autre).not.toBe(nom);
        await expect(mini(page)).toBeVisible();

        await (await boutonDuMini(page, 'mini-expand')).click();
        await page.waitForURL(adresse, { timeout: 15_000 });
        await expect(titre(page)).toHaveText(nom);
        await expect(lecteur(page)).toBeVisible();
        await expect(page.locator('video')).toHaveCount(1);
        await expect(page.locator('video[data-marque="le-film"]')).toHaveCount(
            1
        );

        // ✕ ferme le mini, sur la liste : plus aucun film dans la page. La
        // fiche ramenée s'est ajoutée après l'autre : deux retours.
        await reduire(page);
        await expect(mini(page)).toBeVisible();
        await page.goBack();
        await expect.poll(() => page.url()).toBe(adresseDeLAutre);
        await page.goBack();
        await expect.poll(() => FICHE.test(page.url())).toBe(false);

        await (await boutonDuMini(page, 'mini-close')).click();
        await expect(mini(page)).toHaveCount(0);
        await expect(page.locator('video')).toHaveCount(0);
        await expect(page.locator('.mini-parking > *')).toHaveCount(0);
    });
});

test.describe('@telephone les cases de l’Historique', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test('un film « FR - » regardé : le nom de sa carte ; lancé de là, deux Retours, il continue en petit', async ({
        page,
        request,
    }, testInfo) => {
        test.setTimeout(150_000);
        const langues = { username: 'langues', password: 'langues' };
        const image = (nom: string) =>
            page.screenshot({ path: testInfo.outputPath(nom) });
        const film = page.locator('video[data-marque="le-film"]');
        const heure = () =>
            film.evaluate((v: HTMLVideoElement) => v.currentTime);
        await request.post(
            `${MOCK_SERVER}/reset?username=langues&password=langues`
        );
        await addXtreamPortal(page, langues);
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
        await importFini(page);

        // Sa carte dans Films : le nom du fournisseur commence par « FR - ».
        const carte = page
            .locator('app-grid-list mat-card[title^="FR - "]')
            .first();
        await expect(carte).toBeVisible({ timeout: 20_000 });
        await carte.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        const nom = (await carte.locator('.title').innerText()).trim();
        expect(nom).not.toBe('');
        expect(nom).not.toMatch(/^FR/);
        await image('historique-carte-films.png');

        // Regardé jusqu'au milieu, puis fermé.
        await carte.tap();
        await page.waitForURL((url) => FICHE.test(url.toString()), {
            timeout: 15_000,
        });
        await lire(page);
        await film.evaluate((v: HTMLVideoElement) => {
            v.currentTime = 14;
        });
        await expect.poll(heure, { timeout: 20_000 }).toBeGreaterThan(15);
        await reduire(page);
        await (await boutonDuMini(page, 'mini-close')).click();
        await expect(page.locator('video')).toHaveCount(0);
        await page.waitForTimeout(1_500);

        await page.goto('/workspace/global-recent');
        const ligne = page.locator('li.hist-row').first();
        const reprendre = page.locator('.hist-resume__card').first();
        await expect(ligne).toBeVisible({ timeout: 20_000 });
        await expect(reprendre).toBeVisible({ timeout: 20_000 });
        for (const titre of [
            ligne.locator('.hist-title'),
            reprendre.locator('.hist-resume__name'),
        ]) {
            await expect(titre).toContainText(nom);
            await expect(
                titre.getByTestId('history-title-language')
            ).toHaveText(/^\s*FR\s*$/);
            await expect(titre).not.toContainText('FR -');
        }
        await image('historique-nom-fr.png');

        // Lancé depuis l'Historique, puis deux Retours d'Android.
        await reprendre.tap();
        await expect(async () => {
            if (!(await page.locator('video').count())) {
                await page
                    .locator('[data-testid="vod-primary-action"]')
                    .tap({ timeout: 1_500 });
            }
            await expect(page.locator('video')).toHaveCount(1, {
                timeout: 5_000,
            });
        }).toPass({ timeout: 30_000 });
        await page.locator('video').evaluate((v: HTMLVideoElement) => {
            v.setAttribute('data-marque', 'le-film');
            v.loop = true;
            v.currentTime = 2;
        });
        await expect.poll(heure, { timeout: 20_000 }).toBeGreaterThan(3);
        await image('historique-lecture.png');

        await page.goBack();
        await expect(mini(page)).toBeVisible();
        await expect(film).toHaveCount(1);
        await image('historique-retour-1.png');

        await page.goBack();
        await expect(ligne).toBeVisible();
        await expect(mini(page)).toBeVisible();
        await expect(film).toHaveCount(1);
        const ici = await heure();
        await expect.poll(heure).toBeGreaterThan(ici + 1);
        await image('historique-retour-2.png');
    });
});

test.describe('@telephone le mini-lecteur sur le PC', () => {
    test('aucun cadenas ; « Fermer le lecteur » ferme, jamais de mini', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await lesFilms(page);
        await ouvrirFiche(page, 0);
        await lire(page);
        await expect(page.locator('.player-shell__header')).toHaveCount(1);
        await expect(
            page.getByRole('button', { name: 'Verrouiller l’écran' })
        ).toHaveCount(0);
        await expect(
            page.locator('[data-testid="inline-player-lock-layer"]')
        ).toHaveCount(0);
        await expect(lecteur(page)).not.toHaveClass(/player-shell--locked/);
        await page
            .locator('.player-shell__actions button')
            .filter({ hasText: 'Fermer le lecteur' })
            .click();
        await expect(lecteur(page)).toHaveCount(0);
        await expect(mini(page)).toHaveCount(0);
        await expect(page.locator('video')).toHaveCount(0);
    });
});
