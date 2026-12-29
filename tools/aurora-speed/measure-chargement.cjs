// La 1, 24 déc. 2026 (5-PREMIER-CHARGEMENT-LISTES-A-LA-SUITE-F6) — le premier chargement d'un compte de la taille de celui de Hugo, dans L'EXE, sur le
// bureau caché, avec la copie du profil branchée sur le faux fournisseur de ce PC (chargement-serveur.cjs). La ligne 4 de l'inventaire de la série 5.
// Deux tours, un compte neuf à chacun, ajouté par la boîte d'IPTVnator (la nôtre va droit à l'Accueil, sans l'écran de chargement) :
//   chargement-compte               du clic « Ajouter » à l'écran de chargement parti ; le rythme du faux fournisseur est dedans ;
//   chargement-sans-serveur         le même, moins le temps où le fournisseur travaillait : ce que l'app fait attendre d'elle-même ;
//   chargement-attente-2e-liste     du dernier octet des chaînes à la demande des films, vu du serveur ;
//   chargement-attente-3e-liste     du dernier octet des films à la demande des séries.
// Une liste demandée deux fois, deux listes à la fois ou un autre ordre que celui de l'écran : une erreur, jamais un temps.
//   SPEED_PROVIDER_PORT=<port> node measure-chargement.cjs <port de l'exe> <sortie.json> [--sans-animations]
// Code 0 : mesuré ; 1 : une étape ratée, dite ; 2 : rien de lancé.
'use strict';
const fs = require('node:fs');
const {
    TEMOIN,
    VERS_LE_TEMOIN,
    gesteDansLaPage,
} = require('./measure-gestes.cjs');
const T = (id) => `[data-test-id="${id}"], [data-testid="${id}"]`;
const BOITE = 'app-add-playlist';
const ECRAN = '[data-test-id="aurora-loading-screen"]';
const VERS_LA_BOITE = [
    {
        va: `${T('bar-tab-accounts')}, ${T('rail-more-tab-accounts')}`,
        jusqua: T('account-add'),
    },
    { va: T('account-add'), jusqua: T('welcome-kind-m3u') },
    { va: T('welcome-kind-m3u'), jusqua: T('welcome-m3u-file') },
    { va: T('welcome-m3u-file'), jusqua: '.apd-method' },
];
/** Dans l'ordre de l'écran de chargement. */
const LISTES = ['get_live_streams', 'get_vod_streams', 'get_series'];
const TOURS = [1, 2];
const LIGNE = 4;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Le serveur sert toute une série, et chaque passage rajoute les mêmes comptes : avant ce clic, ce sont les demandes d'un autre passage. */
function depuis(debut, demandes) {
    return demandes.filter((d) => d.demande >= debut);
}

/** Le temps où au moins une réponse était en route, entre ces deux heures ; une demande que l'app abandonne s'arrête là. */
function occupe(demandes, debut, fin) {
    let total = 0;
    let vu = debut;
    for (const d of [...demandes].sort((a, b) => a.demande - b.demande)) {
        const de = Math.max(vu, d.demande);
        const a = Math.min(fin, d.fini ?? d.coupee ?? fin);
        if (a > de) total += a - de;
        vu = Math.max(vu, a);
    }
    return total;
}

/** Ce que disent les demandes d'un compte neuf, reçues par le serveur entre le clic et l'écran parti. */
function resumer({ debut, fin }, toutes) {
    const demandes = depuis(debut, toutes);
    const recues = LISTES.map((quoi) =>
        demandes.filter((d) => d.quoi === quoi)
    );
    const fausse = recues.findIndex((r) => r.length !== 1);
    if (fausse >= 0)
        return {
            erreur: `${LISTES[fausse]} : demandée ${recues[fausse].length} fois au lieu d’une`,
        };
    const [chaines, films, series] = recues.map(([d]) => d);
    if (![chaines, films, series].every((d) => d.fini && d.fini <= fin))
        return {
            erreur: 'l’écran est parti avant la fin d’une liste',
        };
    if (films.demande < chaines.fini || series.demande < films.fini)
        return {
            erreur: 'deux listes à la fois, ou pas dans l’ordre de l’écran',
        };
    return {
        deuxieme: films.demande - chaines.fini,
        troisieme: series.demande - films.fini,
        sansServeur: Math.round(fin - debut - occupe(demandes, debut, fin)),
    };
}

/** Dans la page : le clic, l'image où l'écran de chargement se voit, puis celle où il n'est plus là. */
function chronometrer({ sur, ecran, delai }) {
    const visibles = (s) =>
        [...document.querySelectorAll(s)].filter(
            (e) => e.getBoundingClientRect().width > 0
        );
    const [bouton] = visibles(sur);
    if (!bouton || bouton.disabled)
        return Promise.resolve({ erreur: `rien à toucher : ${sur}` });
    if (visibles(ecran).length)
        return Promise.resolve({
            erreur: 'l’écran de chargement est là avant le clic',
        });
    return new Promise((fin) => {
        const r = { vu: null, contenu: null, longues: [] };
        const blocages = new PerformanceObserver((l) =>
            l
                .getEntries()
                .forEach((e) => r.longues.push(Math.round(e.duration)))
        );
        blocages.observe({ entryTypes: ['longtask'] });
        // L'horloge du serveur, pour ranger ses demandes entre le clic et la fin ; la durée, elle, vient de performance.now().
        r.debut = Date.now();
        const t0 = performance.now();
        const finir = (erreur) => {
            blocages.disconnect();
            r.fin = Date.now();
            fin(erreur ? { ...r, erreur } : r);
        };
        const tour = () => {
            const ms = Math.round(performance.now() - t0);
            const la = visibles(ecran).length > 0;
            if (la) r.vu ??= ms;
            else if (r.vu !== null) {
                r.contenu = ms;
                return finir();
            }
            if (r.vu === null && ms > 15000)
                return finir('l’écran de chargement n’est jamais venu (15 s)');
            if (ms > delai)
                return finir(
                    `l’écran de chargement est encore là après ${delai / 1000} s`
                );
            requestAnimationFrame(tour);
        };
        bouton.click();
        requestAnimationFrame(tour);
    });
}

