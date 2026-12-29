// La 3, 23 déc. 2026 (5-PLAFOND-DIRECT-DECOUPE-F3) — Films défilé pendant qu'une chaîne joue en petit, dans L'EXE, sur le bureau caché, avec la copie du profil
// branchée sur le faux fournisseur de ce PC (defile-serveur.cjs). Le chiffre du verrou de 5-DIRECT-DECOUPE-HORS-DE-L-AFFICHAGE-F3 : à l'arrivée d'un morceau
// de la chaîne, le plus grand écart entre deux images de l'app. Découpé sur le fil de l'affichage : 34,7 ms ; dans un travail à part : 17,7 (le 23 déc.).
//   morceau   le milieu, sur les morceaux du passage, du plus grand écart des 250 ms qui suivent l'arrivée de chacun ;
//   calme     le même, pris 1,5 s avant chaque arrivée : ce que coûte le défilement seul. C'est le témoin : haut, la machine est chargée.
// Un flux demandé ailleurs que sur ce PC arrête la mesure (chaine-flux.cjs).
//   node measure-defile.cjs <port de l'exe> <sortie.json> [--sans-animations]
//   DEFILE_SUR_LE_FIL=1 : la lenteur remise exprès, le travail à part refusé à hls.js, qui découpe alors sur le fil de l'affichage ; le verrou doit tomber.
// Code 0 : mesuré ; 1 : une étape ratée, dite.
'use strict';
const fs = require('node:fs');
const compteurs = require('./f4-compteurs.cjs');
const T = (id) => `[data-test-id="${id}"], [data-testid="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const TUILE = 'app-grid-list.live-all-items-grid mat-card';
const CATEGORIE = '.category-item:not(.category-item--selected)';
const MINI = '.video-player.live-player-desktop--mini';
const FILM = 'app-grid-list mat-card:not(.grid-card--tile)';
const DUREE = 80000;
/** 40 s, un morceau toutes les 6 s : six, ou sept. Moins de quatre, la chaîne s'est arrêtée en route. */
const MORCEAUX_AU_MOINS = 4;
const ECRAN = 'films-defile-chaine-en-petit';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Note, dans la page, chaque travail à part du découpage que l'app fait naître ; `refuser` : aucun ne naît. */
function compterLesTravaux(refuser) {
    const Vrai = window.Worker;
    window.__decoupes = 0;
    window.Worker = class extends Vrai {
        constructor(adresse, options) {
            const decoupe = String(adresse).includes('hls.worker.js');
            if (decoupe && refuser) throw new Error('refusé par la mesure');
            super(adresse, options);
            if (decoupe) window.__decoupes++;
        }
    };
}

/**
 * La liste défilée sans arrêt pendant `duree`, aller et retour sur `course` px, dans la page : chaque image et l'écart avec celle d'avant, et l'heure où
 * chaque morceau de la chaîne est arrivé.
 */
function defiler({ carte, duree, course = 2400, vitesse = 900 }) {
    let boite = document.querySelector(carte);
    while (
        boite &&
        !(
            boite.scrollHeight > boite.clientHeight + 400 &&
            /auto|scroll/.test(getComputedStyle(boite).overflowY)
        )
    )
        boite = boite.parentElement;
    if (!boite)
        return Promise.resolve({
            erreur: `rien à faire défiler autour de ${carte}`,
        });
    const fond = Math.min(course, boite.scrollHeight - boite.clientHeight);
    return new Promise((fin) => {
        const images = [];
        const arrives = [];
        const reseau = new PerformanceObserver((l) =>
            l.getEntries().forEach((e) => {
                if (/\/m-\d+-\d+-s\d{3}\.ts/.test(e.name))
                    arrives.push(e.responseEnd);
            })
        );
        reseau.observe({ entryTypes: ['resource'] });
        const debut = performance.now();
        let derniere = debut;
        const tour = (maintenant) => {
            if (maintenant > derniere)
                images.push([maintenant, maintenant - derniere]);
            derniere = maintenant;
            const t = maintenant - debut;
            if (t > duree) {
                reseau.disconnect();
                return fin({ images, arrives, debut, fin: maintenant });
            }
            const place = ((t * vitesse) / 1000) % (2 * fond);
            boite.scrollTop = place < fond ? place : 2 * fond - place;
            requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    });
}

const milieu = (valeurs) => {
    const t = [...valeurs].sort((a, b) => a - b);
    const m = t.length >> 1;
    return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};
const auDixieme = (ms) => Math.round(ms * 10) / 10;

/** Ce que disent les images d'un défilement : le milieu des plus grands écarts, à l'arrivée d'un morceau et entre deux. */
function resumer({ images, arrives, debut, fin }) {
    // L'image en route quand le morceau arrive compte : c'est elle que le découpage retarde.
    const pire = (de) =>
        Math.max(
            0,
            ...images
                .filter(
                    ([quand, ecart]) => quand - ecart < de + 250 && quand > de
                )
                .map(([, ecart]) => ecart)
        );
    // Assez loin des deux bouts pour que les deux fenêtres de 250 ms soient dans le défilement.
    const comptes = arrives.filter((a) => a > debut + 1500 && a < fin - 300);
    if (comptes.length < MORCEAUX_AU_MOINS)
        return {
            erreur: `${comptes.length} morceaux arrivés pendant le défilement, au lieu de ${MORCEAUX_AU_MOINS} au moins`,
        };
    const ecarts = images.map(([, ecart]) => ecart);
    return {
        morceau: auDixieme(milieu(comptes.map(pire))),
        calme: auDixieme(milieu(comptes.map((a) => pire(a - 1500)))),
        rythme: auDixieme(milieu(ecarts)),
        auDela25: ecarts.filter((e) => e > 25).length,
        chacun: comptes.map((a) => auDixieme(pire(a))),
    };
}

/** Toucher le n-ième élément visible, puis attendre ce qu'il ouvre ; un onglet passé sous « ⋯ » : l'ouvrir d'abord. */
async function aller(page, va, jusqua, n = 0) {
    const pret = await page
        .waitForFunction(
            ({ va, n }) =>
                [...document.querySelectorAll(va)].filter(
                    (e) => e.getBoundingClientRect().width > 0
                )[n],
            { va, n },
            { timeout: 25000 }
        )
        .then(
            () => true,
            () => false
        );
    const plus = page.locator(T('rail-more')).first();
    if (!pret && (await plus.isVisible().catch(() => false))) {
        await plus.click();
        await pause(700);
    }
    await page.evaluate(
        ({ va, n }) => {
            const e = [...document.querySelectorAll(va)].filter(
                (x) => x.getBoundingClientRect().width > 0
            )[n];
            if (!e) throw new Error(`rien à toucher : ${va}`);
            e.click();
        },
        { va, n }
    );
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 25000 });
    await pause(1500);
}

/** La première catégorie de 60 à 2 000 chaînes : assez pour remplir l'écran, vite dessinée. */
async function ouvrirUneCategorie(page) {
    await aller(page, onglet('live'), TUILE);
    const ouverte = await page.evaluate((s) => {
        const bonne = [...document.querySelectorAll(s)].find((e) => {
            const combien = Number(
                (e.querySelector('.item-count')?.textContent ?? '').replace(
                    /\D/g,
                    ''
                )
            );
            return (
                e.getBoundingClientRect().width > 0 &&
                combien >= 60 &&
                combien <= 2000
            );
        });
        bonne?.click();
        return !!bonne;
    }, CATEGORIE);
    if (!ouverte) throw new Error('aucune catégorie de 60 à 2 000 chaînes');
    await page.waitForFunction(
        (s) =>
            [...document.querySelectorAll(s)].filter(
                (e) => e.getBoundingClientRect().width > 0
            ).length > 8,
        TUILE,
        { timeout: 25000 }
    );
    await pause(2000);
}

async function etapes(page, sortie) {
    const { arreterLesFlux, attendreLeCalme } = require('./f4-chaine-flux.cjs');
    const flux = await arreterLesFlux(page);
    await page.evaluate(
        compterLesTravaux,
        process.env.DEFILE_SUR_LE_FIL === '1'
    );
    await ouvrirUneCategorie(page);
    await aller(page, TUILE, 'app-web-player-view video', 2);
    await attendreLeCalme(page, flux);
    await aller(page, onglet('movies'), FILM);
    await page
        .locator(MINI)
        .first()
        .waitFor({ state: 'visible', timeout: 25000 });
    // Un aller et retour d'abord : les affiches du chemin sont lues, elles ne se comptent plus.
    await page.evaluate(defiler, { carte: FILM, duree: 5500 });
    const guet = compteurs.guetter(page);
    const lu = await page.evaluate(defiler, { carte: FILM, duree: DUREE });
    const releves = await guet.finir();
    const r = lu.erreur ? lu : resumer(lu);
    if (!r.erreur) Object.assign(r, compteurs.auxMorceaux(releves, lu), { attente: r.morceau });
    r.travauxAPart = await page.evaluate(() => window.__decoupes);
    const joue = await page.evaluate((s) => {
        const v = document.querySelector(`${s} video`);
        return !!v && !v.paused && v.readyState >= 2;
    }, MINI);
    if (!r.erreur && !joue) r.erreur = 'la chaîne en petit ne joue plus';
    if (flux.partis) r.erreur = `REFUS : un flux est parti hors de ce PC (${flux.ou})`;
    await page
        .screenshot({ path: sortie.replace(/\.json$/, '.png') })
        .catch(() => undefined);
    return [{ ecran: ECRAN, tour: 1, ...r }];
}

/** L'exe ouvert par pass.sh, l'intro finie : `faire` rend ses étapes, écrites pour check-speed-locks.mjs ; puis l'exe se ferme. */
async function mesurer(port, sortie, sansAnimations, faire, ecran) {
    const { chromium } = require('@playwright/test');
    let nav = null;
    for (let i = 0; i < 240 && !nav; i++)
        nav = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => pause(250));
    if (!nav) throw new Error(`CDP ${port} jamais prêt (60 s)`);
    let page = null;
    for (let i = 0; i < 240 && !page; i++) {
        page = nav
            .contexts()[0]
            ?.pages()
            .find((p) => p.url().startsWith('file://'));
        if (!page) await pause(250);
    }
    const resultat = { debut: new Date().toISOString(), etapes: [] };
    let lues;
    try {
        if (!page) throw new Error('aucune page file:// de l’app');
        if (sansAnimations)
            await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForFunction(
            (s) =>
                document.querySelector(s) &&
                !document.querySelector('.aurora-intro'),
            T('bar-brand'),
            { timeout: 60000 }
        );
        await pause(4000);
        resultat.vue = await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        }));
        lues = await faire(page, sortie);
    } catch (e) {
        const erreur = String(e.message).split('\n')[0].slice(0, 200);
        lues = [{ ecran, tour: 1, erreur }];
        await page
            ?.screenshot({ path: sortie.replace(/\.json$/, '-arret.png') })
            .catch(() => undefined);
    }
    resultat.etapes = lues;
    for (const e of lues) console.log(JSON.stringify(e));
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0.
    process.exitCode = lues.some((e) => e.erreur) ? 1 : 0;
    const cdp = await nav.newBrowserCDPSession();
    await cdp.send('Browser.close').catch(() => undefined);
    process.exit();
}

/** La ligne de commande d'une sonde bâtie sur cette charpente (measure-premier-clic.cjs aussi). */
function lancer(faire, ecran) {
    const [port, sortie, option] = process.argv.slice(2);
    if (!port || !sortie) {
        console.error(
            'usage : node <la sonde> <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    const sansAnimations = option === '--sans-animations';
    mesurer(port, sortie, sansAnimations, faire, ecran).catch((e) => {
        console.error('ERREUR', e.message);
        process.exit(1);
    });
}

module.exports = {
    ECRAN,
    MORCEAUX_AU_MOINS,
    auDixieme,
    compterLesTravaux,
    lancer,
    milieu,
    pause,
    resumer,
};

if (require.main === module) lancer(etapes, ECRAN);
