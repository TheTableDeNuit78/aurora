// La 4, 22 déc. 2026 — ce qui se montre d'abord à la mauvaise place, dans L'EXE, sur le bureau caché (le reste des tâches de la 7, série 5) :
//   ligne 24, 5-ACCUEIL-RANGEE-DEBUT-1RE-IMAGE-F7 : une rangée défilée, un favori ajouté ; elle doit être à son début dès sa première image ;
//   lignes 72 et 91, 5-GUIDE-DIRECT-PLACE-1RE-IMAGE-F7 : une chaîne ouverte, le guide sous le lecteur en ruban puis en liste, sur l'émission en cours ;
//   ligne 72, 5-DIRECT-LISTE-OUVRE-SUR-LA-CHAINE-F7 : la même chaîne, loin dans les tuiles ; la liste de gauche doit s'ouvrir sur elle.
// Le banc de ../gestes-lecture : la copie du profil branchée sur un faux fournisseur de ce PC. Rien ne part chez le vrai, sa place n'est pas prise.
//   node sonde.cjs <port de l'exe> <sortie.json> [--sans-animations]      le port du faux fournisseur : SPEED_PROVIDER_PORT
// Code 0 : tout est mesuré (« jamais » est un résultat : l'exe d'avant peut ne jamais y venir) ; 1 : un geste raté, dit.
'use strict';
const fs = require('node:fs');
const {
    connecter,
    aller,
    voir,
    pause,
    T,
    onglet,
    ACCUEIL,
} = require('../gestes-lecture/sonde.cjs');
const { gesteDansLaPage } = require('../gestes-lecture/dans-la-page.cjs');
const { placesDansLaPage } = require('./dans-la-page.cjs');
const { TEMOIN, VERS_LE_TEMOIN } = require('../gestes-temoin.cjs');

const FAVORIS = 'dashboard-favorite-vod-rail';
const RANGEE = `[data-test-id="${FAVORIS}-track"]`;
const ETOILE_ETEINTE = '[data-test-id="rail-card-fav"][aria-pressed="false"]';
const TUILE = 'app-grid-list.live-all-items-grid mat-card';
const CATEGORIE = '.category-item:not(.category-item--selected)';
const PLIE =
    '.g-collapse[aria-expanded="false"], .epg-timeline__collapse[aria-expanded="false"]';
/** La tuile touchée : loin du haut, donc loin dans la liste de gauche ; celle d'après au clic d'après. */
const LOIN = 30;

const RANG = {
    geste: 'rangee-debut',
    ligne: 24,
    nom: 'Accueil, une rangée défilée à qui on ajoute un favori',
    cadre: RANGEE,
    premiere: '[data-card-id]',
};
const RUBAN = {
    geste: 'guide-ruban',
    ligne: 91,
    nom: 'Direct, le guide en ruban d’une chaîne qu’on ouvre',
    contenu: '.epg-timeline__ribbon:not(.epg-timeline__ribbon--skeleton)',
    cadre: '.epg-timeline__ribbon:not(.epg-timeline__ribbon--skeleton)',
    cible: '.epg-timeline__playhead',
    axe: 'x',
};
const LISTE = {
    geste: 'guide-liste',
    ligne: 91,
    nom: 'Direct, le guide en liste d’une chaîne qu’on ouvre',
    contenu: '.g-list:not(.g-list--skeleton) app-epg-list-view-row',
    cadre: '.g-list:not(.g-list--skeleton)',
    cible: '[data-when="now"]',
    axe: 'y',
};
const COLONNE = {
    geste: 'colonne-chaine',
    ligne: 72,
    nom: 'Direct, la liste des chaînes ouverte sur celle qui joue',
    contenu: '.scroll-viewport-portals [data-test-id="channel-item"]',
    cadre: '.scroll-viewport-portals',
    cible: '.channel-list-item.active',
    axe: 'y',
};
const PLACES = [RANG, RUBAN, LISTE, COLONNE];

const texte = (x) => String(x.message).split('\n')[0].slice(0, 240);

/** Le guide sous le lecteur : « timeline » (le ruban) ou « list », par les Réglages, comme lui. */
async function reglerLeGuide(page, vue) {
    await aller(page, T('bar-settings'), T('settings-page-header'));
    await aller(page, T('settings-section-epg'), T(`epg-view-mode-${vue}`));
    if (
        (
            await page
                .locator(T(`epg-view-mode-${vue}`))
                .first()
                .getAttribute('class')
        ).includes('--selected')
    )
        return;
    await page
        .locator(T(`epg-view-mode-${vue}`))
        .first()
        .click();
    await page.locator(T('save-settings')).first().click({ timeout: 10000 });
    await page
        .locator(T('save-settings'))
        .first()
        .waitFor({ state: 'hidden', timeout: 10000 });
    await pause(500);
}

