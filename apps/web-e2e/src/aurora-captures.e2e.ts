import type { Page } from '@playwright/test';
import axe from 'axe-core';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import sharp from 'sharp';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Le garde-fou des captures d'Aurora (Hugo, 17 nov. 2026 à 03:51 : « Le garde-fou des captures, fais-le »).
 *
 * Chaque écran est pris en photo, en français, avec le faux serveur Xtream, puis comparé à sa photo de référence
 * (`aurora-captures.e2e.ts-snapshots/`). Un changement visible que personne n'a voulu fait échouer ce test ; un
 * changement voulu se valide en refaisant les références (`--update-snapshots`), écran par écran, après l'avoir
 * regardé. Les défauts d'accessibilité qu'axe trouve sur chaque écran sont gardés de même : un défaut de plus échoue.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @captures`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
/**
 * Le catalogue que le faux serveur garde pour les photos de version (`scenarios.ts`, « marketing ») : dates fixes,
 * affiches dessinées par le serveur lui-même. Le compte par défaut (`user1`) tire ses dates au hasard
 * (`vod.generator.ts:85`, `Math.random`) : son tri « Plus récents » changeait d'un tour à l'autre (17 nov. 2026 à 04:28,
 * 5 photos sur 19 différentes au second passage, jusqu'à 33 % des pixels).
 */
const COMPTE = { username: 'marketing', password: 'marketing' };
/** Une catégorie du panneau de gauche, comme la cherchent les tests d'IPTVnator (`xtream-collection-helpers.ts`). */
const CATEGORIE = 'app-workspace-context-panel .category-item:visible';

type Ecran = {
    nom: string;
    chemin: (base: string) => string;
    /** Ce qui doit être à l'écran avant la photo. */
    pret: string;
};

const ECRANS_DU_PORTAIL: Ecran[] = [
    { nom: 'films', chemin: (b) => `${b}/vod`, pret: CATEGORIE },
    { nom: 'series', chemin: (b) => `${b}/series`, pret: CATEGORIE },
    { nom: 'direct', chemin: (b) => `${b}/live`, pret: CATEGORIE },
    {
        nom: 'favoris-du-compte',
        chemin: (b) => `${b}/favorites`,
        pret: 'main, app-root',
    },
    {
        nom: 'historique-du-compte',
        chemin: (b) => `${b}/recent`,
        pret: 'main, app-root',
    },
    {
        nom: 'telechargements-du-compte',
        chemin: (b) => `${b}/downloads`,
        pret: 'main, app-root',
    },
];

const ECRANS_GENERAUX: Ecran[] = [
    {
        nom: 'accueil',
        chemin: () => '/workspace/dashboard',
        pret: 'main, app-root',
    },
    {
        nom: 'comptes',
        chemin: () => '/workspace/sources',
        pret: 'main, app-root',
    },
    {
        nom: 'favoris',
        chemin: () => '/workspace/global-favorites',
        pret: 'main, app-root',
    },
    {
        nom: 'historique',
        chemin: () => '/workspace/global-recent',
        pret: 'main, app-root',
    },
    // No « recherche » here: the global search page left the app (R3,
    // C215 a); /workspace/search is an old address only, led to the open
    // account's search (`apps/web/src/app/app.routes.ts`). The search screen
    // is taken on an account: `search-before-typing.e2e.ts` (Electron).
    {
        nom: 'telechargements',
        chemin: () => '/workspace/downloads',
        pret: 'main, app-root',
    },
    {
        nom: 'reglages',
        chemin: () => '/workspace/settings',
        pret: '.settings-overview__card',
    },
    // La page d'une section, ses pastilles en haut (maquette reglages.html, cadre 2).
    {
        nom: 'reglages-apparence',
        chemin: () => '/workspace/settings/appearance',
        pret: '.settings-pill.active',
    },
];

/**
 * Les défauts d'axe d'un écran : `resume`, une ligne chacun (règle, gravité, nombre d'éléments), triés — stable d'un
 * tour à l'autre, c'est lui qu'on compare ; `detail`, chaque élément en faute (son sélecteur, ce qu'axe en dit), écrit à
 * côté des résultats du test (`<écran>-axe-detail.txt`) : le résumé dit qu'un défaut est neuf, le détail dit lequel
 * (17 nov. 2026 à 13:42 : les 3 défauts de contraste de la nuit, sans savoir sur quels éléments).
 */
async function defautsAxe(
    page: Page
): Promise<{ resume: string; detail: string }> {
    await page.evaluate(axe.source);
    const violations = await page.evaluate(async () => {
        const moteur = (
            window as typeof window & { axe: typeof import('axe-core') }
        ).axe;
        const resultat = await moteur.run(document, {
            resultTypes: ['violations'],
        });
        return resultat.violations.map((v) => ({
            ligne: `${v.id} | ${v.impact ?? 'sans gravité'} | ${v.nodes.length}`,
            elements: v.nodes.map(
                (n) =>
                    `  ${n.target.join(' ')}\n    ${(n.failureSummary ?? '').replace(/\s+/g, ' ').trim()}`
            ),
        }));
    });
    const triees = [...violations].sort((a, b) =>
        a.ligne.localeCompare(b.ligne)
    );
    return {
        resume: `${triees.map((v) => v.ligne).join('\n')}\n`,
        detail: `${triees.map((v) => [v.ligne, ...v.elements].join('\n')).join('\n\n')}\n`,
    };
}

/**
 * THROWAWAY (window 4, 29 Dec 2026), never on master: every screen that is no
 * longer like its reference sends back what it changes in it, byte by byte, in
 * grey squares that a JPEG does not blur (window 8's coding, 25 Dec 2026), and
 * a summary says all the screens (DEFAUT-ESSAIS-INTERNET-PAS-COUPE-F3).
 */
type Compte = { seuil: number; points: number; boite: number[] };
type Ligne = {
    nom: string;
    etat: string;
    axe: string;
    comptes?: Compte[];
    octets?: number;
};
const BILAN: Ligne[] = [];
const PAR_IMAGE = 4656;
/** A sheet has a machine to itself: 6 pictures; the others share 5, beside the summary. */
let reste = 5;

async function enCarres(part: Buffer, vers: string): Promise<void> {
    const octets = Buffer.alloc((137 * 136) >> 2);
    octets.writeUInt16BE(part.length);
    part.copy(octets, 2);
    const points = Buffer.alloc(1096 * 1088);
    for (let i = 0; i < 137 * 136; i++) {
        const gris = ((octets[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 85;
        for (let y = 0; y < 8; y++) {
            const debut = (Math.floor(i / 137) * 8 + y) * 1096 + (i % 137) * 8;
            points.fill(gris, debut, debut + 8);
        }
    }
    await sharp(points, { raw: { width: 1096, height: 1088, channels: 1 } })
        .png()
        .toFile(vers);
}

async function envoyer(
    ligne: Ligne,
    reference: string,
    neuve: string
): Promise<void> {
    const lire = (f: string) =>
        sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const a = await lire(reference);
    const b = await lire(neuve);
    if (a.data.length !== b.data.length) {
        ligne.etat = 'two sizes';
        return;
    }
    const large = a.info.width;
    const fiche = ligne.nom.startsWith('fiche-');
    const comptes: Compte[] = [];
    ligne.comptes = comptes;
    ligne.etat = 'too much to send';
    for (const seuil of [0, 1, 2, 4, 8]) {
        const ecart = Buffer.alloc(a.data.length);
        const boite = [large, a.info.height, 0, 0];
        let points = 0;
        for (let i = 0; i < ecart.length; i += 3) {
            const plus = Math.max(
                Math.abs(a.data[i] - b.data[i]),
                Math.abs(a.data[i + 1] - b.data[i + 1]),
                Math.abs(a.data[i + 2] - b.data[i + 2])
            );
            if (plus <= seuil) continue;
            points++;
            const x = (i / 3) % large;
            const y = Math.floor(i / 3 / large);
            boite[0] = Math.min(boite[0], x);
            boite[1] = Math.min(boite[1], y);
            boite[2] = Math.max(boite[2], x);
            boite[3] = Math.max(boite[3], y);
            for (let k = i; k < i + 3; k++)
                ecart[k] = (b.data[k] - a.data[k]) & 255;
        }
        comptes.push({ seuil, points, boite });
        const tete = Buffer.from(
            JSON.stringify({
                nom: ligne.nom,
                comptes,
                neuve: createHash('sha256').update(b.data).digest('hex'),
            })
        );
        const taille = Buffer.alloc(2);
        taille.writeUInt16BE(tete.length);
        const tout = Buffer.concat([taille, tete, brotliCompressSync(ecart)]);
        ligne.octets ??= tout.length;
        const images = Math.ceil(tout.length / PAR_IMAGE);
        if (images > (fiche ? 6 : reste)) continue;
        if (!fiche) reste -= images;
        for (let n = 0; n < images; n++)
            await enCarres(
                tout.subarray(n * PAR_IMAGE, (n + 1) * PAR_IMAGE),
                test.info().outputPath(`${ligne.nom}-carres-${n + 1}.png`)
            );
        ligne.etat = `sent above ${seuil}, ${images} picture(s)`;
        return;
    }
}

async function renvoyer(nom: string, axeVu: string): Promise<void> {
    const info = test.info();
    const references = path.join(
        path.dirname(info.file),
        'aurora-captures.e2e.ts-snapshots'
    );
    const axeAvant = readFileSync(
        path.join(references, `${nom}-axe-chromium-win32.txt`),
        'utf8'
    ).replace(/\r\n/g, '\n');
    const ligne: Ligne = {
        nom,
        etat: 'like its reference',
        axe: axeAvant === axeVu ? 'same' : `${axeAvant}=> ${axeVu}`,
    };
    BILAN.push(ligne);
    const prise = readdirSync(info.outputDir).find((f) =>
        f.endsWith(`${nom}-actual.png`)
    );
    if (prise)
        await envoyer(
            ligne,
            path.join(references, `${nom}-chromium-win32.png`),
            path.join(info.outputDir, prise)
        );
    const dit = brotliCompressSync(Buffer.from(JSON.stringify(BILAN)));
    if (dit.length <= PAR_IMAGE)
        await enCarres(dit, info.outputPath('bilan-carres-1.png'));
}

async function photographier(page: Page, nom: string): Promise<void> {
    // Le pointeur hors de l'écran : aucun survol ne change la photo.
    await page.mouse.move(0, 0);
    await expect.soft(page).toHaveScreenshot(`${nom}.png`, {
        animations: 'disabled',
        caret: 'hide',
        // Les barres de progression du programme suivent l'horloge (Direct : environ 108 px à 05:44, 32 px à 06:04, le
        // 20 nov. 2026) : masquées, la photo ne dépend plus de l'heure. Un écran sans elles ne change pas. De même, sur
        // l'affiche des Comptes (T19) : le temps qui reste, le trait de la frise et la latence du serveur.
        mask: [
            page.locator(
                '.channel-tile-bar, [data-test-id="account-big"], .timeline__mark, [data-test-id="account-server"] .box__value'
            ),
        ],
        // 3O-CAPTURES-TOLERANCE-COULEUR-F5 (14 déc. 2026) : le seuil de couleur par pixel de Playwright (0,2 par défaut)
        // laissait passer une barre d'une couleur voisine, et la part de 2 ‰ un onglet retiré de la barre (901 pixels).
        // Mesuré sur 3 passages du même code : au seuil 0,005, 6 pixels au plus diffèrent (0 au-dessus) ; 0,005 ignore
        // l'arrondi d'un niveau de couleur et compte tout écart de 2 niveaux et plus ; 0,0001 = 144 pixels, 24 fois le bruit.
        threshold: 0.005,
        maxDiffPixelRatio: 0.0001,
        timeout: 20_000,
    });
    const defauts = await defautsAxe(page);
    writeFileSync(
        test.info().outputPath(`${nom}-axe-detail.txt`),
        defauts.detail
    );
    expect.soft(defauts.resume).toMatchSnapshot(`${nom}-axe.txt`);
    await renvoyer(nom, defauts.resume);
}

/**
 * Toutes les requêtes de l'écran finies — ses listes, ses affiches, ses polices — avant la photo : une affiche qui arrive
 * après change la photo, et aucun élément seul ne dit « tout est là » (les écrans du compte n'attendent que `main`).
 */
async function auRepos(page: Page): Promise<void> {
    // eslint-disable-next-line playwright/no-networkidle -- toutes les requêtes de l'écran, pas un élément (voir plus haut)
    await page.waitForLoadState('networkidle');
}

async function ouvrir(page: Page, ecran: Ecran, base: string): Promise<void> {
    await page.goto(ecran.chemin(base));
    await expect(page.locator(ecran.pret).first()).toBeVisible({
        timeout: 20_000,
    });
    await auRepos(page);
}

test.use({
    serviceWorkers: 'block',
    viewport: { width: 1600, height: 900 },
});

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    // Les affiches et TMDB viennent d'internet : coupés, la photo ne dépend ni du réseau ni du jour.
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test('@captures chaque écran d’Aurora reste tel qu’on l’a validé', async ({
    page,
}) => {
    test.setTimeout(480_000);
    // Le compte s'ajoute avec les mots anglais des aides d'IPTVnator, puis l'app passe en français, comme chez Hugo.
    await addXtreamPortal(page, COMPTE);
    const base = page.url().replace(/\/vod(?:[/?#].*)?$/, '');
    expect(base).toMatch(/\/xtreams\/[^/]+$/);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);

    for (const ecran of ECRANS_DU_PORTAIL) {
        await test.step(ecran.nom, async () => {
            await ouvrir(page, ecran, base);
            await photographier(page, ecran.nom);
        });
    }

    for (const [nom, ecran] of [
        ['fiche-film', ECRANS_DU_PORTAIL[0]],
        ['fiche-serie', ECRANS_DU_PORTAIL[1]],
    ] as const) {
        await test.step(nom, async () => {
            await ouvrir(page, ecran, base);
            await page.locator(CATEGORIE).first().click();
            const carte = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(carte).toBeVisible({ timeout: 20_000 });
            await auRepos(page);
            await photographier(page, `${nom.replace('fiche-', '')}-categorie`);
            await carte.click();
            await expect(
                page.locator('app-portal-detail-shell').first()
            ).toBeVisible({
                timeout: 20_000,
            });
            await auRepos(page);
            await photographier(page, nom);
        });
    }

    for (const ecran of ECRANS_GENERAUX) {
        await test.step(ecran.nom, async () => {
            await ouvrir(page, ecran, base);
            await photographier(page, ecran.nom);
        });
    }
});
