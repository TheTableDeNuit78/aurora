import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { showStalkerPortals } from './stalker-portals.helpers';
import { showM3uPlaylists } from './workspace-bar.helpers';

/**
 * Le premier lancement au téléphone tenu debout (Hugo, 8 déc. 2026 à 01:41 :
 * « prendre celui du pc et voir si on peut l'adapter sur mobile » ; 02:31 :
 * « Et le premier lancement, ouais, fais-le ») : la Bienvenue du PC, à la
 * taille du téléphone — marge de 16 px, titre de 30 px, Xtream | M3U côte à
 * côte, champs de 46 px, « Se connecter » sur toute la largeur de la carte,
 * des cibles de 44 px, rien qui défile de côté, le bas atteint en défilant.
 * Le PC et le téléphone couché gardent la Bienvenue d'avant.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-bienvenue`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

const TELEPHONE = { width: 390, height: 844 };

/**
 * La Bienvenue monte pendant 380 ms à chaque ouverture
 * (empty-state.component.scss) : une boîte lue avant la fin tombe à côté
 * (43,99998 px pour 44).
 */
async function posee(page: Page) {
    await page
        .locator('app-empty-state')
        .first()
        .evaluate(async (racine) => {
            const finies = racine
                .getAnimations({ subtree: true })
                .filter((a) =>
                    Number.isFinite(
                        Number(a.effect?.getComputedTiming().endTime)
                    )
                );
            await Promise.all(finies.map((a) => a.finished.catch(() => null)));
        });
}

async function bienvenue(page: Page, adresse = '/workspace/dashboard') {
    await page.route(/^https:\/\//, (route) => route.abort());
    await page.goto(adresse);
    const bloc = page.getByTestId('welcome-account');
    await expect(bloc).toBeVisible({ timeout: 30_000 });
    await posee(page);
    return bloc;
}

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('sans boîte');
    return b;
}

