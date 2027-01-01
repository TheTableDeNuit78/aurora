import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { PHONE_BACKUP, servePhoneFirebase } from './phone-firebase.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Une section des Réglages au téléphone tenu debout, comme sa maquette
 * (`notes/maquettes-appareils/maquettes/reglages.html:114-177` ;
 * 3R-TEL-REGLAGES-F5 ; Hugo, 7 déc. 2026 à 19:53, #2170 : « fait les autres
 * ecrans de telephone » ; 21:10, #2184 : « termine aussi toute la maquette du
 * téléphone ») : sa tête (le carré de son icône, son nom en 18 px, ce qui a
 * changé), sa ligne, puis ses groupes au petit titre gris et leurs réglages en
 * lignes d'une boîte — la phrase à gauche, l'interrupteur (46 × 28) ou la
 * valeur et son chevron à droite ; ni « Réglages », ni champ, ni pastilles (la
 * barre dit « ‹ », qui ramène au sommaire). Le PC ne change pas.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COFFRE = 'faux-coffre';
/** Sa sauvegarde Firebase, dernière lecture comprise (`phone-firebase.service.ts`). */
const SAUVEGARDE = 'aurora:phone-firebase';
/** Ses catégories cachées, gardées dans l'app (`xtream-phone-categories.ts`). */
const CATEGORIES = 'xtream-phone-categories';
/** Ses gestes qui attendent de partir vers sa sauvegarde (`phone-gestures.ts`). */
const GESTES = 'aurora:phone-firebase-gestures';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };
/** Ce que l'app répond à « askApp » (AppPage.java). */
const APP = {
    ...{ version: 'Aurora 1.0 (12)', openedAt: 1798570000000 },
    ...{ memory: 150_000_000, diagnostics: 'WebView : 143' },
    ...{ appBytes: 42_000_000, dataBytes: 80_000_000, imageBytes: 20_000_000 },
    ...{ wifiBytes: 3_000_000_000, wifiHiddenBytes: 12_000_000 },
    ...{ mobileBytes: 240_000_000, mobileHiddenBytes: 3_000_000 },
    ...{ smallWindow: true, otherPlayer: true, wifiOnly: true },
    ...{ webDebug: false, player: '', players: [] },
};
const GRANDE_IMAGE = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#2b3a5c"/></svg>`;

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

/** L'image d'une case, l'écran posé : ses fondus finis, ses images arrivées. */
async function image(page: Page, nom: string): Promise<void> {
    if (!process.env['CAPTURE_DIR']) return;
    await page.waitForFunction(
        () => {
            const bouge = document
                .getAnimations()
                .some(
                    (a) =>
                        a.playState === 'running' &&
                        Number.isFinite(
                            Number(a.effect?.getComputedTiming().endTime)
                        )
                );
            const manque = Array.from(document.images).some((i) => {
                const { top, bottom, width } = i.getBoundingClientRect();
                const vue = width > 0 && bottom > 0 && top < innerHeight;
                return vue && !i.complete;
            });
            return !bouge && !manque;
        },
        undefined,
        { timeout: 15_000 }
    );
    await pictureForCase(page, nom);
}

/**
 * Un faux TMDB pour les titres des cartes (4.32) : chaque film cherché avec
 * la clé de la sauvegarde y est, seul de son titre, sous « VF … ». Sa fiche a
 * une grande image, comme chez le vrai : sans elle, la vitrine de Films passe
 * au film suivant, et cherche ainsi les cent derniers ajouts, un à un.
 */
async function servirTitres(page: Page) {
    const tmdb = { cherches: new Set<string>(), derniere: 0, coupe: false };
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: GRANDE_IMAGE })
    );
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (tmdb.coupe) return route.abort();
        tmdb.derniere = Date.now();
        const id = Number(/\/movie\/(\d+)$/.exec(pathname)?.[1]);
        if (id) {
            const cherche = [...tmdb.cherches][id - 9000];
            return route.fulfill({
                json: {
                    id,
                    title: `VF ${cherche}`,
                    original_title: cherche,
                    backdrop_path: '/grande.jpg',
                },
            });
        }
        const titre = searchParams.get('query');
        const connu =
            titre !== null &&
            pathname.endsWith('/search/movie') &&
            searchParams.get('api_key') === PHONE_BACKUP.tmdbKey;
        if (!connu) return route.fulfill({ json: { results: [] } });
        tmdb.cherches.add(titre);
        const film = {
            id: 9000 + [...tmdb.cherches].indexOf(titre),
            title: `VF ${titre}`,
            original_title: titre,
            poster_path: null,
        };
        return route.fulfill({ json: { results: [film] } });
    });
    return tmdb;
}

/**
 * Un faux PC relié (le modèle de server-settings.e2e.ts:120-156) : il se
 * nomme, puis répond aux demandes faites avec le bon code.
 */
const PC = 'http://127.0.0.1:49990';
const CODE = 'synthetic-setup-token';
async function fauxPc(page: Page): Promise<void> {
    await page.route(`${PC}/api/v1/**`, async (route) => {
        const demande = route.request();
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers':
                'Authorization, X-IPTVnator-Instance-Id',
        };
        if (demande.method() === 'OPTIONS') {
            await route.fulfill({ status: 204, headers });
        } else if (demande.url().endsWith('/instance')) {
            await route.fulfill({
                json: {
                    service: 'iptvnator',
                    apiVersion: 1,
                    storage: 'server',
                    instanceId: 'pc-du-salon',
                    auth: 'token',
                    capabilities: ['sources-v1'],
                },
                headers,
            });
        } else {
            const bonCode =
                demande.headers()['authorization'] === `Bearer ${CODE}`;
            await route.fulfill({
                status: bonCode ? 200 : 401,
                json: { entries: [] },
                headers: { ...headers, ETag: '"relie"' },
            });
        }
    });
}

