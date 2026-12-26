// La 6, 24 déc. 2026 — la grande image de Films, dans L'EXE, sur le bureau caché, avec la copie du profil (pass.sh, SPEED_PROBE). Aucune vidéo.
//   « vitrine-depart » (5-FILMS-VITRINE-VIGNETTES-SAUTENT-F6, c7298810c6) : Films ouvert dès que l'Accueil est là. « sauts » : combien de fois la rangée
//     des vignettes change de place une fois montrée ; « posee » : quand elle ne bouge plus ; « ecartImages » (5-FILMS-5E-VIGNETTE-APRES-LES-AUTRES-F6,
//     aba2e8b7e0) : de la première petite image dessinée à la dernière, null si l'une n'est jamais venue ; « images » : combien le sont, au fil du temps.
//     Sans animations, le clic part avant que l'app ait préparé la vitrine : ses images y suivent les réponses de TMDB.
//   « vitrine-categorie » et « vitrine-tout » (5-FILMS-VITRINE-RENAIT-CATEGORIE-F6, 49658f9888) : une catégorie ouverte depuis « Tout », puis « Tout »,
//     deux tours. « refaites » : 1 si la grande image n'est plus le même élément ; « sansImage » : le temps passé sans elle ; « contenu » : les
//     cartes neuves.
//   « reglages-page » : le témoin, une page que ces deux corrections ne touchent pas.
// Vu avec les animations le 23 déc. 2026, avant puis après : 3 sauts → 0, posée à 1 042 ms → 273 ; refaite → gardée, 231 ms sans image → 0.
//   node measure-vitrine.cjs <port> <sortie.json> [--sans-animations]
'use strict';
const fs = require('node:fs');
const { ECRANS, etapeDansLaPage } = require('./measure-pages.cjs');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ONGLET = '[data-test-id="bar-tab-movies"]';
const CARTE = 'app-grid-list mat-card[data-catalog-focus-key]';
const CATEGORIE =
    'app-workspace-context-panel .category-item[data-category-id]';
const TOUT = '[data-test-id="context-show-all"]';

/** Dans la page : ce qui se voit à cette image. */
function lire() {
    const w = window;
    w.__ids ??= new WeakMap();
    w.__n ??= 0;
    const hero = document.querySelector('.catalog-showcase-lead .hero');
    if (hero && !w.__ids.has(hero)) w.__ids.set(hero, ++w.__n);
    // Chargée, ou gardée de la dernière visite : son dessin dans son cadre. Le cadre de la 2e image a la même classe, sans canvas.
    const image = hero?.querySelector(
        '.hero__backdrop--active .hero__backdrop-image:is(img, :has(canvas))'
    );
    const r = hero?.querySelector('.hero__controls')?.getBoundingClientRect();
    // Toutes les places de la rangée, celles qui attendent encore leur titre comprises.
    const petites = [...(hero?.querySelectorAll('.hero__dot') ?? [])];
    const dessinees = petites.filter((p) => {
        const i = p.querySelector('.hero__vignette img');
        return i?.complete && i.naturalWidth > 0;
    });
    const cartes = [
        ...document.querySelectorAll(
            'app-grid-list mat-card[data-catalog-focus-key]'
        ),
    ]
        .filter((c) => c.offsetParent)
        .slice(0, 6);
    return {
        hero: hero ? w.__ids.get(hero) : null,
        image:
            !!image &&
            (image.tagName === 'IMG'
                ? image.complete && image.naturalWidth > 0
                : image.querySelector('canvas').width > 0) &&
            Number(getComputedStyle(hero).opacity) > 0.99,
        // Sa place dans la vitrine, pas dans la page : la page peut défiler sans que la rangée saute.
        rangee:
            r && r.width > 0
                ? `${Math.round(r.left - hero.getBoundingClientRect().left)}+${Math.round(r.width)}`
                : null,
        petites: petites.length
            ? `${dessinees.length}/${petites.length}`
            : null,
        cartes: cartes.map((c) => c.dataset.catalogFocusKey).join(',') || null,
    };
}

