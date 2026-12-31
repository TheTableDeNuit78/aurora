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
 * La Recherche au téléphone tenu debout, comme sa maquette
 * (`notes/maquettes-appareils/maquettes/recherche.html` ; Hugo, 7 déc. 2026
 * à 19:53, #2170 : « fait les autres ecrans de telephone » ; 21:10, #2184 :
 * « termine aussi toute la maquette du téléphone ») — ce que la note du
 * codeur (T-TEL-RECHERCHE § 7) demande de mesurer à 390 × 844 :
 * avant de taper, les dernières recherches sur une ligne qui défile de côté,
 * les portes en une colonne, la porte du direct sans le Guide (« Je veux
 * toujours pas de guide sur le téléphone », 8 déc. 2026 à 02:59) ; un mot
 * tapé, les pastilles des filtres, Films puis Séries puis Chaînes, 3 cartes
 * par rangée, la chaîne en ligne ; rien trouvé, le rond de 72 px ; nulle
 * part plus large que l'écran. Le PC ne change pas, sauf un titre mal tapé
 * (l'idée 115), regardé aux deux tailles : recherche-faute-<ecran>.png.
 *
 * Le mot « atl » trouve, dans le compte « marketing » du faux serveur, un
 * film (Orbit of Atlas), une série (Flatland Detectives) et une chaîne
 * (Atlas Docs) : `marketing.generator.ts`, `marketing-live-fixtures.ts`.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const RECENTES = 'aurora-recent-searches';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };
const MOT = 'atl';

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

async function style(locator: Locator, nom: string): Promise<string> {
    return locator.evaluate(
        (e, nom) => getComputedStyle(e).getPropertyValue(nom),
        nom
    );
}

/** Rien ne dépasse l'écran sur le côté. */
async function sansDebordement(page: Page, largeur: number): Promise<void> {
    const large = await page.evaluate(
        () => document.documentElement.scrollWidth
    );
    expect(large).toBeLessThanOrEqual(largeur);
}

/**
 * Le compte ajouté, six dernières recherches gardées (assez pour défiler de
 * côté), l'app en français, l'import fini ; rend l'adresse du compte.
 */
