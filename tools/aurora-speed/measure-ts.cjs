// La 3, 29 déc. 2026 (5-CHAINES-TS-DEPART-PLAFOND-F3) — une chaîne `.ts` ouverte : du clic à sa 1re image, dans L'EXE, sur le bureau caché, avec la copie
// du profil branchée sur le faux fournisseur de ce PC (ts-serveur.cjs). Le chiffre du verrou de C702 A : ses morceaux se préparent dans un travailleur à
// part. Le 28 déc. 2026, dans la même app, sur la page puis à part : la 1re chaîne 208 à 225 ms puis 112 à 125, les suivantes 153 à 167 puis 76 à 80.
//   premiere    la 1re chaîne ouverte après que tout s'est arrêté : son travailleur est neuf ; le milieu des deux du passage ;
//   suivantes   d'une chaîne à la voisine, le même travailleur ; le milieu des six.
// Deux écrans : « chaine-ts », où 18 s de la chaîne arrivent d'un coup ; « chaine-ts-rafale », tout d'un coup, comme une émission revue.
// Le témoin : la page des Réglages, ouverte avant la première chaîne. Un flux demandé ailleurs que sur ce PC arrête la mesure (chaine-flux.cjs).
//   SPEED_PROVIDER_PORT=<port de ts-serveur.cjs> node measure-ts.cjs <port de l'exe> <sortie.json> [--sans-animations]
//   TS_SUR_LA_PAGE=1 : la lenteur remise exprès, les morceaux préparés sur la page ; les verrous doivent tomber.
// Code 0 : mesuré ; 1 : une étape ratée, dite.
'use strict';
const { auDixieme, lancer, milieu, pause } = require('./measure-defile.cjs');
const { ECRANS, etapeDansLaPage } = require('./measure-pages.cjs');
const T = (id) => `[data-test-id="${id}"], [data-testid="${id}"]`;
const TUILE = 'app-grid-list.live-all-items-grid mat-card';
const CATEGORIE = '.category-item:not(.category-item--selected)';
const VOISINE =
    '.scroll-viewport-portals [data-test-id="channel-item"]:not(.active):not(:has(.active))';
const MINI = '.video-player.live-player-desktop--mini';
/** Les morceaux qui arrivent d'un coup, dans l'ordre des quatre blocs : aucun des deux écrans n'est toujours le premier. */
const BLOCS = [3, 20, 20, 3];
const ECRAN_DE = { 3: 'chaine-ts', 20: 'chaine-ts-rafale' };
const SUIVANTES = 3;

/** Dans la page : chaque travailleur des chaînes `.ts`, né et fini ; `surLaPage` : aucun ne naît, l'app prépare tout elle-même. */
function compterLesTravailleurs(surLaPage) {
    if (surLaPage) localStorage.setItem('iptvnator.hlsInlineTransmux', '1');
    const Vrai = window.Worker;
    window.__travailleurs = { nes: 0, finis: 0 };
    window.Worker = class extends Vrai {
        constructor(adresse, options) {
            super(adresse, options);
            this.desChaines = String(adresse).includes('ts.worker.js');
            if (this.desChaines) window.__travailleurs.nes++;
        }
        terminate() {
            if (this.desChaines) window.__travailleurs.finis++;
            super.terminate();
        }
    };
    const Canal = window.MessageChannel;
    window.__moteurs = [];
    window.MessageChannel = class extends Canal {
        constructor() {
            super();
            const moteur = { cree: performance.now(), demande: null };
            window.__moteurs.push(moteur);
            const port = this.port1;
            const entend = ({ data }) => {
                if (data?.msg !== 'ask') return;
                moteur.demande = performance.now();
                port.removeEventListener('message', entend);
            };
            // L'app n'a pas de zone.js (app.config.ts:126) : un écouteur de plus ne lui fait rien revoir.
            port.addEventListener('message', entend);
        }
    };
}

/** Dans la page : le n-ième élément visible touché, puis la 1re image de la vidéo chargée depuis, en ms. */
function premiereImage({ sur, n, delai = 15000 }) {
    const element = [...document.querySelectorAll(sur)].filter(
        (e) => e.getBoundingClientRect().width > 0
    )[n];
    if (!element)
        return Promise.resolve({
            erreur: `rien à toucher : ${sur} (${n + 1})`,
        });
    return new Promise((fin) => {
        let video = null;
        let image = null;
        let debut = 0;
        // « loadstart » : une source neuve se charge ; la vidéo d'avant avance encore jusque-là.
        const charge = ({ target }) => {
            if (target?.tagName !== 'VIDEO') return;
            video = target;
            image = null;
            target.requestVideoFrameCallback(() => {
                if (target === video) image ??= performance.now() - debut;
            });
        };
        document.addEventListener('loadstart', charge, true);
        const veille = setInterval(() => {
            const passe = performance.now() - debut;
            // 1,5 s de plus : une source rechargée après sa 1re image recommence le compte.
            if (image === null ? passe < delai : passe < image + 1500) return;
            clearInterval(veille);
            document.removeEventListener('loadstart', charge, true);
            fin(
                image === null
                    ? { erreur: `aucune image en ${delai / 1000} s` }
                    : { image, debut }
            );
        }, 100);
        debut = performance.now();
        element.click();
    });
}