const suivre = (page) =>
    page.evaluate(`(() => {
        const lire = ${lire};
        const s = (window.__suivi = { t0: performance.now(), l: [], stop: false });
        let avant = null;
        const noter = () => {
            const v = lire(), j = JSON.stringify(v);
            if (j === avant) return;
            avant = j;
            s.l.push({ ms: Math.round(performance.now() - s.t0), ...v });
        };
        noter();
        const tour = () => { if (s.stop) return; noter(); requestAnimationFrame(tour); };
        requestAnimationFrame(tour);
    })()`);
const finir = (page) =>
    page.evaluate(() => {
        const s = window.__suivi;
        s.stop = true;
        return { l: s.l, fin: Math.round(performance.now() - s.t0) };
    });

/**
 * De la première petite image dessinée au moment où elles le sont toutes, pour de bon : l'œil les voit venir l'une après l'autre. Null, jamais 0, si
 * l'une n'est pas venue : son verrou tombe seul (« rien mesuré »), ceux de la rangée restent jugés.
 */
function arrivee(l) {
    const compte = (x) => x.petites.split('/').map(Number);
    const fil = l
        .filter((x) => x.petites)
        .filter((x, i, vues) => x.petites !== vues[i - 1]?.petites);
    const premiere = fil.find((x) => compte(x)[0] > 0);
    const derniere = fil.at(-1);
    const [venues, places] = derniere ? compte(derniere) : [0, 0];
    return {
        ecartImages:
            premiere && venues === places ? derniere.ms - premiere.ms : null,
        images: fil.map((x) => `${x.ms} ms ${x.petites}`),
    };
}

/** La rangée une fois montrée : ses places, une par une ; un saut est une autre place. */
function jugerDepart({ l }) {
    const ecran = 'vitrine-depart';
    const vues = l.filter((x) => x.rangee);
    const places = vues.filter(
        (x, i) => i === 0 || x.rangee !== vues[i - 1].rangee
    );
    const cartes = l.find((x) => x.cartes);
    if (!cartes) return { ecran, erreur: 'aucune affiche' };
    if (!places.length) return { ecran, erreur: 'aucune vignette' };
    return {
        ecran,
        contenu: cartes.ms,
        sauts: places.length - 1,
        montree: places[0].ms,
        posee: places.at(-1).ms,
        places: places.map((x) => `${x.ms} ms ${x.rangee}`),
        ...arrivee(l),
    };
}

/** La même grande image du début à la fin, et le temps sans elle. */
function jugerCategorie(ecran, { l, fin }) {
    const avant = l[0];
    if (!avant?.image)
        return { ecran, erreur: 'pas de grande image prête avant le clic' };
    const neuves = l.find((x) => x.cartes && x.cartes !== avant.cartes);
    if (!neuves) return { ecran, erreur: 'les cartes n’ont pas changé' };
    let sansImage = 0;
    l.forEach((x, i) => {
        if (!x.image) sansImage += (l[i + 1]?.ms ?? fin) - x.ms;
    });
    return {
        ecran,
        contenu: neuves.ms,
        refaites: l.some((x) => x.hero !== avant.hero) ? 1 : 0,
        sansImage,
    };
}

/** La 2e catégorie de plus de 300 titres : la 1re, « Récemment ajoutés », montre les mêmes premières affiches que « Tout ». */
const choisir = (page) =>
    page.evaluate((s) => {
        const titres = (x) =>
            Number(
                (x.querySelector('.item-count')?.textContent ?? '').replace(
                    /\D/g,
                    ''
                )
            );
        const vues = [...document.querySelectorAll(s)].filter(
            (x) => x.checkVisibility() && !x.disabled
        );
        const c = vues.filter((x) => titres(x) > 300)[1] ?? vues[1];
        return c
            ? {
                  id: c.dataset.categoryId,
                  nom: c.textContent.replace(/\s+/g, ' ').trim().slice(0, 60),
              }
            : null;
    }, CATEGORIE);