async function preparer(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await importFini(page);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.goto('/workspace/settings/overview');
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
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

test.describe('au téléphone tenu debout', () => {
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('@telephone une section des Réglages : sa tête, ses groupes, ses lignes (reglages.html)', async ({
        page,
    }) => {
        // Le sommaire puis quatre sections, chacune chargée.
        test.setTimeout(90_000);
        // Treize titres masqués, le dernier au nom très long : il est en tête.
        await page.evaluate(() =>
            localStorage.setItem(
                'aurora-hidden-titles',
                JSON.stringify([
                    ...Array.from({ length: 12 }, (_, n) => ({
                        type: n % 2 ? 'series' : 'vod',
                        name: `Un titre masqué, le numéro ${n + 1}`,
                    })),
                    {
                        type: 'vod',
                        name: 'Le Seigneur des anneaux : la Communauté de l’anneau, version longue',
                    },
                ])
            )
        );
        await preparer(page);
        // Le champ du sommaire attend qu'on le touche : pas de clavier ouvert
        // à l'arrivée (le PC, lui, y met le curseur).
        await expect(page.getByTestId('settings-page-search')).toBeVisible();
        await expect(
            page.getByTestId('settings-page-search')
        ).not.toBeFocused();
        await page.getByTestId('settings-section-general').tap();
        await expect(page).toHaveURL(/\/workspace\/settings\/general$/);

        // La tête : le carré de 36 px, le nom en 18 px gras, sans
        // « Réglages », ni champ, ni pastilles.
        const tete = page.getByTestId('settings-phone-head');
        await expect(tete).toBeVisible();
        const titre = page.getByTestId('settings-page-header');
        await expect(titre).toHaveText('Général');
        expect(await style(titre, 'font-size')).toBe('18px');
        expect(await style(titre, 'font-weight')).toBe('700');
        const icone = await boite(tete.locator('.settings-phone-head__icon'));
        expect(Math.round(icone.width)).toBe(36);
        expect(Math.round(icone.height)).toBe(36);
        expect(icone.x).toBe(16);
        await expect(page.locator('.settings-pills')).toHaveCount(0);
        await expect(page.getByTestId('settings-page-search')).toHaveCount(0);
        await expect(page.getByTestId('settings-open-overview')).toHaveCount(0);

        // Sa ligne, 8 px sous la tête, en 13 px.
        const sous = page.getByTestId('settings-phone-head-sub');
        await expect(sous).toHaveText(
            'Langue, démarrage et préférences des chaînes.'
        );
        expect(await style(sous, 'font-size')).toBe('13px');
        const t = await boite(tete);
        expect(Math.round((await boite(sous)).y - (t.y + t.height))).toBe(8);

        // Un groupe : son titre en 14 px, puis une boîte de lignes.
        const groupe = page
            .locator('.settings-section__header h3')
            .filter({ hasText: 'Langue' })
            .first();
        expect(await style(groupe, 'font-size')).toBe('14px');
        expect(await style(groupe, 'font-weight')).toBe('650');

        // La langue : une ligne de 54 px au moins dans une boîte bordée de la
        // largeur de la page (rayon 22), sa phrase à gauche, sa valeur et son
        // chevron à droite, sans cadre.
        const ligne = page.locator('.setting-item[data-setting-id="language"]');
        const carte = page.locator('.settings-card').filter({ has: ligne });
        const c = await boite(carte);
        expect(c.x).toBe(16);
        expect(Math.round(c.width)).toBe(TELEPHONE.width - 32);
        expect(await style(carte, 'border-top-left-radius')).toBe('22px');
        const l = await boite(ligne);
        expect(l.height).toBeGreaterThanOrEqual(54);
        expect(l.x).toBe(17);
        const nom = await boite(ligne.locator('.setting-item__meta h4'));
        expect(Math.round(nom.x - l.x)).toBe(14);
        const valeur = ligne.locator('.mat-mdc-select-value');
        await expect(valeur).toHaveText('Français');
        const v = await boite(ligne.locator('.mat-mdc-select-trigger'));
        expect(Math.round(l.x + l.width - (v.x + v.width))).toBeLessThanOrEqual(
            15
        );
        // À hauteur de son titre ; sa phrase dessous, de toute la largeur.
        expect(
            Math.abs(v.y + v.height / 2 - (nom.y + nom.height / 2))
        ).toBeLessThanOrEqual(1.5);
        const phrase = await boite(ligne.locator('.setting-item__meta p'));
        expect(phrase.y).toBeGreaterThanOrEqual(nom.y + nom.height - 1);
        expect(Math.round(phrase.width)).toBe(Math.round(l.width) - 28);
        await expect(ligne.locator('.mdc-notched-outline')).toBeHidden();

        // Toucher la ligne, même sur sa phrase, ouvre le choix : le doigt
        // tombe sur la zone du choix, qui couvre la ligne.
        const surLaPhrase = await boite(ligne.locator('.setting-item__meta p'));
        await page.touchscreen.tap(
            surLaPhrase.x + 20,
            surLaPhrase.y + surLaPhrase.height / 2
        );
        await expect(page.getByRole('listbox')).toBeVisible();
        await page.keyboard.press('Escape');

        // Les mots du doigt, pas ceux de la souris
        // (3R-TEL-REGLAGES-MOTS-SOURIS-F1).
        await expect(
            page.locator('[data-setting-id="hidden-titles"] p').first()
        ).toHaveText(/^\s*Garde le doigt appuyé sur une affiche/);

        // « Titres masqués » (4.56) : la boîte coupe ce qui dépasse, donc
        // chaque ligne, son nom et son bouton y sont en entier ; un nom long
        // passe à la ligne (la taille du bouton : aurora-telephone-doigt).
        const masques = page
            .getByTestId('hidden-titles-setting')
            .locator('.settings-card');
        const lignes = masques.getByTestId('hidden-title-row');
        await expect(lignes).toHaveCount(12);
        await lignes
            .nth(4)
            .evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await image(page, 'titres-masques-telephone');
        await expect
            .poll(
                () =>
                    masques.evaluate((carte) => {
                        const bord = carte.getBoundingClientRect().right;
                        return [
                            ...carte.querySelectorAll(
                                '[data-test-id="hidden-title-row"], [data-test-id="hidden-title-row"] > *'
                            ),
                        ]
                            .filter(
                                (e) =>
                                    e.getBoundingClientRect().right > bord ||
                                    e.scrollWidth > e.clientWidth
                            )
                            .map((e) => e.textContent?.trim());
                    }),
                'coupés par la boîte, ou finis par « … »'
            )
            .toEqual([]);
        await lignes.first().getByTestId('hidden-title-show').tap();
        await expect(masques.getByTestId('hidden-titles-count')).toHaveText(
            '12 titre(s) masqué(s)'
        );
        await expect(lignes.first()).toContainText('le numéro 12');

        // Lecture : un interrupteur de 46 × 28, à droite de sa ligne.
        await page.goto('/workspace/settings/playback');
        const interrupteur = page
            .locator('.setting-item__toggle .mdc-switch__track')
            .first();
        const i = await boite(interrupteur);
        expect(Math.round(i.width)).toBe(46);
        expect(Math.round(i.height)).toBe(28);
        // L'idée 16 : le lecteur du téléphone n'a pas de bouton du son, seul
        // le recul y amène des sous-titres.
        await page
            .locator('[data-setting-id="show-captions"]')
            .evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('reglages-lecture-telephone.png'),
        });
        await expect(
            page.locator('[data-setting-id^="subtitles-"]')
        ).toHaveCount(1);

        // 4.54 : à côté de l'image, un téléphone n'a jamais la place des
        // épisodes « À suivre »…
        const aSuivre = page.locator('[data-setting-id="player-up-next-card"]');
        await aSuivre.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await image(page, 'tel-reglages-lecture-suivre');
        await expect(aSuivre).toBeVisible();
        await expect
            .soft(page.locator('[data-setting-id="player-up-next-rail"]'))
            .toHaveCount(0);
        // … ni de programme sous elle : sa vue n'y change rien.
        await page.goto('/workspace/settings/epg');
        await expect(
            page.locator('[data-setting-id="epg-offset"]')
        ).toBeVisible();
        await image(page, 'tel-reglages-guide');
        await expect(
            page.locator('[data-setting-id="epg-view-mode"]')
        ).toHaveCount(0);

        // Apparence : la taille des jaquettes en valeur et chevron, ses
        // quatre crans cachés ; la ligne ouvre le choix.
        await page.goto('/workspace/settings/appearance');
        const taille = page.locator(
            '.setting-item[data-setting-id="cover-size"]'
        );
        await expect(taille.locator('.cover-size-slider')).toHaveCount(0);
        await expect(taille.locator('.mat-mdc-select-value')).toHaveText(
            'Moyenne'
        );
        const titreTaille = await boite(
            taille.locator('.setting-item__meta h3')
        );
        await page.touchscreen.tap(
            titreTaille.x + 20,
            titreTaille.y + titreTaille.height / 2
        );
        await page.getByTestId('cover-size-large').tap();
        await expect(taille.locator('.mat-mdc-select-value')).toHaveText(
            'Grande'
        );
        // Sans stylet, les titres restent toujours sous les affiches : pas
        // d'interrupteur qui ne change rien, ni dans la ligne sous la tête.
        await expect(
            page.locator('[data-setting-id="cover-titles"]')
        ).toHaveCount(0);
        await expect(sous).toHaveText('Taille des affiches.');

        // Métadonnées : le pays de classification, un choix comme les
        // autres (ni cadre, ni étiquette dans le champ).
        await page.goto('/workspace/settings/tmdb');
        const pays = page.locator(
            '.setting-item[data-setting-id="age-rating-country"]'
        );
        await expect(pays.locator('.mat-mdc-select-value')).toBeVisible();
        await expect(pays.locator('.mdc-notched-outline')).toBeHidden();
        await expect(pays.locator('.mat-mdc-floating-label')).toBeHidden();
        // Sa boîte, sans titre de groupe, 16 px sous celle du cache.
        const cache = await boite(
            page
                .locator('.settings-card')
                .filter({ has: page.locator('[data-setting-id="tmdb-cache"]') })
        );
        const boitePays = await boite(
            page.locator('.settings-card').filter({ has: pays })
        );
        expect(Math.round(boitePays.y - (cache.y + cache.height))).toBe(16);

        // Rien ne déborde.
        expect(
            await page.evaluate(
                () => document.scrollingElement?.scrollWidth ?? 0
            )
        ).toBeLessThanOrEqual(TELEPHONE.width);
    });

    test('@telephone relié : « Ton PC », son état et son adresse, puis « Chercher un autre PC » et « Oublier ce PC » (reglages.html:165-177)', async ({
        page,
    }) => {
        // Se relier, oublier, puis ouvrir l'app : trois redémarrages.
        test.setTimeout(120_000);
        await fauxPc(page);
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        await page.goto('/workspace/settings/server');
        const adresse = page.getByTestId('source-server-url');
        await expect(adresse).toBeVisible({ timeout: 20_000 });
        const pc = page.getByTestId('server-phone');
        await expect(pc).toHaveCount(0);

        // Se relier : l'app se recharge, reliée.
        await adresse.fill(PC);
        await page.getByTestId('source-server-token').fill(CODE);
        await page.getByTestId('source-server-connect').tap();
        await expect(pc).toBeVisible({ timeout: 30_000 });

        // « Ton PC » en petit titre gris, puis une boîte de la largeur de la
        // page (rayon 22), sa 1re ligne : le point vert, « Relié à ton PC »,
        // l'adresse et l'heure de la dernière synchro.
        const titre = pc.locator('.server-phone__title');
        await expect(titre).toHaveText('Ton PC');
        expect(await style(titre, 'font-size')).toBe('14px');
        expect(await style(titre, 'font-weight')).toBe('650');
        const carte = pc.locator('.server-phone__box');
        const c = await boite(carte);
        expect(c.x).toBe(16);
        expect(Math.round(c.width)).toBe(TELEPHONE.width - 32);
        expect(await style(carte, 'border-top-left-radius')).toBe('22px');
        const etat = page.getByTestId('source-server-state');
        await expect(etat).toHaveText('Relié à ton PC');
        expect(await style(etat, 'font-size')).toBe('15px');
        expect(await style(etat, 'font-weight')).toBe('600');
        // Tel qu'il s'affiche (les blancs du gabarit fondus).
        await expect
            .poll(() => page.getByTestId('server-phone-host').innerText())
            .toMatch(/^127\.0\.0\.1 · à jour à \d{2}:\d{2}$/);
        const point = page.getByTestId('server-phone-dot');
        const p = await boite(point);
        expect([Math.round(p.width), Math.round(p.height)]).toEqual([10, 10]);
        const vert = await point.evaluate((e) => {
            const t = document.createElement('span');
            t.style.background = 'var(--app-success-color)';
            e.parentElement?.append(t);
            const couleur = getComputedStyle(t).backgroundColor;
            t.remove();
            return couleur;
        });
        expect(vert).not.toBe('rgba(0, 0, 0, 0)');
        expect(await style(point, 'background-color')).toBe(vert);
        for (const ligne of await carte.locator('.server-phone__line').all()) {
            expect((await boite(ligne)).height).toBeGreaterThanOrEqual(54);
        }
        // « Ton PC » en haut de la section : rien au-dessus (l'en-tête n'y
        // gardait que l'« À propos » d'IPTVnator, parti : C531 A) ; sous ses
        // boutons, l'écart de la section (28 px) : la section du formulaire,
        // vide, ne laisse pas de trou dans la colonne.
        const section = await boite(
            page.locator('app-settings-server-section')
        );
        await expect(page.locator('.server-page-header')).toHaveCount(0);
        const t = await boite(titre);
        expect(Math.round(t.y - section.y)).toBe(0);
        const boutons = await boite(pc.locator('.server-phone__buttons'));
        const suite = await boite(
            page.locator('app-settings-activity-section')
        );
        expect(Math.round(suite.y - (boutons.y + boutons.height))).toBe(28);

        // Le formulaire plié : une seule « Vérifier la connexion ».
        await expect(adresse).toHaveCount(0);
        await expect(page.getByTestId('source-server-refresh')).toHaveCount(1);
        await expect(page.getByTestId('source-server-refresh')).toHaveText(
            'Vérifier la connexion'
        );

        // « Chercher un autre PC » : le formulaire revient, la boîte part.
        await page.getByTestId('server-phone-search').tap();
        await expect(adresse).toBeVisible();
        await expect(pc).toHaveCount(0);

        // « Oublier ce PC » : d'abord la question, puis tout part d'un coup.
        await page.reload();
        await expect(pc).toBeVisible({ timeout: 30_000 });
        await page.getByTestId('server-phone-forget').tap();
        const question = page.getByRole('dialog');
        await expect(question).toContainText('Oublier ce PC ?');
        await question
            .getByRole('button', { name: 'Oublier ce PC', exact: true })
            .tap();
        await expect(adresse).toBeVisible({ timeout: 30_000 });
        await expect(adresse).toHaveValue('');
        await expect(pc).toHaveCount(0);
        await expect(
            page.getByRole('button', { name: 'Se reconnecter' })
        ).toHaveCount(0);
        await expect(
            page.getByRole('button', { name: 'Oublier le serveur' })
        ).toHaveCount(0);

        // Rien ne déborde.
        expect(
            await page.evaluate(
                () => document.scrollingElement?.scrollWidth ?? 0
            )
        ).toBeLessThanOrEqual(TELEPHONE.width);

        // Relié de nouveau, puis ouvert dans l'app (l'app mobile, 4.51 et
        // 4.52) : ses Réglages ne proposent plus le PC, elle arrête ce
        // qu'elle partageait avec lui, et ne lui demande plus rien.
        const partage = 'iptvnator-server:pc-du-salon:history-consent-v1';
        await page.evaluate(
            ({ pc, cle, code }) => {
                const relie = {
                    apiUrl: `${pc}/api`,
                    instanceId: 'pc-du-salon',
                };
                localStorage.setItem(
                    'iptvnator:source-server',
                    JSON.stringify(relie)
                );
                // Son code aussi (tokenKey, source-connection.ts) : sans lui,
                // une app encore reliée n'ouvrirait que le champ du code.
                const cles = JSON.stringify([relie.apiUrl, relie.instanceId]);
                localStorage.setItem(`iptvnator:server-token:${cles}`, code);
                localStorage.setItem(
                    cle,
                    JSON.stringify({
                        enabled: true,
                        generation: 'avant',
                        deviceId: 'telephone',
                    })
                );
            },
            { pc: PC, cle: partage, code: CODE }
        );
        await page.addInitScript((app) => {
            const tell = (order: string) => {
                if (order !== 'askApp') return;
                const detail = { order: 'appState', args: [app] };
                setTimeout(() =>
                    window.dispatchEvent(
                        new CustomEvent('aurora:app', { detail })
                    )
                );
            };
            Object.assign(window, { AuroraPhone: { tell } });
        }, APP);
        const demandes: string[] = [];
        page.on('request', (r) => {
            if (r.url().startsWith(PC)) demandes.push(r.url());
        });
        await page.goto('/workspace/settings/overview');
        await expect(
            page.getByTestId('settings-section-phone-app')
        ).toBeVisible({ timeout: 30_000 });
        await image(page, 'tel-reglages-app-sans-pc');
        await expect(page.getByTestId('settings-section-server')).toHaveCount(
            0
        );
        await expect
            .poll(() =>
                page.evaluate((cle) => localStorage.getItem(cle), partage)
            )
            .toContain('"enabled":false');
        expect(demandes).toEqual([]);

        // « L'app » : ce qu'elle a pris sans qu'on la voie, à part (3.60).
        await page.getByTestId('settings-section-phone-app').tap();
        const carnet = page.getByTestId('phone-log');
        await expect(carnet).toBeVisible();
        await carnet.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await image(page, 'tel-app-carnet');
        await expect(carnet.locator('.sync-block__line')).toContainText([
            ...['Numéro de version', 'Dernière ouverture', 'Mémoire'],
            ...['Wi-Fi, ce mois-ci', 'Wi-Fi, app cachée et sans lecture'],
            ...['4G et 5G, ce mois-ci', '4G et 5G, app cachée et sans lecture'],
        ]);
        for (const ligne of await carnet.locator('.sync-block__line').all()) {
            const { x, width } = await boite(ligne);
            expect(x + width).toBeLessThanOrEqual(TELEPHONE.width);
        }
    });

    test("@telephone dans l'app : connecté à sa sauvegarde Firebase depuis la Bienvenue, ses comptes et sa clé TMDB arrivent, sans le PC (l'app mobile, 4.2)", async ({
        page,
    }) => {
        // La Bienvenue, la lecture, dix écrans rechargés, puis l'envoi de ses
        // gestes, un toutes les 30 s au plus.
        test.setTimeout(300_000);
        // Le film en favori : mis sur le PC plus tard (4.65, plus bas).
        const firebase = await servePhoneFirebase(page, 'favorites');
        const tmdb = await servirTitres(page);
        await page.addInitScript((tiroir) => {
            // L'app et son coffre (Vault.java) : ici, un tiroir de la page.
            const tell = (order: string, secret?: string | null) => {
                if (order !== 'keepVault' && order !== 'askVault') return;
                if (order === 'keepVault' && secret)
                    localStorage.setItem(tiroir, secret);
                else if (order === 'keepVault') localStorage.removeItem(tiroir);
                const detail =
                    order === 'keepVault'
                        ? { order: 'vaultKept', args: [!!secret] }
                        : {
                              order: 'vault',
                              args: [localStorage.getItem(tiroir)],
                          };
                setTimeout(() =>
                    window.dispatchEvent(
                        new CustomEvent('aurora:app', { detail })
                    )
                );
            };
            Object.assign(window, { AuroraPhone: { tell } });
        }, COFFRE);
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);

        // Un téléphone neuf : la Bienvenue mène à la sauvegarde.
        await page.goto('/workspace/dashboard');
        await expect(page.getByTestId('welcome-account')).toBeVisible({
            timeout: 30_000,
        });
        await page
            .locator('app-empty-state')
            .first()
            .evaluate((e) => {
                e.scrollTop = e.scrollHeight;
            });
        await image(page, 'tel-firebase-bienvenue');
        const lien = page.getByTestId('welcome-restore-backup');
        await expect(lien).toBeInViewport();
        expect((await boite(lien)).height).toBeGreaterThanOrEqual(48);
        await lien.tap();
        await expect(page).toHaveURL(/\/workspace\/settings\/backup$/);

        const carte = page.locator('app-settings-firebase-phone');
        const champ = (nom: string) => carte.locator(`[data-test="${nom}"]`);
        await expect(champ('state')).toHaveText('Pas connecté');
        // Un fichier s'importe et s'exporte aussi (4.36) ; rien n'y supprime tout.
        const fichier = page.locator('[data-setting-id="import-export-data"]');
        await expect(fichier).toBeVisible();
        await fichier.scrollIntoViewIfNeeded();
        await pictureForCase(page, 'tel-sauvegarde-exporter');
        for (const name of ['Importer', 'Exporter']) {
            await expect(
                fichier.getByRole('button', { name, exact: true })
            ).toBeInViewport({ ratio: 1 });
        }
        await expect(
            page.locator('[data-setting-id="remove-all-playlists"]')
        ).toHaveCount(0);

        // Le bloc de la console Firebase, collé tel quel : la clé et
        // l'adresse se remplissent, rien de long à taper au doigt.
        await champ('api-key').fill(`const firebaseConfig = {
  apiKey: "${PHONE_BACKUP.apiKey}",
  authDomain: "fake.firebaseapp.com",
  databaseURL: "${PHONE_BACKUP.databaseUrl}",
  projectId: "fake"
};`);
        await expect(champ('api-key')).toHaveValue(PHONE_BACKUP.apiKey);
        await expect(champ('database-url')).toHaveValue(
            PHONE_BACKUP.databaseUrl
        );
        await champ('email-field').fill(PHONE_BACKUP.email);

        // Un mot de passe faux : dit, et rien n'est entré dans l'app.
        await champ('password').fill('faux');
        await champ('sign-in').tap();
        await expect(champ('error')).toBeVisible();
        await champ('password').fill(PHONE_BACKUP.password);
        await image(page, 'tel-firebase-remplie');
        // Les champs sont une ligne de la boîte : la marge de la 1re.
        const marge = (await boite(champ('state'))).x;
        expect((await boite(champ('paste-help'))).x).toBe(marge);
        for (const c of await carte.locator('mat-form-field').all())
            expect((await boite(c)).x).toBe(marge);
        await champ('sign-in').tap();
        await expect(champ('done')).toContainText(
            "C'est fait : ta sauvegarde est dans l'app.",
            { timeout: 30_000 }
        );
        await expect(champ('email')).toHaveText(PHONE_BACKUP.email);
        await expect(champ('password')).toHaveCount(0);
        await image(page, 'tel-firebase-lue');
        await expect
            .poll(() =>
                page.evaluate(() => document.scrollingElement?.scrollWidth ?? 0)
            )
            .toBeLessThanOrEqual(TELEPHONE.width);

        // Relue aussitôt : l'app a déjà tout, rien ne se double.
        await champ('read-again').tap();
        await expect(champ('done')).toContainText('Rien de neuf');

        // Son compte et sa clé TMDB, gardés après un rechargement. Sa liste
        // M3U n'a pas d'écran au téléphone : perdue, elle serait relue, et
        // « Rien de neuf » ne se dirait plus, plus bas.
        await page.goto('/workspace/sources');
        await expect(page.getByText(PHONE_BACKUP.account).first()).toBeVisible({
            timeout: 20_000,
        });
        await page.goto('/workspace/settings/tmdb');
        await expect(page.getByTestId('tmdb-api-key')).toHaveValue(
            PHONE_BACKUP.tmdbKey
        );

        // La catégorie de films qu'il a cachée sur son PC (4.5) : ni pastille
        // ni titres ici, sans le PC ; « Gérer les catégories » la montre.
        const compte = await page.evaluate(
            (cle) => Object.keys(JSON.parse(localStorage.getItem(cle) ?? '{}')),
            CATEGORIES
        );
        expect(compte).toHaveLength(1);
        await page.goto(`/workspace/xtreams/${compte[0]}/vod`);
        const pastilles = () =>
            page.getByTestId('catalog-category-pill').evaluateAll((toutes) =>
                toutes
                    .map((p) => p.getAttribute('data-category-id') ?? '')
                    .filter((id) => id !== '')
                    .sort()
            );
        const titres = async () =>
            parseInt(
                await page.getByTestId('catalog-result-count').innerText(),
                10
            );
        const autres = ['201', '203', '204', '205', '206'];
        const cachee = PHONE_BACKUP.hiddenMovieCategory;
        const liste = page.getByTestId('catalog-category-pills-all-list');
        await expect(liste).toBeVisible({ timeout: 30_000 });
        await importFini(page);
        await expect(page.locator('lib-catalog-hero')).toBeVisible({
            timeout: 20_000,
        });
        await image(page, 'tel-categories-films');
        await expect.poll(pastilles, { timeout: 20_000 }).toEqual(autres);
        const sansElle = await titres();
        expect(sansElle).toBeGreaterThan(0);

        // Les cartes prennent leur titre français (4.32), par la clé de sa
        // sauvegarde ; TMDB n'est interrogé que pour celles de l'écran.
        const premiere = page
            .locator('app-grid-list .grid-list__grid > mat-card .title')
            .first();
        const francais = premiere.filter({ hasText: /^\s*VF / });
        await francais.waitFor({ timeout: 20_000 }).catch(() => undefined);
        // Sous la vitrine : sans défiler, l'image n'aurait aucune carte.
        await premiere.evaluate((titre) =>
            titre.scrollIntoView({ block: 'center' })
        );
        await image(page, 'tel-cartes-titres');
        await expect(francais).toBeVisible();
        expect(tmdb.cherches.size).toBeLessThan(sansElle / 2);

        await expect(liste).toBeEnabled({ timeout: 20_000 });
        await liste.tap();
        const dialogue = page.locator('app-category-management-dialog');
        const ligne = dialogue.locator(
            `.category-item[data-category-id="${cachee}"]`
        );
        await expect(dialogue.locator('.category-item')).toHaveCount(6, {
            timeout: 20_000,
        });
        await expect(
            dialogue.locator('.category-item input:checked')
        ).toHaveCount(5);
        await expect(ligne.locator('input')).not.toBeChecked();
        // Ses films ne sont pas chargés : aucun compte, jamais « (0) ».
        await expect(dialogue.locator('.item-count')).toHaveCount(5);
        await expect(ligne.locator('.item-count')).toHaveCount(0);
        await image(page, 'tel-categories-sans-pc');
        await ligne.tap();
        await expect(ligne.locator('input')).toBeChecked();
        await dialogue.locator('button[mat-flat-button]').tap();
        await expect(dialogue).toBeHidden();
        const toutes = [...autres, cachee].sort();
        await expect.poll(pastilles, { timeout: 20_000 }).toEqual(toutes);
        await expect.poll(titres).toBeGreaterThan(sansElle);
        // Gardés dans l'app : une page neuve la montre encore, et ses titres
        // français aussi, TMDB coupé (écrits 2 s après le dernier reçu).
        await expect(francais).toBeVisible({ timeout: 20_000 });
        await expect
            .poll(() => Date.now() - tmdb.derniere, { timeout: 40_000 })
            .toBeGreaterThan(3_000);
        tmdb.coupe = true;
        await page.reload();
        await expect.poll(pastilles, { timeout: 30_000 }).toEqual(toutes);
        await expect(premiere).toHaveText(/^\s*VF /, { timeout: 20_000 });

        // Les chaînes et les séries se choisissent pareil (Hugo, 23 déc. 2026
        // à 18:36 : « dans les chaînes, je ne peux pas choisir ce que je veux
        // afficher ou cacher pour les catégories. Pareil pour les films et les
        // séries. ») : cachée ici, gardée par une page neuve, puis remontrée.
        for (const { ecran, compteur, ouvrir } of [
            {
                ecran: 'live',
                compteur: page.getByTestId('live-result-count'),
                ouvrir: () => page.getByTestId('live-manage-categories').tap(),
            },
            {
                ecran: 'series',
                compteur: page.getByTestId('catalog-result-count'),
                ouvrir: () => liste.tap(),
            },
        ]) {
            const nombre = async () =>
                Number((await compteur.innerText()).replace(/\D/g, ''));
            const une = dialogue.locator('.category-item').first();
            const enregistrer = async () => {
                await dialogue.locator('button[mat-flat-button]').tap();
                await expect(dialogue).toBeHidden();
            };
            await page.goto(`/workspace/xtreams/${compte[0]}/${ecran}`);
            await expect(compteur).toBeVisible({ timeout: 30_000 });
            await importFini(page);
            await expect.poll(nombre, { timeout: 20_000 }).toBeGreaterThan(0);
            const entier = await nombre();

            await ouvrir();
            await expect(une.locator('input')).toBeChecked({ timeout: 20_000 });
            await une.tap();
            await expect(une.locator('input')).not.toBeChecked();
            await image(page, `tel-categories-${ecran}`);
            await enregistrer();
            await expect.poll(nombre, { timeout: 20_000 }).toBeLessThan(entier);
            const sans = await nombre();
            expect(sans).toBeGreaterThan(0);

            await page.reload();
            await expect.poll(nombre, { timeout: 30_000 }).toBe(sans);
            await ouvrir();
            await expect(dialogue.locator('input:checked').first()).toBeVisible(
                { timeout: 20_000 }
            );
            await expect(une.locator('input')).not.toBeChecked();
            await une.tap();
            await enregistrer();
            await expect.poll(nombre, { timeout: 20_000 }).toBe(entier);
        }

        await test.step('ses catégories changées ici partent aussi vers ses PC (5.1)', async () => {
            await expect
                .poll(
                    () =>
                        page.evaluate((cle) => {
                            const kept = localStorage.getItem(cle) ?? '{}';
                            const { marks } = JSON.parse(kept);
                            return Object.keys(marks ?? {}).length;
                        }, GESTES),
                    { timeout: 60_000 }
                )
                .toBe(0);
            const types = firebase.writes
                .filter((place) => place.startsWith('categories/'))
                .map((place) => place.split('/')[2]);
            expect([...new Set(types)].sort()).toEqual([
                'live',
                'movies',
                'series',
            ]);
        });

        await test.step('un film mis en favori sur le PC : l’app rouverte le prend toute seule, ses Favoris ouverts (4.65)', async () => {
            firebase.notYet.clear();
            firebase.reads.length = 0;
            // Sa dernière lecture, il y a deux minutes.
            await page.evaluate((cle) => {
                const lue = JSON.parse(localStorage.getItem(cle) ?? '{}');
                lue.readAt -= 120_000;
                localStorage.setItem(cle, JSON.stringify(lue));
            }, SAUVEGARDE);
            await page.goto('/workspace/global-favorites');
            await expect(
                page.locator('.fav-pills:visible, .fav-empty:visible').first()
            ).toBeVisible({ timeout: 30_000 });
            const films = page.locator('.fav-pills [data-pill="movie"]');
            const unSeul = films
                .locator('.fav-pill__count')
                .filter({ hasText: /^\s*1\s*$/ });
            await expect(unSeul).toHaveCount(0);
            await expect(unSeul).toHaveCount(1, { timeout: 40_000 });
            await films.tap();
            await expect(
                page.locator('app-unified-grid-tab app-content-card')
            ).toHaveCount(1);
            // Une ouverture : chaque branche une fois, et rien de lourd.
            const lues = firebase.reads.map(({ branch }) => branch);
            expect(lues).toContain('favorites');
            expect(new Set(lues).size).toBe(lues.length);
            const octets = firebase.reads.reduce(
                (n, { bytes }) => n + bytes,
                0
            );
            expect(octets).toBeLessThan(30_000);
        });

        // Hugo, 30 déc. 2026 à 15:34 : « faudrait l’avoir instant comme entre
        // 2 pc ».
        await test.step('un film avancé sur son PC : sa place est là aussitôt, le doigt sur la page (DEFAUT-TELEPHONE-REPRENDRE-A-ZERO-F1)', async () => {
            const places = () =>
                page.evaluate((id) => {
                    const cle = 'xtream-playback-positions';
                    const kept = localStorage.getItem(cle) ?? '{}';
                    const siennes: { positionSeconds: number }[] =
                        JSON.parse(kept)[id] ?? [];
                    return siennes.map((une) => une.positionSeconds);
                }, compte[0]);
            // L'instant calme qu'attend une lecture entière ne vient jamais.
            await page.evaluate(() => {
                setInterval(
                    () => document.dispatchEvent(new Event('touchmove')),
                    500
                );
            });
            // read once: rien n'est gardé ici tant que son PC n'a rien dit.
            expect(await places()).toEqual([]);
            await firebase.says('positions', 'vod/%3101', {
                v: {
                    content_type: 'vod',
                    content_xtream_id: 101,
                    position_seconds: 641,
                    duration_seconds: 5_400,
                    updated_at: '2026-12-20 10:30:00',
                },
                at: Date.parse('2026-12-20T10:30:00Z'),
                by: 'pc-1',
            });
            await expect.poll(places, { timeout: 4_000 }).toEqual([641]);
        });

        // L'app rouverte, par le sommaire : toujours connectée (4.3), rien à
        // retaper pour relire ; relue, la catégorie montrée ici le reste.
        await page.goto('/workspace/settings/overview');
        await page.getByTestId('settings-section-backup').tap();
        await expect(champ('state')).toHaveText('Connecté à ta sauvegarde');
        await expect(champ('password')).toHaveCount(0);
        await champ('read-again').tap();
        await expect(champ('done')).toContainText('Rien de neuf');
        const choix = await page.evaluate(
            (cle) => JSON.parse(localStorage.getItem(cle) ?? '{}'),
            CATEGORIES
        );
        for (const type of ['live', 'movies', 'series'])
            expect(choix[compte[0]][type].hidden).toEqual([]);

        // Le téléphone a perdu la clé de son coffre : dit, et seul le mot de
        // passe est à retaper.
        await page.evaluate(
            (tiroir) => localStorage.removeItem(tiroir),
            COFFRE
        );
        await page.reload();
        await expect(champ('error')).toContainText('Reconnecte ta sauvegarde');
        await expect(champ('api-key')).toHaveValue(PHONE_BACKUP.apiKey);
        await expect(champ('email-field')).toHaveValue(PHONE_BACKUP.email);
        await expect(champ('password')).toHaveValue('');
        await image(page, 'tel-firebase-coffre-perdu');

        // 4.61 (Hugo, 23 déc. 2026, #2704 : « faudrait adapter le pc aux
        // mobiles ») : le PC pose sa question avant de fermer, Android ferme
        // l'app sans rien demander.
        await test.step('l’app rouverte par Android : le réglage changé, pas enregistré, est encore là', async () => {
            await page.goto('/workspace/settings/playback');
            const reglage = page.locator('[data-setting-id="show-captions"]');
            const bouton = reglage.getByRole('switch');
            const barre = page.getByTestId('settings-unsaved-bar');
            await expect(bouton).toBeChecked({ checked: false });
            await bouton.tap();
            await expect(barre).toBeVisible();

            await page.reload();
            await expect(bouton).toBeVisible({ timeout: 30_000 });
            await expect.soft(bouton).toBeChecked();
            await reglage.evaluate((e) =>
                e.scrollIntoView({ block: 'center' })
            );
            await pictureForCase(page, 'tel-reglage-pas-enregistre');
            await expect(barre).toBeVisible();

            // « Annuler » : la page d'après ne le ramène pas.
            await page.getByTestId('discard-settings').tap();
            await expect(barre).toHaveCount(0);
            await page.reload();
            await expect(bouton).toBeVisible({ timeout: 30_000 });
            await expect(bouton).toBeChecked({ checked: false });
            await expect(barre).toHaveCount(0);
        });

        // 4.43 (Hugo, 23 déc. 2026 à 23:30 : « je valide tse 2 choix ») :
        // toutes les 24 h d'origine, chaque passage relit tout le catalogue.
        await test.step('« Recherche des nouveautés » : toutes les 24 h, et son choix gardé', async () => {
            await page.goto('/workspace/settings/general');
            const francais = page.locator(
                '[data-setting-id="show-french-content-only"]'
            );
            await expect(francais).toBeVisible({ timeout: 30_000 });
            // Photographiée depuis sa voisine : l'écran d'avant n'a pas la ligne.
            await francais.evaluate((e) =>
                e.scrollIntoView({ block: 'start' })
            );
            await pictureForCase(page, 'tel-recherche-nouveautes');
            const nouveautes = page.locator(
                '.setting-item[data-setting-id="xtream-update-period"]'
            );
            const choisi = nouveautes.locator('.mat-mdc-select-value');
            await expect(choisi).toHaveText('Toutes les 24 h');
            await expect(nouveautes.locator('p')).toContainText('forfait');

            await nouveautes.locator('.mat-mdc-select-trigger').tap();
            await page.getByTestId('xtream-update-period-6h').tap();
            await page.getByTestId('save-settings').tap();
            await expect(page.getByTestId('settings-unsaved-bar')).toHaveCount(
                0
            );
            await page.reload();
            await expect(choisi).toHaveText('Toutes les 6 h', {
                timeout: 30_000,
            });
        });

        // Rien d'autre n'y est écrit : ses gestes, et l'heure qui les date.
        const branches = firebase.writes.map((place) => place.split('/')[0]);
        expect([...new Set(branches)].sort()).toEqual(['categories', 'clock']);
    });
});