/** Une catégorie d'assez de chaînes : la n-ième de 60 à 2 000, ses tuiles dessinées. */
async function ouvrirUneCategorie(page, n) {
    await aller(page, onglet('live'), TUILE);
    const nom = await page.evaluate(
        ({ s, n }) => {
            const bonnes = [...document.querySelectorAll(s)].filter((e) => {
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
            bonnes[n]?.click();
            return bonnes.length;
        },
        { s: CATEGORIE, n }
    );
    if (nom <= n)
        throw new Error(`pas assez de catégories de 60 chaînes : ${nom}`);
    await page
        .waitForFunction(
            ({ s, n }) =>
                [...document.querySelectorAll(s)].filter(
                    (e) => e.getBoundingClientRect().width > 0
                ).length > n,
            { s: TUILE, n: LOIN + 1 },
            { timeout: 25000 }
        )
        .catch(() => {
            throw new Error(`moins de ${LOIN + 2} tuiles dans la catégorie`);
        });
    // Le guide de chaque tuile vue se demande : il est fini avant le geste.
    await pause(2500);
}

/** Ce que la rangée des favoris, étroite, peut défiler (px) ; 0 : pas encore de rangée. */
const resteADefiler = (page) =>
    page.evaluate(
        ({ rangee, f }) => {
            const [bloc, r] = [
                document.querySelector(`[data-test-id="${f}"]`),
                document.querySelector(rangee),
            ];
            if (!bloc || !r) return 0;
            bloc.style.width = '420px';
            return r.scrollWidth - r.clientWidth;
        },
        { rangee: RANGEE, f: FAVORIS }
    );

/**
 * Des favoris, la rangée étroite et menée à sa fin : ce que fait aurora-home-star.e2e.ts. Quatre au moins, puis jusqu'à avoir de quoi défiler : dans une
 * fenêtre basse (681 px), quatre affiches de 112 px ne laissent que 64 px (places-apres, 26 déc. 2026, 02:31).
 */
async function preparerLaRangee(page) {
    await aller(page, ACCUEIL, '.rails-page');
    const cartes = () => page.locator(`${RANGEE} [data-card-id]`).count();
    for (
        let i = 0;
        (await cartes()) < 4 || (await resteADefiler(page)) < 150;
        i++
    ) {
        if (i === 10)
            throw new Error(
                `la rangée des favoris n’a jamais de quoi défiler : ${await cartes()} cartes, ${await resteADefiler(page)} px`
            );
        await toucherUneEtoile(page);
        // Les favoris sont datés à la seconde : chacun la sienne.
        await pause(1500);
    }
    await voir(page, RANGEE);
    const defilee = await page.evaluate(
        async ({ rangee, f }) => {
            const r = document.querySelector(rangee);
            document.querySelector(`[data-test-id="${f}"]`).style.width =
                '420px';
            await new Promise((ok) => setTimeout(ok, 400));
            r.scrollLeft = r.scrollWidth;
            await new Promise((ok) => setTimeout(ok, 800));
            return r.scrollLeft;
        },
        { rangee: RANGEE, f: FAVORIS }
    );
    if (defilee < 100)
        throw new Error(`la rangée des favoris ne défile pas (${defilee})`);
}

/** Une étoile éteinte d'une AUTRE rangée que celle des favoris, repérée pour le geste. */
const marquerUneEtoile = (page) =>
    page.evaluate(
        ({ etoile, f }) => {
            document
                .querySelectorAll('[data-mesure-etoile]')
                .forEach((e) => e.removeAttribute('data-mesure-etoile'));
            const e = [...document.querySelectorAll(etoile)].find(
                (x) =>
                    !x.closest(`[data-test-id="${f}"]`) &&
                    x.getBoundingClientRect().width > 0
            );
            if (!e)
                throw new Error(
                    'aucune étoile éteinte hors de la rangée des favoris'
                );
            e.setAttribute('data-mesure-etoile', '');
        },
        { etoile: ETOILE_ETEINTE, f: FAVORIS }
    );

async function toucherUneEtoile(page) {
    await marquerUneEtoile(page);
    await page.evaluate(() =>
        document.querySelector('[data-mesure-etoile]').click()
    );
}

async function mesurer(port, sortie, sansAnimations) {
    const base = `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}`;
    const nav = await connecter(port);
    const resultat = { port, debut: new Date().toISOString(), etapes: [] };
    const noter = (r) => {
        resultat.etapes.push(r);
        console.log(JSON.stringify(r));
    };
    let page = null;
    try {
        for (let i = 0; i < 240 && !page; i++) {
            page = nav
                .contexts()[0]
                ?.pages()
                .find((p) => p.url().startsWith('file://'));
            if (!page) await pause(250);
        }
        if (!page) throw new Error('aucune page file:// de l’app');
        if (sansAnimations)
            await page.emulateMedia({ reducedMotion: 'reduce' });
        // Deuxième sûreté : une chaîne demandée ailleurs que sur ce PC arrête tout. Son adresse ne s'écrit pas.
        let dehors = 0;
        const cdp = await page.context().newCDPSession(page);
        cdp.on('Network.requestWillBeSent', (e) => {
            if (
                /\/(movie|live|series)\/[^/]+\/[^/]+\/\d+/.test(
                    e.request.url
                ) &&
                !e.request.url.startsWith(`${base}/`)
            )
                dehors++;
        });
        await cdp.send('Network.enable');
        await page.waitForFunction(
            (s) =>
                document.querySelector(s) &&
                !document.querySelector('.aurora-intro'),
            '[data-test-id="bar-brand"]',
            { timeout: 60000 }
        );
        await pause(4000);
        resultat.vue = await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        }));

        const jouer = async (tour, places, geste) => {
            if (dehors)
                throw new Error(
                    'REFUS : une chaîne est demandée hors de ce PC ; la mesure s’arrête'
                );
            const lus = await page
                .evaluate(placesDansLaPage, { ...geste, places })
                .catch((x) =>
                    places.map((p) => ({ ecran: p.geste, erreur: texte(x) }))
                );
            for (const r of lus)
                noter({
                    ...r,
                    tour,
                    ligne: places.find((p) => p.geste === r.ecran).ligne,
                });
            if (tour === 1 || lus.some((r) => r.erreur))
                await page
                    .screenshot({
                        path: sortie.replace(
                            /\.json$/,
                            `-${places[0].geste}.png`
                        ),
                    })
                    .catch(() => undefined);
            await pause(700);
        };
        // Une chaîne d'abord, pas comptée : elle charge le code de l'écran, et le panneau du guide se déplie s'il était plié.
        await ouvrirUneCategorie(page, 0);
        await page
            .locator(TUILE)
            .nth(3)
            .evaluate((e) => e.click());
        await voir(page, '.g-collapse, .epg-timeline__collapse');
        await pause(1500);
        if (await page.locator(PLIE).first().isVisible())
            await page.locator(PLIE).first().click();
        await pause(700);

        for (const tour of [1, 2]) {
            await aller(page, VERS_LE_TEMOIN.va, VERS_LE_TEMOIN.jusqua);
            noter({
                ...(await page
                    .evaluate(gesteDansLaPage, TEMOIN)
                    .catch((x) => ({ ecran: TEMOIN.geste, erreur: texte(x) }))),
                tour,
                ligne: TEMOIN.ligne,
            });
            await pause(700);
            await preparerLaRangee(page);
            await marquerUneEtoile(page);
            await jouer(tour, [RANG], { sur: '[data-mesure-etoile]' });
            await reglerLeGuide(page, 'timeline');
            await ouvrirUneCategorie(page, tour);
            await jouer(tour, [RUBAN, COLONNE], { sur: TUILE, n: LOIN });
            await reglerLeGuide(page, 'list');
            await ouvrirUneCategorie(page, tour);
            await jouer(tour, [LISTE], { sur: TUILE, n: LOIN + 1 });
        }
        resultat.serveur = await (await fetch(`${base}/mesure`)).json();
    } catch (x) {
        // Une étape perdue rend fausses celles d'après : le passage s'arrête là, et se dit raté.
        noter({ ecran: 'arrêt', tour: 0, erreur: texte(x) });
        await page
            ?.screenshot({ path: sortie.replace(/\.json$/, '-arret.png') })
            .catch(() => undefined);
    }
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0.
    process.exitCode = resultat.etapes.some((e) => e.erreur) ? 1 : 0;
    await (
        await nav.newBrowserCDPSession()
    )
        .send('Browser.close')
        .catch(() => undefined);
    process.exit();
}

module.exports = {
    PLACES,
    RANG,
    RUBAN,
    LISTE,
    COLONNE,
    TUILE,
    CATEGORIE,
    PLIE,
    FAVORIS,
    ETOILE_ETEINTE,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (
        !port ||
        !sortie ||
        !/^\d+$/.test(process.env.SPEED_PROVIDER_PORT ?? '')
    ) {
        console.error(
            'usage : SPEED_PROVIDER_PORT=<port du faux fournisseur> node sonde.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    mesurer(port, sortie, option === '--sans-animations').catch((e) => {
        console.error('ERREUR', e.message);
        process.exit(1);
    });
}
