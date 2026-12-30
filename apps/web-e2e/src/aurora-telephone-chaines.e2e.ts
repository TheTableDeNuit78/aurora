import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Les chaînes du Direct au téléphone tenu debout, comme `direct.html`
 * (:52-57, :158-200) : une ligne par chaîne, sans carte — le logo de 48 px,
 * le nom, l'étoile ronde de 30 px à droite —, un trait fin entre deux lignes,
 * d'un bord à l'autre de l'écran (la page n'a pas de marge, chaque ligne a ses
 * 16 px : `appareils.css:171-180`, `:398`) ; le haut de la page garde ses
 * 16 px. Le PC et le téléphone couché gardent leurs tuiles (Hugo, 7 déc. 2026
 * à 19:53 : « fait les autres ecrans de telephone » ; 21:10 : « termine aussi
 * toute la maquette du téléphone »).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };
const LIGNE = 71;

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

async function ouvrirLeDirect(page: Page): Promise<Locator> {
    await addXtreamPortal(page, COMPTE);
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    const grille = page.locator('app-grid-list#live-channel-tiles');
    await expect(
        grille.locator('mat-card.grid-card--tile').nth(3)
    ).toBeVisible();
    return grille;
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone les chaînes du Direct, téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('une ligne par chaîne, d’un bord à l’autre, 71 px, un trait entre deux, le haut à 16 px ; toucher l’étoile la bascule sans ouvrir la chaîne ; la liste masquée, « Direct » commence après le bouton de retour, et la page des catégories reste la sienne', async ({
        page,
    }) => {
        const grille = await ouvrirLeDirect(page);
        const lignes = grille.locator('mat-card.grid-card--tile');

        // Une colonne, d'un bord à l'autre, un pas de 71 px.
        const boites = [];
        for (let i = 0; i < 4; i++) {
            boites.push(await boite(lignes.nth(i)));
        }
        for (const b of boites) {
            expect(Math.round(b.x)).toBe(0);
            expect(Math.round(b.width)).toBe(TELEPHONE.width);
            expect(Math.round(b.height)).toBe(LIGNE);
        }
        for (let i = 1; i < boites.length; i++) {
            expect(Math.round(boites[i].y - boites[i - 1].y)).toBe(LIGNE);
        }

        // Sans carte : ni fond, ni coins ; le trait de 1 px, transparent sur
        // la première, gris sur les suivantes.
        const style = (n: number) =>
            lignes.nth(n).evaluate((l) => {
                const s = getComputedStyle(l);
                return {
                    fond: s.backgroundColor,
                    coins: s.borderTopLeftRadius,
                    trait: s.borderTopWidth,
                    couleur: s.borderTopColor,
                    gauche: s.paddingLeft,
                };
            });
        expect(await style(0)).toEqual({
            fond: 'rgba(0, 0, 0, 0)',
            coins: '0px',
            trait: '1px',
            couleur: 'rgba(0, 0, 0, 0)',
            gauche: '16px',
        });
        expect(await style(1)).toEqual({
            fond: 'rgba(0, 0, 0, 0)',
            coins: '0px',
            trait: '1px',
            couleur: 'rgb(42, 42, 54)',
            gauche: '16px',
        });

        // Le logo de 48 px à 16 px du bord ; l'étoile ronde de 30 px,
        // toujours là, à 16 px du bord droit ; le numéro caché.
        const premiere = lignes.first();
        const logo = await boite(premiere.locator('.channel-tile-logo'));
        expect(Math.round(logo.x)).toBe(16);
        expect(Math.round(logo.width)).toBe(48);
        expect(Math.round(logo.height)).toBe(48);
        const etoile = premiere.getByTestId('grid-card-fav');
        const e = await boite(etoile);
        expect(Math.round(e.width)).toBe(30);
        expect(Math.round(e.height)).toBe(30);
        expect(Math.round(e.x + e.width)).toBe(TELEPHONE.width - 16);
        expect(await etoile.evaluate((x) => getComputedStyle(x).opacity)).toBe(
            '1'
        );
        for (const numero of await grille
            .getByTestId('channel-tile-number')
            .all()) {
            await expect(numero).toBeHidden();
        }

        // Le haut de la page garde la marge de la maquette (16 px).
        const haut = await boite(grille.locator('> .live-page-header'));
        expect(Math.round(haut.x)).toBe(16);
        expect(Math.round(haut.x + haut.width)).toBe(TELEPHONE.width - 16);
        const outils = await boite(
            grille.locator('> app-live-showcase-toolbar')
        );
        expect(Math.round(outils.x)).toBe(16);

        // Toucher l'étoile la bascule sans ouvrir la chaîne.
        const adresse = page.url();
        await expect(etoile).toHaveAttribute('aria-pressed', 'false');
        await etoile.tap();
        await expect(etoile).toHaveAttribute('aria-pressed', 'true');
        expect(page.url()).toBe(adresse);
        await etoile.tap();
        await expect(etoile).toHaveAttribute('aria-pressed', 'false');

        // 3R-TEL-RETOUR-COUVRE-DIRECT-F5 : la liste d'un portail Stalker se
        // masque au téléphone, et cet état vaut pour le Direct de tous les
        // comptes ; le bouton qui la ramène flottait sur « Direct ».
        await page.evaluate(() =>
            localStorage.setItem('live-sidebar-state:portal', 'collapsed')
        );
        await page.reload();
        const retour = page.locator('.content-container > .sidebar-restore');
        await expect(retour).toBeVisible();
        await expect(
            page.locator('app-grid-list mat-card.grid-card--tile').first()
        ).toBeVisible();
        await expect(
            page.locator('app-workspace-shell-context-sidebar')
        ).toHaveClass(/category-page/);

        const bouton = await boite(retour);
        const titre = await boite(page.getByTestId('live-page-title'));
        expect(titre.x).toBeGreaterThanOrEqual(bouton.x + bouton.width);
        expect(Math.round(titre.x)).toBe(56);

        await retour.tap();
        await expect(retour).toHaveCount(0);
        expect(
            Math.round((await boite(page.getByTestId('live-page-title'))).x)
        ).toBe(16);
    });

    // 4.66 : chez Hugo, 7 332 chaînes ont leur logo sur un site qui ne répond
    // plus ; un autre site du même compte tient les mêmes images. Au PC, le
    // réseau de l'app les y demande (idée 55) ; au téléphone, la page.
    test('dans l’app, un site de logos a déménagé : à l’ouverture suivante, la chaîne a son logo, et l’ancien site n’est plus demandé', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const ANCIEN = 'http://logos-avant.test';
        const NEUF = 'http://logos-neufs.test';
        await page.addInitScript(() => {
            Object.assign(window, { AuroraPhone: { tell: () => undefined } });
        });

        // 120 chaînes : les 60 premières, celles qu'on voit, à l'ancien site.
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const demande = new URL(route.request().url());
            if (demande.searchParams.get('action') !== 'get_live_streams')
                return route.fallback();
            const adresse = new URL(`${MOCK_SERVER}/xtream`);
            adresse.search = demande.search;
            adresse.searchParams.delete('targetId');
            const response = await route.fetch({ url: adresse.toString() });
            const json = (await response.json()) as { payload: object[] };
            json.payload = Array.from({ length: 120 }, (_, rang) => ({
                ...json.payload[rang % json.payload.length],
                num: rang + 1,
                stream_id: 8_000_001 + rang,
                name: `Chaîne ${String(rang + 1).padStart(3, '0')}`,
                stream_icon: `${rang < 60 ? ANCIEN : NEUF}/l/${rang + 1}.png`,
            }));
            return route.fulfill({ response, json });
        });
        const demandesALAncien: string[] = [];
        await page.route(`${ANCIEN}/**`, (route) => {
            demandesALAncien.push(route.request().url());
            return route.abort('connectionrefused');
        });
        await page.route(`${NEUF}/**`, (route) => {
            const [, numero] =
                /\/l\/(\d+)\.png$/.exec(route.request().url()) ?? [];
            if (!numero) return route.fulfill({ status: 404, body: '' });
            return route.fulfill({
                contentType: 'image/svg+xml',
                body: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="20" fill="#1d6fdc"/><text x="48" y="62" font-family="Arial" font-size="40" font-weight="700" fill="#fff" text-anchor="middle">${numero}</text></svg>`,
            });
        });

        await page.reload();
        await ouvrirLeDirect(page);
        // Cherché derrière, sans doigt sur la page ; l'app d'avant ne cherche
        // rien : elle passe, et tombe plus bas, après son image.
        await page
            .waitForFunction(
                ({ cle, site }) => {
                    const comptes = Object.values(
                        JSON.parse(localStorage.getItem(cle) ?? '{}')
                    ) as { at: number; sites: Record<string, string> }[];
                    return comptes.some(
                        ({ at, sites }) =>
                            at > 0 && Object.values(sites).includes(site)
                    );
                },
                { cle: 'aurora.moved-pictures', site: NEUF },
                { polling: 250, timeout: 40_000 }
            )
            .catch(() => undefined);

        // L'app rouverte : la page d'avant ne demande plus rien.
        const direct = page.url();
        await page.goto('about:blank');
        demandesALAncien.length = 0;
        await page.goto(direct);
        const premiere = page
            .locator('app-grid-list#live-channel-tiles')
            .locator('mat-card.grid-card--tile')
            .first();
        await expect(premiere).toContainText('Chaîne 001', { timeout: 20_000 });
        await importFini(page);
        await pictureForCase(page, 'tel-logos-demenages');

        const logo = premiere.locator('.channel-tile-logo img');
        await expect(logo).toHaveClass(/is-loaded/);
        await expect
            .poll(() =>
                logo.evaluate((image: HTMLImageElement) => image.naturalWidth)
            )
            .toBeGreaterThan(0);
        expect(demandesALAncien).toEqual([]);
    });
});