test.describe('@telephone la Bienvenue au téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    // For one run only: the settings that left, the hidden M3U, in the app.
    for (const [name, address, row] of [
        [
            'OPTION-FORMAT-DU-FLUX-F5-TEL',
            '/workspace/settings/playback',
            '.settings-section',
        ],
        [
            'OPTION-TABLEAU-DE-BORD-F5-TEL',
            '/workspace/settings/dashboard',
            '[data-setting-id="dashboard-hero"]',
        ],
        [
            'IDEE-M3U-CACHE-REGLAGE-F5-TEL',
            '/workspace/dashboard',
            '[data-test-id="welcome-account"]',
        ],
    ]) {
        test(`capture : ${name}`, async ({ page }) => {
            await page.route(/^https:\/\//, (route) => route.abort());
            await page.addInitScript(() => {
                localStorage.setItem('iptvnator:preferred-language', 'fr');
                Object.assign(window, {
                    AuroraPhone: { tell: () => undefined },
                });
            });
            await page.goto(address);
            const last = page.locator(row).last();
            await expect(last).toBeVisible({ timeout: 30_000 });
            if (row === '.settings-section') {
                await last.evaluate((e) =>
                    e.scrollIntoView({ block: 'center', behavior: 'instant' })
                );
            }
            const { CAPTURE_DIR: dir, CAPTURE_TAG: tag } = process.env;
            await page.screenshot({
                path: `${dir}/${name}-${tag}.png`,
                animations: 'disabled',
            });
        });
    }

    test('la Bienvenue : la marge et le titre, Xtream, le bas de la page, M3U, puis « Portails Stalker » allumé', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await test.step('« Playlists M3U » éteint (#3309) : Xtream seul, aucun genre à choisir ; allumé, les deux', async () => {
            await bienvenue(page);
            await pictureForCase(page, 'IDEE-M3U-CACHE-REGLAGE-F5-TEL');
            await expect(page.getByTestId('welcome-server')).toBeVisible();
            for (const genre of ['welcome-kind-xtream', 'welcome-kind-m3u']) {
                await expect(page.getByTestId(genre)).toHaveCount(0);
            }
            await showM3uPlaylists(page);
            await expect(page.getByTestId('welcome-kind-m3u')).toBeVisible();
        });

        for (const adresse of ['/workspace/dashboard', '/workspace/sources']) {
            await test.step(`${adresse} : la marge, le titre, les genres côte à côte, rien de côté`, async () => {
                await bienvenue(page, adresse);

                // Rien ne défile de côté, ni la page, ni la place de la Bienvenue.
                expect(
                    await page.evaluate(
                        () => document.documentElement.scrollWidth
                    )
                ).toBeLessThanOrEqual(TELEPHONE.width);
                const place = page.locator('app-empty-state').first();
                const largeurs = await place.evaluate((e) => ({
                    scroll: e.scrollWidth,
                    client: e.clientWidth,
                }));
                expect(largeurs.scroll).toBeLessThanOrEqual(largeurs.client);

                // Le titre : à 16 px du bord, 358 px de large, 30 px.
                const titre = page.locator('.welcome-account__title');
                const t = await boite(titre);
                expect(Math.abs(t.x - 16)).toBeLessThanOrEqual(1);
                expect(Math.abs(t.width - 358)).toBeLessThanOrEqual(1);
                expect(
                    await titre.evaluate((e) => getComputedStyle(e).fontSize)
                ).toBe('30px');

                // Xtream | M3U sur une ligne, même largeur, 44 px au moins.
                const xtream = await boite(
                    page.getByTestId('welcome-kind-xtream')
                );
                const m3u = await boite(page.getByTestId('welcome-kind-m3u'));
                expect(Math.abs(xtream.y - m3u.y)).toBeLessThanOrEqual(1);
                expect(Math.abs(xtream.width - m3u.width)).toBeLessThanOrEqual(
                    1
                );
                expect(xtream.height).toBeGreaterThanOrEqual(44);
                expect(xtream.x).toBeGreaterThanOrEqual(16);
                expect(m3u.x + m3u.width).toBeLessThanOrEqual(374 + 1);
                // C546 D : « Portails Stalker » éteint par défaut, aucun portail :
                // pas de lien Stalker (la maquette du téléphone n'en a pas).
                await expect(page.getByTestId('welcome-stalker')).toHaveCount(
                    0
                );
            });
        }

        await bienvenue(page);

        await test.step('Xtream : les champs de 46 px l’un sous l’autre, « Se connecter » sur toute la carte', async () => {
            const serveur = page.getByTestId('welcome-server');
            const caseServeur = await boite(serveur.locator('xpath=..'));
            expect(Math.abs(caseServeur.height - 46)).toBeLessThanOrEqual(1);
            expect(
                await serveur.evaluate((e) => getComputedStyle(e).fontSize)
            ).toBe('16px');

            // Les cases, pas les champs : l'œil du mot de passe est dans sa case.
            const id = await boite(
                page.getByTestId('welcome-username').locator('xpath=..')
            );
            const mdp = await boite(
                page.getByTestId('welcome-password').locator('xpath=..')
            );
            expect(mdp.y).toBeGreaterThanOrEqual(id.y + 30);
            expect(Math.abs(mdp.x - id.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(mdp.width - id.width)).toBeLessThanOrEqual(1);

            const connecter = await boite(page.getByTestId('welcome-connect'));
            expect(Math.abs(connecter.width - 324)).toBeLessThanOrEqual(2);
            expect(connecter.height).toBeGreaterThanOrEqual(48);
        });

        await test.step('le bas s’atteint en défilant, au-dessus de la barre du bas ; pas de « Restaurer »', async () => {
            const francais = await boite(
                page
                    .getByTestId('welcome-french-only')
                    .locator('xpath=ancestor::label[1]')
            );
            expect(francais.height).toBeGreaterThanOrEqual(44);

            // Le défilement de l'Accueil était coupé au téléphone : la place de la
            // Bienvenue défile seule jusqu'en bas.
            await page
                .locator('app-empty-state')
                .first()
                .evaluate((e) => {
                    e.scrollTop = e.scrollHeight;
                });
            const cadenas = page.getByTestId('welcome-lock');
            await expect(cadenas).toBeInViewport();
            const barreDuBas = await boite(page.locator('nav.bottom-bar'));
            const c = await boite(cadenas);
            expect(c.y + c.height).toBeLessThanOrEqual(barreDuBas.y + 1);

            // La sauvegarde mène aux Réglages > Sauvegarde, cachée au téléphone
            // dans un navigateur ; l'app, elle, l'offre
            // (aurora-telephone-reglages-section.e2e.ts).
            await expect(
                page.getByTestId('welcome-restore-backup')
            ).toBeHidden();
        });

        await test.step('M3U : l’adresse de 46 px, le fichier de 44 px, le bouton sur toute la carte', async () => {
            await page.getByTestId('welcome-kind-m3u').tap();

            const adresse = page.getByTestId('welcome-m3u-url');
            await expect(adresse).toBeVisible();
            const caseAdresse = await boite(adresse.locator('xpath=..'));
            expect(Math.abs(caseAdresse.height - 46)).toBeLessThanOrEqual(1);
            const fichier = await boite(page.getByTestId('welcome-m3u-file'));
            expect(fichier.height).toBeGreaterThanOrEqual(44);
            // Le fichier de ce téléphone, jamais « ce PC ».
            const mots = await page
                .getByTestId('welcome-m3u-file')
                .evaluate((e) => (e as HTMLElement).innerText.trim());
            expect(mots).toMatch(/phone|téléphone/);
            expect(mots).not.toMatch(/\bPC\b/);
            const bouton = await boite(page.getByTestId('welcome-m3u-connect'));
            expect(Math.abs(bouton.width - 324)).toBeLessThanOrEqual(2);
        });

        await test.step('« Portails Stalker » allumé : son lien sous les genres, 44 px', async () => {
            await bienvenue(page);
            await showStalkerPortals(page);

            const lien = page.getByTestId('welcome-stalker');
            await expect(lien).toBeVisible();
            // Revenue des Réglages, elle s'est rouverte : elle remonte.
            await posee(page);
            const xtream = await boite(page.getByTestId('welcome-kind-xtream'));
            const stalker = await boite(lien);
            expect(stalker.y).toBeGreaterThan(xtream.y + xtream.height - 1);
            expect(stalker.height).toBeGreaterThanOrEqual(44);
        });
    });
});

test.describe('@telephone la Bienvenue garde sa taille ailleurs', () => {
    test('au PC : le titre et « Restaurer » d’avant', async ({ page }) => {
        await page.setViewportSize({ width: 1264, height: 681 });
        await bienvenue(page);
        expect(
            await page
                .locator('.welcome-account__title')
                .evaluate((e) => getComputedStyle(e).fontSize)
        ).not.toBe('30px');
        await expect(page.getByTestId('welcome-restore-backup')).toBeVisible();
        // Au PC, le fichier de « ce PC », jamais celui du téléphone.
        await showM3uPlaylists(page);
        await page.getByTestId('welcome-kind-m3u').click();
        const mots = await page
            .getByTestId('welcome-m3u-file')
            .evaluate((e) => (e as HTMLElement).innerText.trim());
        expect(mots).toMatch(/\bPC\b/);
        expect(mots).not.toMatch(/phone|téléphone/);
    });
    // 3R-TEL-VERTICAL-F5 (C411 B) : le téléphone couché n'a plus de
    // bienvenue à lui (l'app lui demande de se redresser :
    // aurora-telephone-debout.e2e.ts).
});