/** Plus aucune chaîne ne joue, plus aucun travailleur ne reste (il attend 5 s après la dernière) : la chaîne suivante est de nouveau une première. */
async function toutArreter(page) {
    await page.locator(ECRANS.films.cible).first().click();
    await page
        .locator(ECRANS.films.contenu)
        .first()
        .waitFor({ state: 'visible', timeout: 25000 });
    const mini = page.locator(MINI).first();
    // La petite image vient un peu après Films : la chercher aussitôt la raterait.
    await mini.waitFor({ state: 'visible', timeout: 25000 });
    await page.locator(T('mini-close')).first().click();
    await page.waitForFunction(
        () =>
            window.__travailleurs.nes === window.__travailleurs.finis &&
            ![...document.querySelectorAll('video')].some((v) => !v.paused),
        null,
        { timeout: 15000 }
    );
}

/** Le Direct, puis sa première catégorie de 60 à 2 000 chaînes : assez pour remplir l'écran, vite dessinée. */
async function ouvrirUneCategorie(page) {
    await page.locator(ECRANS.direct.cible).first().click();
    await page
        .locator(TUILE)
        .first()
        .waitFor({ state: 'visible', timeout: 25000 });
    await pause(1500);
    const ouverte = await page.evaluate((s) => {
        const bonne = [...document.querySelectorAll(s)].find((e) => {
            const dit = e.querySelector('.item-count')?.textContent ?? '';
            const combien = Number(dit.replace(/\D/g, ''));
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

async function ouvrir(page, sur, n) {
    const { image, debut, erreur } = await page.evaluate(premiereImage, { sur, n });
    if (erreur) throw new Error(erreur);
    const moteur = await page.evaluate(
        (d) => window.__moteurs.find((m) => m.cree >= d && m.demande) ?? null,
        debut
    );
    CHRONOS.push([moteur && moteur.cree - debut, moteur && moteur.demande - debut, image]);
    return image;
}

/** Chaque chaîne ouverte, dans l'ordre ; la toute première, jamais comptée, en tête. */
const CHRONOS = [];
const direLesChronos = (rafale) =>
    BLOCS.flatMap((r, k) =>
        r === Number(rafale) ? [CHRONOS.slice(1 + k * (1 + SUIVANTES), 1 + (k + 1) * (1 + SUIVANTES))] : []
    )
        .map((bloc) => bloc.map((t) => t.map((ms) => (ms === null ? '-' : Math.round(ms))).join('/')).join(' '))
        .join(' | ');

/** Ce que disent les départs d'un écran : [{ premiere, suivantes: [...] }], un par bloc. */
const resumer = (blocs) => ({
    premiere: auDixieme(milieu(blocs.map((b) => b.premiere))),
    suivantes: auDixieme(milieu(blocs.flatMap((b) => b.suivantes))),
});

/** Le faux fournisseur : ce qu'il a compté, et la rafale des chaînes d'après quand on la dit. */
const fournisseur = async (rafale = '') =>
    (
        await fetch(
            `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}/mesure?rafale=${rafale}`
        )
    ).json();

async function etapes(page) {
    const { arreterLesFlux } = require('./chaine-flux.cjs');
    const flux = await arreterLesFlux(page);
    const temoin = await page.evaluate(etapeDansLaPage, {
        ecran: 'reglages-page',
        ...ECRANS.reglages,
    });
    await page.evaluate(
        compterLesTravailleurs,
        process.env.TS_SUR_LA_PAGE === '1'
    );
    const avant = await fournisseur(3);
    // La toute première chaîne charge le code de l'écran et du lecteur : jamais comptée.
    await ouvrirUneCategorie(page);
    await ouvrir(page, TUILE, 2);
    const lus = { 3: [], 20: [] };
    for (const [bloc, rafale] of BLOCS.entries()) {
        await toutArreter(page);
        await fournisseur(rafale);
        await ouvrirUneCategorie(page);
        const premiere = await ouvrir(page, TUILE, 3 + bloc);
        await page
            .locator(VOISINE)
            .first()
            .waitFor({ state: 'visible', timeout: 25000 });
        const suivantes = [];
        for (let n = 1; n <= SUIVANTES; n++) {
            await pause(400);
            suivantes.push(await ouvrir(page, VOISINE, n));
        }
        lus[rafale].push({ premiere, suivantes });
    }
    const apres = await fournisseur();
    const fait = (nom) => apres[nom] - avant[nom];
    let erreur = null;
    if (fait('ensemble')) erreur = 'deux chaînes ouvertes ensemble';
    if (fait('listes'))
        erreur = 'une liste demandée : le départ en est retardé';
    if (flux.partis) erreur = 'REFUS : un flux est parti hors de ce PC';
    const travailleurs = await page.evaluate(() => window.__travailleurs.nes);
    return [
        { ...temoin, tour: 1 },
        ...Object.entries(ECRAN_DE).map(([rafale, ecran]) => ({
            ecran,
            tour: 1,
            ...resumer(lus[rafale]),
            chacun: lus[rafale],
            passe: direLesChronos(rafale),
            travailleurs,
            ...(erreur ? { erreur } : {}),
        })),
    ];
}

module.exports = { ECRAN_DE, resumer };

if (require.main === module) lancer(etapes, ECRAN_DE[3]);