/** Toucher le premier élément visible, puis attendre ce qu'il ouvre ; un onglet passé sous « ⋯ » : l'ouvrir d'abord. */
async function aller(page, va, jusqua) {
    const cible = page.locator(va).filter({ visible: true }).first();
    const pret = await cible.waitFor({ timeout: 25000 }).then(
        () => true,
        () => false
    );
    const plus = page.locator(T('rail-more')).first();
    if (!pret && (await plus.isVisible().catch(() => false))) {
        await plus.click();
        await pause(700);
    }
    await cible.evaluate((e) => e.click(), null, { timeout: 5000 });
    await page
        .locator(jusqua)
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 25000 });
    await pause(1000);
}

/** L'import écrit jusqu'au bout : le compte d'après n'attend pas dans sa file. */
async function attendreLImport(page, compte) {
    const id = /\/xtreams\/([^/?#]+)/.exec(page.url())?.[1];
    if (!id) throw new Error(`${compte} : l’app ne l’a pas ouvert`);
    const cle = `xtream-import-status:${decodeURIComponent(id)}:series`;
    for (let i = 0; i < 120; i++) {
        const dit = await page.evaluate(
            (k) => window.electron.dbGetAppState(k),
            cle
        );
        if (dit === 'completed') return;
        await pause(250);
    }
    throw new Error(`${compte} : son import ne finit pas`);
}

async function unTour(page, base, tour, noter) {
    const compte = `mesure-${tour}`;
    await aller(page, VERS_LE_TEMOIN.va, VERS_LE_TEMOIN.jusqua);
    noter({
        ...(await page.evaluate(gesteDansLaPage, TEMOIN)),
        tour,
        ligne: TEMOIN.ligne,
    });
    for (const { va, jusqua } of VERS_LA_BOITE) await aller(page, va, jusqua);
    await page.locator('.apd-method', { hasText: 'Xtream' }).first().click();
    for (const [champ, valeur] of [
        ['title', compte],
        ['serverUrl', base],
        ['username', compte],
        ['password', 'mesure'],
    ])
        await page.locator(`${BOITE} #${champ}`).fill(valeur);
    await pause(500);
    const lu = await page.evaluate(chronometrer, {
        sur: `${BOITE} button[mat-flat-button]`,
        ecran: ECRAN,
        delai: 90000,
    });
    const serveur = await (await fetch(`${base}/mesure`)).json();
    const demandes = depuis(lu.debut, serveur.comptes[compte] ?? []);
    const dit = lu.erreur ? lu : resumer(lu, demandes);
    const etape = (ecran, contenu, plus) =>
        noter({
            ecran,
            tour,
            ligne: LIGNE,
            ...(dit.erreur ? { erreur: dit.erreur } : { contenu }),
            ...plus,
        });
    etape('chargement-compte', lu.contenu, {
        ecranVu: lu.vu,
        longues: lu.longues,
        demandes: demandes.map((d) => ({
            quoi: d.quoi,
            de: d.demande - lu.debut,
            a: d.fini && d.fini - lu.debut,
            coupee: d.coupee && d.coupee - lu.debut,
            octets: d.octets,
        })),
    });
    etape('chargement-sans-serveur', dit.sansServeur);
    etape('chargement-attente-2e-liste', dit.deuxieme);
    etape('chargement-attente-3e-liste', dit.troisieme);
    // Un compte à moitié chargé fausserait le tour d'après : le passage s'arrête là.
    if (dit.erreur) throw new Error(`tour ${tour} : ${dit.erreur}`);
    await attendreLImport(page, compte);
    await pause(3000);
}

async function mesurer(port, sortie, sansAnimations) {
    const { chromium } = require('@playwright/test');
    const base = `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}`;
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
    const noter = (r) => {
        resultat.etapes.push(r);
        console.log(JSON.stringify(r));
    };
    const image = (nom) =>
        page
            ?.screenshot({ path: sortie.replace(/\.json$/, `-${nom}.png`) })
            .catch(() => undefined);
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
        for (const tour of TOURS) {
            await unTour(page, base, tour, noter);
            await image(`tour-${tour}`);
        }
    } catch (e) {
        noter({
            ecran: 'arrêt',
            tour: 0,
            erreur: String(e.message).split('\n')[0].slice(0, 200),
        });
        await image('arret');
    }
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0.
    process.exitCode = resultat.etapes.some((e) => e.erreur) ? 1 : 0;
    const cdp = await nav.newBrowserCDPSession();
    await cdp.send('Browser.close').catch(() => undefined);
    process.exit();
}

module.exports = { LISTES, occupe, resumer };

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (
        !port ||
        !sortie ||
        !/^\d+$/.test(process.env.SPEED_PROVIDER_PORT ?? '')
    ) {
        console.error(
            'usage : SPEED_PROVIDER_PORT=<port du faux fournisseur> node measure-chargement.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    mesurer(port, sortie, option === '--sans-animations').catch((e) => {
        console.error('ERREUR', e.message);
        process.exit(1);
    });
}