async function etapes(page, sortie, noter) {
    const image = (nom) =>
        page
            .screenshot({ path: sortie.replace(/\.json$/, `-${nom}.png`) })
            .catch(() => undefined);
    // Films dès que l'Accueil est là : c'est là que les vignettes arrivaient une par une.
    await page.waitForFunction(
        (s) =>
            document
                .querySelector('[data-test-id="dashboard-page"]')
                ?.checkVisibility() &&
            !document.querySelector('.aurora-intro') &&
            document.querySelector(s),
        ONGLET,
        { timeout: 90000, polling: 'raf' }
    );
    await suivre(page);
    await page.evaluate((s) => document.querySelector(s).click(), ONGLET);
    await page
        .locator(CARTE)
        .first()
        .waitFor({ state: 'visible', timeout: 60000 });
    await pause(7000);
    noter({ ...jugerDepart(await finir(page)), tour: 1 });
    await image('depart');

    for (const s of [TOUT, CATEGORIE])
        await page
            .locator(s)
            .first()
            .waitFor({ state: 'visible', timeout: 20000 });
    const choisie = await choisir(page);
    if (!choisie) throw new Error('moins de deux catégories dans Films');
    console.log(`la catégorie : ${choisie.nom}`);
    const boutons = {
        'vitrine-categorie': `${CATEGORIE}[data-category-id="${choisie.id}"]`,
        'vitrine-tout': TOUT,
    };
    for (const tour of [1, 2])
        for (const [ecran, s] of Object.entries(boutons)) {
            const bouton = page.locator(s).first();
            if (!(await bouton.count())) {
                noter({ ecran, tour, erreur: 'son bouton a quitté la page' });
                continue;
            }
            await suivre(page);
            await bouton.evaluate((b) => b.click());
            await pause(2500);
            noter({ ...jugerCategorie(ecran, await finir(page)), tour });
        }
    await image('fin');
    const temoin = await page.evaluate(etapeDansLaPage, {
        ecran: 'reglages-page',
        ...ECRANS.reglages,
    });
    noter({ ...temoin, tour: 1 });
}

async function mesurer(port, sortie, option) {
    const { chromium } = require('@playwright/test');
    let nav = null;
    for (let i = 0; i < 240 && !nav; i++)
        nav = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => pause(250));
    if (!nav) throw new Error(`CDP ${port} jamais prêt (60 s)`);
    const resultat = { port, debut: new Date().toISOString(), etapes: [] };
    const noter = (r) => {
        resultat.etapes.push(r);
        console.log(JSON.stringify(r));
    };
    try {
        let page = null;
        for (let i = 0; i < 600 && !page; i++) {
            page = nav
                .contexts()[0]
                ?.pages()
                .find((p) => p.url().startsWith('file://'));
            if (!page) await pause(100);
        }
        if (!page) throw new Error('aucune page file:// de l’app');
        if (option === '--sans-animations')
            await page.emulateMedia({ reducedMotion: 'reduce' });
        await etapes(page, sortie, noter);
        resultat.vue = await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        }));
    } catch (e) {
        noter({
            ecran: 'passage',
            erreur: String(e.message).split('\n')[0].slice(0, 200),
        });
    }
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0.
    process.exitCode = resultat.etapes.some(
        (e) => e.erreur || e.contenu === null
    )
        ? 1
        : 0;
    const cdp = await nav.newBrowserCDPSession();
    await cdp.send('Browser.close').catch(() => undefined);
    process.exit();
}

module.exports = { lire, jugerDepart, jugerCategorie };

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (!port || !sortie) {
        console.error(
            'usage : node measure-vitrine.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    mesurer(port, sortie, option).catch((e) => {
        console.error('ERREUR', e.message);
        process.exit(1);
    });
}