async function preparer(page: Page): Promise<string> {
    await addXtreamPortal(page, COMPTE);
    const portail = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    expect(portail).toMatch(/\/workspace\/xtreams\/[^/]+$/);
    await page.evaluate(
        ({ langue, recentes }) => {
            localStorage.setItem(langue, 'fr');
            localStorage.setItem(
                recentes,
                JSON.stringify([
                    'Orbit of Atlas',
                    'Skyline Sentinels',
                    'Museum of Little Robots',
                    'Bubble Street Workshop',
                    'Citizens of the Beacon',
                    'Night Music',
                ])
            );
        },
        { langue: LANGUE, recentes: RECENTES }
    );
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await importFini(page);
    return portail;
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

test.describe('@telephone La Recherche, téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('avant de taper, un mot tapé, un titre mal tapé, puis rien trouvé', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const portail = await preparer(page);

        await test.step('avant de taper : les recherches sur une ligne, les portes en colonne, le direct sans Guide', async () => {
            await page.goto(`${portail}/search`);

            // Les dernières recherches : une ligne qui défile de côté, sans barre.
            const recentes = page.locator('.bloc--recentes .recentes');
            const pastilles = recentes.locator('.recente');
            await expect(pastilles).toHaveCount(6);
            const hauts = new Set<number>();
            for (const pastille of await pastilles.all()) {
                const b = await boite(pastille);
                hauts.add(Math.round(b.y));
                expect(Math.round(b.height)).toBe(34);
            }
            expect([...hauts]).toHaveLength(1);
            expect(
                await recentes.evaluate((e) => e.scrollWidth > e.clientWidth)
            ).toBe(true);
            expect(await style(recentes, 'scrollbar-width')).toBe('none');

            // Les portes : une par ligne, toutes au même bord, de même largeur.
            const portes = page.locator('[data-test-id^="search-door-"]');
            expect(await portes.count()).toBeGreaterThan(1);
            const bords = new Set<number>();
            const largeurs = new Set<number>();
            for (const porte of await portes.all()) {
                const b = await boite(porte);
                bords.add(Math.round(b.x));
                largeurs.add(Math.round(b.width));
            }
            expect([...bords]).toHaveLength(1);
            expect([...largeurs]).toHaveLength(1);

            // La porte du direct : « Chaînes — le direct », chez le fournisseur,
            // vers le Direct ; jamais le Guide. Aucune porte du disque.
            const direct = page.getByTestId('search-door-live');
            await expect(direct).toContainText('Chaînes — le direct');
            await expect(direct).toContainText('chez ton fournisseur');
            await expect(direct).not.toContainText(/guide/i);
            await expect(direct).toHaveAttribute('href', `${portail}/live`);
            await expect(page.getByTestId('search-door-disk')).toHaveCount(0);

            await sansDebordement(page, TELEPHONE.width);
        });

        await test.step('un mot tapé : les pastilles, Films puis Séries puis Chaînes, 3 cartes par rangée', async () => {
            await page.goto(`${portail}/search?q=${MOT}`);

            const films = page.getByTestId('search-phone-group-movie');
            const series = page.getByTestId('search-phone-group-series');
            const chaines = page.getByTestId('search-phone-group-live');
            await expect(films).toBeVisible({ timeout: 30_000 });
            await expect(series).toBeVisible();
            await expect(chaines).toBeVisible();

            // Les filtres : 4 pastilles de 34 px sur une ligne qui défile.
            const filtres = page.getByTestId('search-phone-filters');
            const pilules = filtres.locator('.search-pill');
            await expect(pilules).toHaveCount(4);
            const hauts = new Set<number>();
            for (const pilule of await pilules.all()) {
                const b = await boite(pilule);
                hauts.add(Math.round(b.y));
                expect(Math.round(b.height)).toBe(34);
            }
            expect([...hauts]).toHaveLength(1);
            expect(
                await filtres.evaluate((e) => e.scrollWidth > e.clientWidth)
            ).toBe(true);
            expect(await style(filtres, 'scrollbar-width')).toBe('none');

            // Films, puis Séries, puis Chaînes, de haut en bas.
            const yFilms = (await boite(films)).y;
            const ySeries = (await boite(series)).y;
            const yChaines = (await boite(chaines)).y;
            expect(yFilms).toBeLessThan(ySeries);
            expect(ySeries).toBeLessThan(yChaines);

            // Les affiches : 3 colonnes.
            for (const groupe of [films, series]) {
                const grille = groupe.locator('.results-grid');
                const colonnes = (await style(grille, 'grid-template-columns'))
                    .trim()
                    .split(/\s+/);
                expect(colonnes).toHaveLength(3);
                await expect(
                    grille.locator('app-content-card').first()
                ).toBeVisible();
            }

            // La chaîne en ligne, son logo de 48 × 48.
            const chaine = chaines
                .locator('[data-test-id^="search-phone-channel-"]')
                .first();
            await expect(chaine).toContainText('Atlas Docs');
            const logo = await boite(
                chaine.locator('.search-phone-channel__logo')
            );
            expect(Math.round(logo.width)).toBe(48);
            expect(Math.round(logo.height)).toBe(48);

            // La gouttière de 16 px : le titre d'un groupe et sa 1re affiche.
            const titre = await boite(films.locator('h2').first());
            expect(Math.round(titre.x)).toBe(16);
            const carte = await boite(
                films.locator('app-content-card').first()
            );
            expect(Math.round(carte.x)).toBe(16);

            await sansDebordement(page, TELEPHONE.width);
        });

        // « tu tapes « intersteler », « star warz » ou « oppenhaimer », et le
        // bon film sort, sous « Rien d'exact, peut-être : » ».
        await test.step('un titre mal tapé : « Rien d’exact, peut-être : », puis le film', async () => {
            await page.goto(`${portail}/search?q=orbit%20of%20atlaz`);
            const phrase = page.getByTestId('search-near');
            const film = page
                .locator('app-search-results .results-grid app-content-card')
                .first();
            const image = (ecran: 'telephone' | 'pc') =>
                page.screenshot({
                    path: test
                        .info()
                        .outputPath(`recherche-faute-${ecran}.png`),
                });
            await expect(phrase).toHaveText('Rien d’exact, peut-être :', {
                timeout: 30_000,
            });
            await expect(film).toContainText('Orbit of Atlas');
            const [p, f] = [await boite(phrase), await boite(film)];
            expect([Math.round(p.x), Math.round(f.x)]).toEqual([16, 16]);
            expect(p.y + p.height).toBeLessThan(f.y);
            await sansDebordement(page, TELEPHONE.width);
            await image('telephone');

            await page.setViewportSize({ width: 1280, height: 900 });
            await expect(
                page.getByTestId('search-phone-group-movie')
            ).toHaveCount(0);
            await expect(film).toContainText('Orbit of Atlas');
            const [pc, affiche] = [await boite(phrase), await boite(film)];
            expect(Math.round(pc.x)).toBe(Math.round(affiche.x));
            expect(pc.y + pc.height).toBeLessThan(affiche.y);
            await image('pc');
            await page.setViewportSize(TELEPHONE);
        });

        await test.step('rien trouvé : le rond de 72 px', async () => {
            await page.goto(`${portail}/search?q=zzqxwv`);
            const rond = page
                .locator(
                    '.results-container app-empty-state .empty-icon-container'
                )
                .first();
            await expect(rond).toBeVisible({ timeout: 30_000 });
            // Sa taille par son CSS : la page peut le redessiner pendant la mesure (une boîte lue alors
            // manquait, 1 passage sur 2) ; toHaveCSS relit jusqu'à la bonne taille.
            await expect(rond).toHaveCSS('width', '72px');
            await expect(rond).toHaveCSS('height', '72px');
            await sansDebordement(page, TELEPHONE.width);

            // 4.47 : l'app du téléphone relit ses listes seule, elle peut donc le
            // prévenir ; un navigateur, non.
            await expect(page.getByTestId('search-wait')).toHaveCount(0);
            await page.addInitScript(() => {
                Object.assign(window, {
                    AuroraPhone: { tell: () => undefined },
                });
            });
            await page.reload();
            await expect(rond).toBeVisible({ timeout: 30_000 });
            const prevenir = page.getByTestId('search-wait-ask');
            await expect(prevenir).toHaveText(/Me prévenir quand il arrive/);
            await sansDebordement(page, TELEPHONE.width);
            await pictureForCase(page, 'tel-recherche-prevenir');
            await prevenir.tap();
            await expect(page.getByTestId('search-wait-waiting')).toContainText(
                'zzqxwv'
            );
        });
    });
});
