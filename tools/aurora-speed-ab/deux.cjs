// La 5, 25 déc. 2026, 06:45 — les deux gestes de Films avant contre après, et ceux qu'ils ne doivent pas ralentir : « En cours » choisi, une recherche à
// peu de titres effacée, un tri, une catégorie, « Toutes ». Repris de la 6 (cinq.cjs) ; ab-suites.cjs les prend. Tous « neufs » : l'un raté, il se dit,
// les autres restent bons.
'use strict';
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const GRILLE = 'app-grid-list';
const CARTE = `${GRILLE} mat-card:not(.grid-card--tile)`;
const VUS = T('catalog-watch-select');
const TRI = T('catalog-sort-select');
const LISTE = T('catalog-list-search');
const VIDE = T('catalog-empty');
const TOUTES = T('context-show-all');
const CATEGORIE = '.nav-list .category-item:not(.selected)';
const RIEN_EN_COURS = '.watch-filter-state .watch-filter-clear.is-primary';

const attendre = (page, sur, state = 'visible') =>
    page.locator(sur).first().waitFor({ state, timeout: 8000 });

/** La sonde ne sait pas choisir dans une liste : un petit bouton à moi par choix, en bas à gauche. */
const boutons = async (page) => {
    await attendre(page, CARTE, 'attached');
    await attendre(page, VUS, 'attached');
    await page.evaluate(
        ([vus, tri]) => {
            const choix = [
                ['f5-en-cours', vus, 'in-progress'],
                ['f5-tous', vus, ''],
                ['f5-nom', tri, 'name-asc'],
                ['f5-recents', tri, 'date-desc'],
            ];
            choix.forEach(([id, sur, valeur], i) => {
                document.getElementById(id)?.remove();
                const bouton = document.createElement('button');
                bouton.id = id;
                bouton.style.cssText = `position:fixed;left:${i * 14}px;bottom:0;width:12px;height:12px;z-index:99999`;
                bouton.addEventListener('click', () => {
                    const liste = document.querySelector(sur);
                    liste.value = valeur;
                    liste.dispatchEvent(new Event('change', { bubbles: true }));
                });
                document.body.append(bouton);
            });
        },
        [VUS, TRI]
    );
    // Le geste d'avant raté, ou le tour d'avant : tout est remis au départ.
    await page.evaluate(() => document.getElementById('f5-tous').click());
    await page.locator(LISTE).fill('', { timeout: 8000 });
    await attendre(page, CARTE, 'attached');
    await page.waitForTimeout(1200);
};
const poser = (id) => (page) =>
    page.evaluate((b) => document.getElementById(b).click(), id);
const repos = (page) => page.waitForTimeout(1200);
const ecrire = (texte, puis) => async (page) => {
    await poser('f5-tous')(page);
    await attendre(page, CARTE, 'attached');
    await page.locator(LISTE).fill(texte, { timeout: 8000 });
    await puis(page);
    await repos(page);
};
/** Deux ou trois titres : moins que l'écran n'en tient, mais pas une liste vide. */
const peuDeTitres = (page) =>
    page.waitForFunction(
        (sur) => {
            const n = document.querySelectorAll(sur).length;
            return n > 0 && n < 7;
        },
        CARTE,
        { timeout: 8000 }
    );

const geste = (nom, ligne, fait) => ({ geste: nom, ligne, neuf: true, ...fait });
const deux = [
    { va: T('bar-brand'), jusqua: '.rails-page' },
    { va: onglet('movies'), jusqua: CARTE },
    { prepare: boutons, neuf: true },
    geste('films-en-cours', 37, { sur: '#f5-en-cours', vu: RIEN_EN_COURS, sousLeBord: true }),
    { prepare: repos, neuf: true },
    geste('films-vus-tous', 37, { sur: '#f5-tous', vu: CARTE, sousLeBord: true }),
    { prepare: ecrire('zzqxzzqx', (page) => attendre(page, VIDE, 'attached')), neuf: true },
    geste('films-liste-effacer', 38, { sur: LISTE, par: 'ecrire', texte: '', vu: CARTE, sousLeBord: true }),
    { prepare: ecrire('Movie 0012', peuDeTitres), neuf: true },
    geste('films-peu-effacer', 38, { sur: LISTE, par: 'ecrire', texte: '', change: GRILLE }),
    { prepare: repos, neuf: true },
    geste('films-tri-nom', 36, { sur: '#f5-nom', change: GRILLE }),
    {
        prepare: async (page) => {
            await poser('f5-recents')(page);
            await page.waitForTimeout(1200);
            if (!(await page.locator(CATEGORIE).first().isVisible()))
                await page
                    .locator('.category-group__head[aria-expanded="false"]')
                    .first()
                    .evaluate((b) => b.click(), null, { timeout: 5000 })
                    .catch(() => undefined);
            await page
                .locator(CATEGORIE)
                .first()
                .evaluate((b) => b.scrollIntoView({ block: 'center' }), null, { timeout: 5000 });
            await page.waitForTimeout(500);
        },
        neuf: true,
    },
    geste('films-categorie', 32, { sur: CATEGORIE, change: GRILLE }),
    { prepare: repos, neuf: true },
    geste('films-toutes', 32, { sur: TOUTES, change: GRILLE }),
    { prepare: repos, neuf: true },
];
module.exports = { deux };
