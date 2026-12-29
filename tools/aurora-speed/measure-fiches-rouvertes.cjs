// La 2, 24 déc. 2026 (5-FICHE-FILM-JOUE-ICI-REPRENDRE-TARD-F3) — un film ou un épisode joué, fermé, puis sa fiche ROUVERTE, de l'Accueil et de la grille, dans
// L'EXE, sur le bureau caché, avec la copie du profil branchée sur le faux fournisseur de ce PC (lecteur-serveur.cjs) : rien ne part chez le vrai.
// Le chiffre du verrou n'est pas l'ouverture (measure.cjs, « fiche ») : c'est le temps pendant lequel la fiche, déjà à l'écran, montre une AUTRE place que la bonne.
//   « barreTard », « boutonTard », « saisonTard »  de la 1re image de la fiche à la 1re où ce repère dit la bonne place, pour de bon ;
//   « barreTrompeur », « boutonTrompeur », « saisonTrompeur »  les ms où ce repère, DESSINÉ, dit une autre place : ce que les plafonds tiennent, à 0 ;
//   « contenu »   le plus long des trois retards ;   « fausses »   les images peintes avec un repère encore faux ou pas dessiné, au pire.
//   « figee »     la plus longue image figée, une fois la fiche à l'écran. Tenue pour « serie-muette » : ses saisons ont 300 épisodes, dont les lignes
//                 venaient toutes d'un bloc (la 6, 25 déc. 2026, 5-FICHE-SERIE-LONGUE-SAISON-D-UN-BLOC-F6). Aucune si la saison n'est pas bâtie entière.
// Le retard ne tient rien : il compte aussi le temps où la fiche n'a pas encore ses boutons (30 à 60 ms) et sa liste d'épisodes, bâtie exprès après
// elle, sous le bas de l'écran (270 à 460 ms). Il est le même avant et après ces corrections (24 déc. 2026, 10:10).
// Les corrections tenues : d613d79a78 (le film joué ici), ccae3bd99e (la série commencée, sa saison à la 1re image).
// En tête de chaque passage, une fiche JAMAIS ouverte chez un fournisseur qui se tait (5-FICHE-SURVOL-UNE-SECONDE-DE-TROP-F1) : la 1re demande de
// chaque fiche attend 1,6 s, la suivante non. « contenu » : du clic à la fiche entière, sa pastille grise partie. Ce que le plafond tient : l'app
// redemande au lieu d'attendre (ask-again-while-silent.ts). En tête, parce que l'app ne connaît pas encore ce serveur : elle attend toujours le
// même temps (UNKNOWN_SERVER_WAIT_MS) avant de redemander. MESURE_MUETTES_SEULES=1 : elles et le témoin, sans rien jouer (une demi-minute par passage).
// Puis « serie-lente » (la 3, 25 déc. 2026, 5-SERIE-SURVOLEE-FICHE-ENTIERE-TARD-F3) : un fournisseur qui met 600 ms à dire chaque série, comme le vrai.
// Trois séries survolées jusqu'au bout, puis une survolée 0,3 s et cliquée à la souris. « contenu » : du clic à la tête de sa fiche. Elle ne peut pas être
// entière à temps, l'app le sait par les trois d'avant et n'attend plus (xtream-sheets-ahead-habits.ts) ; avant, la grille restait 150 ms pour rien.
//   FICHES_ROUVERTES_SUITE=lente : ce geste, avec le témoin, et les muettes d'abord : sans elles, il ouvrirait la 1re fiche du lancement, code compris.
// Et, tout à la fin, « serie-premiere » (la 8, 25 déc. 2026, 5-SERIE-SURVOLEE-TROIS-PREMIERES-ATTENDENT-F3) : la page relancée, la 1re série survolée. L'app
// sait par le lancement d'avant que ce fournisseur est trop lent (localStorage) ; avant, elle l'avait oublié et la grille restait 150 ms de plus.
// « serie-lente » ne le verrait pas : elle en survole trois avant la sienne. Dans la même suite.
// Un geste de plus (la 4, 24 déc. 2026, 5-FICHES-SAISON-OUVERTE-AVANT-F4), « serie-suivante » : la saison 1 marquée vue, la fiche se rouvre de la grille sur
// la 2, que personne n'a encore demandée à TMDB. « imageTard » et « resumeTard » : quand sa première ligne a son image et son résumé. Le survol les demande
// (5aa9e2f2b4) ; avant, il redemandait la 1, et les lignes restaient grises le temps que TMDB réponde : une seconde ici (fiches-rouvertes-tmdb.cjs).
//   FICHES_ROUVERTES_SUITE=saison : ce geste seul, avec le témoin.
// Puis « serie-neuve » (la 6, 25 déc. 2026, 5-FICHE-SERIE-TMDB-CHERCHE-APRES-LE-FOURNISSEUR-F6) : une série JAMAIS ouverte, dont le fournisseur dit le numéro
// TMDB. « imageTard » et « resumeTard » de sa première ligne : la page de ce numéro part dès sa réponse ; avant, l'app cherchait d'abord le titre, et la
// page attendait cette recherche. TMDB met ici deux secondes à répondre, la souris reste trois : une réponse a le temps d'arriver, deux à la suite non.
//   FICHES_ROUVERTES_SUITE=neuve : les fiches jamais ouvertes seules (les deux muettes, puis ce geste), avec le témoin.
// Et, en dernier, « film-annonce » (la 2, 24 déc. 2026, 5-BANDE-ANNONCE-DES-LE-SURVOL-F3) : la souris posée sur « Bande-annonce », puis le clic.
// « contenu » : du clic à la vidéo qui joue, chez un faux YouTube aux temps fixes (fiches-rouvertes-annonce.cjs). L'app charge le lecteur dès le
// survol ; avant, rien n'était demandé avant le clic.   FICHES_ROUVERTES_SUITE=annonce : ce geste seul, avec le témoin.
// Le témoin : la page Général des Réglages (measure-lecteur.cjs), que rien de tout cela ne touche.
//   SPEED_PROVIDER_PORT=<port> node measure-fiches-rouvertes.cjs <port de l'exe> <sortie.json> [--sans-animations]
// Code 0 : mesuré ; 1 : un geste raté, dit.
'use strict';
const fs = require('node:fs');
const {
    TEMOIN,
    T,
    aller,
    connecter,
    icone,
    onglet,
    pause,
} = require('./measure-lecteur.cjs');
const {
    gesteDansLaPage,
    revelerDansLaPage,
} = require('./lecteur-dans-la-page.cjs');
const { rouvrirDansLaPage } = require('./fiches-rouvertes-dans-la-page.cjs');
const { DELAI, brancherTmdb } = require('./fiches-rouvertes-tmdb.cjs');
const {
    ORIGINE,
    SURVOL,
    annonceDansLaPage,
    brancherYoutube,
    jugerAnnonce,
} = require('./fiches-rouvertes-annonce.cjs');

const ACCUEIL = T('bar-brand');
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const LECTEUR = 'app-web-player-view video';
const FERMER = `.player-shell__actions button:has(${icone('close')})`;
const LIRE = T('vod-primary-action');
const ANNONCE = T('vod-trailer');
const FERMER_ANNONCE = T('trailer-dialog-close');
const EPISODE = T('episode-play-target');
const REPRENDRE = T('series-quick-start');
const RANGEE =
    '[data-test-id="dashboard-continue-watching-rail"] a.rail__card-link';
const SAISON = '.season-tabs__pill[aria-selected="true"]';
const AUTRE_SAISON = '.season-tabs__pill[aria-selected="false"]';
const SAISON_VUE = '[data-testid="toggle-season-watched"]';
const LIGNE = 'app-episode-item';
const FICHE = 'app-content-hero';
/** Le titre que la fiche montre : la rangée « Reprendre » ouvre par /workspace/global-recent, une adresse sans aucun numéro. */
const TITRE = `${FICHE} .details__title`;

/**
 * L'app n'écrit un titre dans l'historique qu'après 2 s d'avancée, relevée quatre fois par seconde (playback-progress-confirmation.ts) :
 * à 2 s juste, il y entre ou non, par chance, et la rangée « Reprendre » montre alors le titre d'avant.
 */
const LUE = 3.5;
/** Le film de ce PC dure 300 s : 120 s, c'est 40 % ; 200 s, 67 %. `placer` laisse passer LUE, et la fermeture un peu plus. */
const DUREE = 300;
const PLACES = { un: 120, deux: 200 };
const attenduDe = (seconde) => [
    Math.floor((seconde / DUREE) * 100),
    Math.ceil(((seconde + 12) / DUREE) * 100),
];

const FILM = [
    { nom: 'barre', sel: T('detail-progress'), lire: 'aria-valuenow' },
    { nom: 'bouton', sel: LIRE, lire: 'texte' },
];
const SERIE = [
    { nom: 'saison', sel: SAISON, lire: 'texte' },
    { nom: 'bouton', sel: REPRENDRE, lire: 'texte' },
    {
        nom: 'barre',
        sel: '.episode-item__progress i, .episode-item__inline-progress i',
        lire: 'largeur',
    },
];
const PREMIERE_LIGNE = [
    { nom: 'image', sel: `${LIGNE} .episode-item__thumb img`, lire: 'src' },
    {
        nom: 'resume',
        sel: `${LIGNE} .episode-item__description`,
        lire: 'texte',
    },
];
const SAISON_SUIVANTE = [
    { nom: 'saison', sel: SAISON, lire: 'texte' },
    ...PREMIERE_LIGNE,
];
/**
 * `place` : celle que la fiche doit montrer à la fin ; `saison` : la deuxième, où l'épisode a été joué ; `fin` : ce que d'autres repères
 * doivent dire à la fin ; `survol` : la souris reste posée sur la carte plus longtemps que TMDB ne met à répondre ;
 * `calme` : la fiche est finie quand plus rien n'y bouge depuis ce temps, plus long que deux réponses de TMDB à la suite ;
 * `tmdb` : ce que TMDB met à répondre pendant ce geste (DELAI sinon).
 */
const GESTES = [
    { geste: 'film-accueil', marques: FILM, place: PLACES.un },
    { geste: 'film-grille', marques: FILM, place: PLACES.deux },
    { geste: 'serie-accueil', marques: SERIE, place: PLACES.un, saison: /2/ },
    { geste: 'serie-grille', marques: SERIE, place: PLACES.deux, saison: /2/ },
    {
        geste: 'serie-suivante',
        marques: SAISON_SUIVANTE,
        saison: /2/,
        fin: { image: /\/mesure-s2e1\.jpg$/, resume: /de la saison 2\.$/ },
        survol: 2 * DELAI,
        calme: 3 * DELAI,
    },
    {
        geste: 'serie-neuve',
        marques: PREMIERE_LIGNE,
        fin: { image: /\/mesure-s1e1\.jpg$/, resume: /de la saison 1\.$/ },
        tmdb: 2 * DELAI,
        survol: 3 * DELAI,
        calme: 5 * DELAI,
    },
];

/** Le silence du vrai fournisseur, mesuré : 1 595 ms avant le premier octet, une demande sur vingt. */
const MUET = 1600;
const GRISE = [
    { nom: 'grise', sel: T('hero-pending-chip'), lire: 'data-test-id' },
];
const MUETTES = [
    { geste: 'film-muet', onglets: 'movies' },
    { geste: 'serie-muette', onglets: 'series', saison: 300 },
];
const MUETS = MUETTES.map((m) => m.geste);
/**
 * Les parties qui se jouent seules, et les écrans que chacune passe. Chaque passage le dit au juge (check-speed-locks.mjs, « partie ») : un geste
 * qu'on n'a pas demandé n'est pas un geste raté ; un geste de la partie jamais venu tombe toujours (la 2, 25 déc. 2026, 5-FICHE-MUETTE-SEULE-ROUGE-FAUX-F2).
 */
const PARTIES = {
    muettes: MUETS,
    lente: [...MUETS, 'serie-lente', 'serie-premiere'],
    saison: ['serie-suivante'],
    neuve: [...MUETS, 'serie-neuve'],
    annonce: ['film-annonce'],
};

/** La partie demandée par ces variables ; null : la mesure entière. */
function partieDe(env) {
    const nom =
        env.MESURE_MUETTES_SEULES === '1'
            ? 'muettes'
            : env.FICHES_ROUVERTES_SUITE;
    if (!nom) return null;
    if (!Object.hasOwn(PARTIES, nom))
        throw new Error(
            `partie inconnue : « ${nom} » (${Object.keys(PARTIES).join(', ')})`
        );
    return { nom, ecrans: [TEMOIN.geste, ...PARTIES[nom]] };
}

/**
 * `tues` : les demandes de cette fiche que le faux fournisseur a laissées sans réponse. Aucune : elle était déjà là, rien n'est mesuré.
 * `lignes` : celles que la fiche a bâties à la fin, pour `saison` épisodes. Moins, et son image figée ne dirait rien : elle ne compte pas.
 */
function jugerMuette(r, tues, lignes = 0, saison = 0) {
    if (r.erreur) return r;
    const { suite, valeur, tard } = r.marques.grise;
    const erreur = !tues
        ? 'le fournisseur ne s’est pas tu : la fiche était déjà demandée'
        : suite[0][1] === null
          ? 'la fiche n’a jamais été grise'
          : valeur !== null
            ? 'la fiche est restée grise'
            : null;
    return erreur
        ? { ...r, erreur }
        : {
              ...r,
              contenu: r.fiche + tard,
              lignes,
              figee: lignes < saison ? undefined : r.figee,
          };
}

/** Ce que le vrai fournisseur met à dire une série, demandé sans l'app : 603 ms au milieu, 587 au plus vite (25 déc. 2026). */
const LENT = 600;
/** Survolées jusqu'à leur fiche entière : en dessous de trois, l'app attend encore 150 ms. Les autres gestes prennent les huit premières. */
const CONNUES = [8, 9, 10];
/** Celle de « serie-lente », puis celle de « serie-premiere » : aucun autre geste ne les survole. */
const [LENTE, PREMIERE] = [11, 12];
/** Où l'app garde, d'un lancement à l'autre, le temps que met chaque compte à dire une fiche (xtream-sheets-ahead-habits.ts). */
const HABITUDES = 'aurora-sheets-ahead-habits';
const SURVOL_LONG = 1400;
/** Plus que les 150 ms d'où part la demande, bien moins que les 600 où la fiche redeviendrait attendue. */
const SURVOL_COURT = 300;
/** Au-delà de 600 (150 avant la demande, puis 450), l'app attend la fiche, à raison : un PC chargé donnerait un rouge faux. */
const SURVOL_MAX = 500;

/**
 * `demandees` : les fiches demandées entre l'arrivée de la souris et le clic. Aucune : rien n'était à attendre, et rien n'est mesuré.
 * `survol` : les ms entre l'arrivée de la souris et le clic.
 */
function jugerLente(r, demandees, survol) {
    if (r.erreur) return r;
    if (!demandees)
        return { ...r, erreur: 'la série n’a pas été demandée au survol' };
    if (survol > SURVOL_MAX)
        return {
            ...r,
            erreur: `cliquée trop tard, ${survol} ms après l’arrivée de la souris : l’app attendrait sa fiche, à raison`,
        };
    return { ...r, contenu: r.fiche };
}

/** Ce que la fiche montre à la fin doit être la place laissée : sinon la mesure compare deux choses fausses. */
function juger(g, r) {
    if (r.erreur) return r;
    const montre = (nom) => r.marques[nom]?.valeur ?? null;
    const manque = g.marques.find((m) => montre(m.nom) === null);
    if (manque)
        return {
            ...r,
            erreur: `la fiche finit sans rien dire : ${manque.nom}`,
        };
    if (g.place !== undefined) {
        const [min, max] = attenduDe(g.place);
        const barre = Number.parseFloat(montre('barre'));
        if (!(barre >= min && barre <= max))
            return {
                ...r,
                erreur: `la fiche finit à ${montre('barre')}, attendu de ${min} à ${max} %`,
            };
    }
    if (g.saison && !g.saison.test(montre('saison')))
        return {
            ...r,
            erreur: `la fiche finit sur « ${montre('saison')} », attendu la 2e saison`,
        };
    const faux = Object.entries(g.fin ?? {}).find(
        ([nom, attendu]) => !attendu.test(montre(nom))
    );
    if (faux)
        return {
            ...r,
            erreur: `la fiche finit avec un autre repère, ${faux[0]} : « ${montre(faux[0])} »`,
        };
    return r;
}

/** Les ms où le repère, dessiné, dit une autre place que la dernière. Pas encore dessiné (null), il ne trompe personne. */
const trompeur = (suite) =>
    suite
        .slice(0, -1)
        .reduce(
            (somme, [t, valeur], i) =>
                valeur === null ? somme : somme + suite[i + 1][0] - t,
            0
        );

/** Ce que le juge des plafonds lit (check-speed-locks.mjs) : un nombre par repère, et le pire. Un geste raté n'en a aucun. */
function resumer(r) {
    if (r.erreur) return r;
    const marques = Object.entries(r.marques);
    return {
        ...r,
        ...Object.fromEntries(
            marques.flatMap(([nom, m]) => [
                [`${nom}Tard`, m.tard],
                [`${nom}Trompeur`, trompeur(m.suite)],
            ])
        ),
        contenu: Math.max(...marques.map(([, m]) => m.tard)),
        fausses: Math.max(...marques.map(([, m]) => m.fausses)),
    };
}

/** Le même titre, avec ou sans son année : la grille et la rangée ne l'écrivent pas pareil. Jamais deux titres vides. */
const titreNet = (t) =>
    String(t ?? '')
        .replace(/\s+/g, ' ')
        .replace(/\s*\(\d{4}\)\s*$/, '')
        .trim()
        .toLowerCase();
const memeTitre = (a, b) => titreNet(a) !== '' && titreNet(a) === titreNet(b);

/** La grille et la rangée portent le même numéro, celui de la base ; la rangée : « recent-<numéro>-<compte>-<heure> ». */
const numeroDansLaRangee = (id) => /^recent-(\d+)-/.exec(id ?? '')?.[1] ?? null;
const rangDe = (ids, cle) =>
    ids.findIndex((id) => numeroDansLaRangee(id) === String(cle));

/** Le numéro de la n-ième carte visible de la grille, lu avant de l'ouvrir. */
async function numeroDeLaGrille(page, n) {
    const cle = await page.evaluate(
        ({ s, n }) =>
            [...document.querySelectorAll(s)].filter(
                (e) => e.getBoundingClientRect().width > 0
            )[n]?.dataset.catalogFocusKey ?? null,
        { s: CARTE, n }
    );
    if (!cle) throw new Error('la carte de la grille ne dit pas son numéro');
    return cle;
}

/** La place de ce titre dans la rangée « Reprendre », attendue 5 s : 0, le dernier joué est devant. */
async function dansLaRangee(page, cle) {
    await page
        .locator(RANGEE)
        .first()
        .waitFor({ state: 'visible', timeout: 25000 });
    let ids = [];
    for (let i = 0; i < 25; i++) {
        ids = await page.evaluate(
            (s) =>
                [...document.querySelectorAll(s)]
                    .filter((e) => e.getBoundingClientRect().width > 0)
                    .map(
                        (e) =>
                            e.closest('[data-card-id]')?.dataset.cardId ?? null
                    ),
            RANGEE
        );
        const rang = rangDe(ids, cle);
        if (rang >= 0) return rang;
        await pause(200);
    }
    throw new Error(
        `le titre joué (${cle}) n’est pas dans « Reprendre » après 5 s : ${ids.map(numeroDansLaRangee).join(', ')}`
    );
}

const titreDe = (page) =>
    page.evaluate(
        (s) =>
            [...document.querySelectorAll(s)].find(
                (e) => e.getBoundingClientRect().width > 0
            )?.textContent ?? null,
        TITRE
    );

/** Le titre une fois calme : le même à deux lectures de suite. */
async function titreCalme(page) {
    let avant = null;
    for (let i = 0; i < 20; i++) {
        const t = await titreDe(page);
        if (t && t === avant) return t;
        avant = t;
        await pause(400);
    }
    throw new Error('la fiche ne dit pas son titre');
}

/** La vidéo amenée à cette seconde, puis LUE secondes de lecture : la place que l'app garde. */
async function placer(page, seconde) {
    await page
        .waitForFunction(
            ({ s, a, lue }) => {
                const v = document.querySelector(s);
                if (!v || v.readyState < 2 || v.seeking) return false;
                if (v.currentTime < a) v.currentTime = a;
                return v.currentTime > a + lue;
            },
            { s: LECTEUR, a: seconde, lue: LUE },
            { timeout: 25000, polling: 250 }
        )
        .catch(() => {
            throw new Error(`la vidéo n’avance pas après ${seconde} s`);
        });
}

async function fermer(page) {
    if (!(await page.evaluate(revelerDansLaPage))) await pause(150);
    await pause(350);
    await page.evaluate((s) => {
        const e = [...document.querySelectorAll(s)].find(
            (x) => x.getBoundingClientRect().width > 0
        );
        if (!e) throw new Error('pas de bouton pour fermer le lecteur');
        e.click();
    }, FERMER);
    await page
        .waitForFunction((s) => !document.querySelector(s), LECTEUR, {
            timeout: 15000,
        })
        .catch(() => {
            throw new Error('le lecteur ne se ferme pas');
        });
    await pause(1000);
}

const fournisseur = async (demande) =>
    (
        await fetch(
            `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}/mesure?${demande}`
        )
    ).json();

/** L'app entière, son intro finie, puis ses premiers travaux. */
async function attendreLApp(page, calme = 4000) {
    await page.waitForFunction(
        (s) =>
            !('partie' in document.documentElement.dataset) &&
            document.querySelector(s) &&
            !document.querySelector('.aurora-intro'),
        '[data-test-id="bar-brand"]',
        { timeout: 60000 }
    );
    await pause(calme);
}

const habitudesDe = (page) =>
    page.evaluate((cle) => localStorage.getItem(cle), HABITUDES);

/**
 * La page repart de zéro, comme à un lancement, et l'appareil dit `habitudes` ; null : rien, comme une app qui les oublie en fermant.
 * location.reload(), jamais page.reload() : celui-ci cherche un fichier à l'adresse de la route (renderer-reload-fallback.ts rattrape l'autre).
 */
async function relancer(page, habitudes, calme) {
    await page.evaluate(
        ({ cle, valeur }) => {
            if (valeur === null) localStorage.removeItem(cle);
            else localStorage.setItem(cle, valeur);
            // La page qui s'en va est encore là un instant : elle ne compte pas pour la neuve.
            document.documentElement.dataset.partie = '';
        },
        { cle: HABITUDES, valeur: habitudes }
    );
    // Elle s'en va pendant la demande : ce n'est pas une erreur.
    await page.evaluate(() => window.location.reload()).catch(() => undefined);
    await attendreLApp(page, calme);
}

async function etapes(page, sortie, noter, garder, suite) {
    const image = (nom) =>
        page
            .screenshot({ path: sortie.replace(/\.json$/, `-${nom}.png`) })
            .catch(() => undefined);
    const temoin = async (tour) => {
        await aller(
            page,
            T('bar-settings'),
            '[data-test-id="settings-overview-summary"]'
        );
        const r = await page.evaluate(gesteDansLaPage, TEMOIN);
        noter({ ...r, tour });
        if (r.erreur) throw new Error(`${TEMOIN.geste} : ${r.erreur}`);
    };
    /** La souris se pose sur la carte comme une vraie main (l'app lit la place au survol), puis le clic se mesure. */
    const rouvrir = async (geste, tour, sur, n, titre, dire = () => ({})) => {
        garder();
        const g = GESTES.find((x) => x.geste === geste);
        const carte = page.locator(sur).nth(n);
        await carte
            .scrollIntoViewIfNeeded({ timeout: 10000 })
            .catch(() => undefined);
        await pause(400);
        await carte.hover({ timeout: 10000 }).catch(() => undefined);
        await pause(g.survol ?? 300);
        // Lu juste avant le clic : après lui, on ne saurait plus ce que le survol avait déjà fait.
        const { attendu = titre, ...enPlus } = await dire();
        let r = await page
            .evaluate(rouvrirDansLaPage, {
                geste,
                sur,
                n,
                fiche: FICHE,
                marques: g.marques,
                calme: g.calme,
            })
            .catch((x) => ({
                ecran: geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
        if (!r.erreur) {
            const vu = await titreDe(page);
            if (!memeTitre(vu, attendu))
                r.erreur = `une autre fiche s’est ouverte : « ${titreNet(vu) || 'aucun titre'} », attendu « ${titreNet(attendu)} »`;
        }
        r = resumer(juger(g, r));
        noter({ ...r, tour, ...enPlus });
        if (tour === 1 || r.erreur) await image(geste);
        if (r.erreur) throw new Error(`${geste} : ${r.erreur}`);
    };
    /** Un clic sec sur une carte jamais touchée, la souris au coin : ni survol, ni fiche gardée. */
    const muette = async ({ geste, onglets, saison }, tour) => {
        garder();
        await aller(page, ACCUEIL, '.rails-page');
        await page.mouse.move(2, 2);
        await aller(page, onglet(onglets), CARTE);
        const { tues } = await fournisseur(`muet=${MUET}`);
        let r = await page
            .evaluate(rouvrirDansLaPage, {
                geste,
                sur: CARTE,
                n: tour + 1,
                fiche: FICHE,
                marques: GRISE,
                calme: 2 * MUET,
            })
            .catch((x) => ({
                ecran: geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
        r = jugerMuette(
            r,
            (await fournisseur('muet=0')).tues - tues,
            await page.locator(LIGNE).count(),
            saison
        );
        noter({ ...r, tour });
        if (tour === 1 || r.erreur) await image(geste);
        if (r.erreur) throw new Error(`${geste} : ${r.erreur}`);
    };
    /** Une série survolée puis cliquée à la souris, chez un fournisseur trop lent pour que sa fiche soit entière à temps. */
    const lente = async (geste, connues, n) => {
        garder();
        await aller(page, ACCUEIL, '.rails-page');
        await page.mouse.move(2, 2);
        await aller(page, onglet('series'), CARTE);
        const tmdb = await brancherTmdb(page, 0);
        await fournisseur(`lent=${LENT}`);
        const survoler = async (n, ms) => {
            // Au coin d'abord : la grille qui défile lui glisserait une autre carte dessous.
            await page.mouse.move(2, 2);
            const carte = page.locator(CARTE).nth(n);
            await carte.scrollIntoViewIfNeeded({ timeout: 10000 });
            await pause(400);
            const { fiches } = await fournisseur('');
            // Le haut de l'affiche : le bas porte ses boutons.
            const { width } = await carte.boundingBox();
            await carte.hover({
                position: { x: width / 2, y: 40 },
                timeout: 10000,
            });
            const arrivee = Date.now();
            await pause(ms);
            const vu = await fournisseur('');
            return { arrivee, demandees: vu.fiches - fiches, serie: vu.serie };
        };
        try {
            for (const connue of connues)
                if (!(await survoler(connue, SURVOL_LONG)).demandees)
                    throw new Error(
                        `${geste} : la série ${connue} n’a pas été demandée au survol, l’app n’en connaît pas trois`
                    );
            const mesure = page
                .evaluate(rouvrirDansLaPage, {
                    geste,
                    sur: CARTE,
                    n,
                    fiche: FICHE,
                    marques: [],
                    // Le temps que le fournisseur la dise : son titre prouve que c'est la bonne.
                    calme: 2 * LENT,
                    vraiClic: true,
                })
                .catch((x) => ({
                    ecran: geste,
                    erreur: String(x.message).split('\n')[0].slice(0, 200),
                }));
            const { arrivee, demandees, serie } = await survoler(
                n,
                SURVOL_COURT
            );
            await page.mouse.down();
            await page.mouse.up();
            const survol = Date.now() - arrivee;
            const r = jugerLente(await mesure, demandees, survol);
            // Lue avant le clic : une carte sous la souris a pu demander la sienne depuis.
            const attendu = `Série de mesure ${serie}`;
            const titre = await titreDe(page);
            if (!r.erreur && !memeTitre(titre, attendu))
                r.erreur = `une autre fiche s’est ouverte : « ${titreNet(titre) || 'aucun titre'} », attendu « ${attendu} »`;
            noter({ ...r, tour: 1, survol });
            await image(geste);
            if (r.erreur) throw new Error(`${geste} : ${r.erreur}`);
        } finally {
            await page.mouse.move(2, 2);
            await fournisseur('lent=0');
            await tmdb.debrancher();
        }
    };
    const jouerPuisFermer = async (bouton, seconde) => {
        garder();
        await aller(page, bouton, LECTEUR);
        await placer(page, seconde);
        await fermer(page);
        await aller(page, ACCUEIL, '.rails-page');
    };

    /** La 1re saison vue, sa fiche se rouvre sur la 2e : l'app l'a-t-elle demandée à TMDB dès le survol ? */
    const saisonSuivante = async (tour) => {
        garder();
        // Une série neuve à chaque tour : les gestes d'avant ont pris les quatre premières.
        const n = tour + 3;
        const tmdb = await brancherTmdb(page);
        try {
            await aller(page, onglet('series'), CARTE);
            await aller(page, CARTE, SAISON_VUE, n);
            const titre = await titreCalme(page);
            await tmdb.rendue(1);
            await aller(page, SAISON_VUE, `${SAISON_VUE}[aria-pressed="true"]`);
            await aller(page, onglet('series'), CARTE);
            if (tmdb.demandees.includes(2))
                throw new Error(
                    'serie-suivante : la 2e saison a été demandée à TMDB avant le survol, il n’y a plus rien à mesurer'
                );
            await rouvrir('serie-suivante', tour, CARTE, n, titre, () => ({
                demandeeAuSurvol: tmdb.demandees.includes(2),
            }));
        } finally {
            await tmdb.debrancher();
        }
    };

    /** Une série que personne n'a encore touchée, dont le fournisseur dit le numéro TMDB : sa page a-t-elle attendu la recherche du titre ? */
    const serieNeuve = async (tour) => {
        garder();
        const geste = 'serie-neuve';
        // Le geste d'avant a laissé la souris sur une carte : au retour de la grille, elle en demanderait une autre.
        await page.mouse.move(2, 2);
        await aller(page, onglet('series'), CARTE);
        const tmdb = await brancherTmdb(
            page,
            GESTES.find((g) => g.geste === geste).tmdb
        );
        await fournisseur('numero=1');
        try {
            // Les gestes d'avant ont pris les six premières séries.
            await rouvrir(geste, tour, CARTE, tour + 5, null, async () => ({
                // Jamais ouverte, elle n'a dit son titre à personne : celui de la série que le survol vient de demander au fournisseur.
                attendu: `Série de mesure ${(await fournisseur('')).serie}`,
                demandeeAuSurvol: tmdb.demandees.includes(1),
            }));
            if (!tmdb.demandees.includes(1))
                throw new Error(
                    'serie-neuve : la saison 1 n’a pas été demandée à TMDB, la fiche était déjà connue : rien n’est mesuré'
                );
        } finally {
            await fournisseur('numero=0');
            await tmdb.debrancher();
        }
    };

    /** Un film neuf, dont le fournisseur dit la bande-annonce ; TMDB n'en connaît aucune, sinon la sienne passerait devant. */
    const annonce = async (tour) => {
        garder();
        const geste = 'film-annonce';
        const tmdb = await brancherTmdb(page, 0);
        const youtube = await brancherYoutube(page);
        await fournisseur('annonce=1');
        try {
            await aller(page, onglet('movies'), CARTE);
            // Les gestes d'avant ont pris les quatre premiers films.
            await aller(page, CARTE, ANNONCE, tour + 3);
            await titreCalme(page);
            await page.locator(ANNONCE).first().hover({ timeout: 10000 });
            await pause(SURVOL);
            const auSurvol = youtube.vu.demandees;
            const r = jugerAnnonce(
                await page.evaluate(annonceDansLaPage, {
                    bouton: ANNONCE,
                    origine: ORIGINE,
                }),
                auSurvol,
                youtube.vu.demandees
            );
            noter({ ecran: geste, tour, ...r });
            if (tour === 1 || r.erreur) await image(geste);
            if (r.erreur) throw new Error(`${geste} : ${r.erreur}`);
            await page.locator(FERMER_ANNONCE).click({ timeout: 10000 });
            await page
                .locator('.trailer__frame')
                .waitFor({ state: 'detached', timeout: 10000 });
            await page.mouse.move(2, 2);
        } finally {
            await fournisseur('annonce=0');
            await youtube.debrancher();
            await tmdb.debrancher();
        }
    };

    // Un passage arrêté en route a pu le laisser muet, lent, avec une bande-annonce ou des numéros : le même sert les trois.
    await fournisseur('muet=0&lent=0&annonce=0&numero=0');
    const seules = process.env.MESURE_MUETTES_SEULES === '1';
    if (!suite || suite === 'neuve' || suite === 'lente')
        for (const tour of [1, 2]) {
            if (seules) await temoin(tour);
            for (const m of MUETTES) await muette(m, tour);
        }
    if (seules) return garder();
    // Après les muettes : elles veulent un serveur dont l'app ne connaît pas encore le temps.
    let habitudes = null;
    if (!suite || suite === 'lente') {
        await lente('serie-lente', CONNUES, LENTE);
        // Les gestes d'après trouvent un fournisseur rapide : l'app attendrait de nouveau, à raison.
        habitudes = await habitudesDe(page);
    }
    for (const tour of [1, 2]) {
        await temoin(tour);
        if (suite) continue;
        for (const [sorte, onglets, bouton] of [
            ['film', 'movies', LIRE],
            ['serie', 'series', EPISODE],
        ]) {
            // Un titre neuf à chaque tour : rejoué, le premier aurait déjà sa place.
            const n = tour - 1;
            await aller(page, ACCUEIL, '.rails-page');
            await aller(page, onglet(onglets), CARTE);
            const cle = await numeroDeLaGrille(page, n);
            await aller(page, CARTE, bouton, n);
            const titre = await titreCalme(page);
            // La 2e saison : une fiche qui ne sait rien s'ouvre sur la 1re, et la différence se voit.
            if (sorte === 'serie')
                await aller(
                    page,
                    AUTRE_SAISON,
                    '.season-tabs__pill[aria-selected="true"]:not(:first-child)'
                );
            await jouerPuisFermer(bouton, PLACES.un);
            const rang = await dansLaRangee(page, cle);
            await rouvrir(
                `${sorte}-accueil`,
                tour,
                RANGEE,
                rang,
                titre,
                () => ({ rang })
            );
            await jouerPuisFermer(
                sorte === 'film' ? LIRE : REPRENDRE,
                PLACES.deux
            );
            await aller(page, onglet(onglets), CARTE);
            await rouvrir(`${sorte}-grille`, tour, CARTE, n, titre);
        }
    }
    for (const [nom, jouer] of [
        ['saison', saisonSuivante],
        ['neuve', serieNeuve],
        ['annonce', annonce],
    ])
        if (!suite || suite === nom)
            for (const tour of [1, 2]) await jouer(tour);
    // En dernier : après elle, tout geste serait « la première fois ». Rien ne la suit : ratée, elle le dit, et le reste du passage est gardé.
    if (!suite || suite === 'lente')
        try {
            await relancer(page, habitudes);
            await lente('serie-premiere', [], PREMIERE);
        } catch (x) {
            noter({
                ecran: 'serie-premiere',
                tour: 1,
                erreur: String(x.message).split('\n')[0].slice(0, 240),
            });
        }
    garder();
}

async function mesurer(port, sortie, sansAnimations) {
    const base = `http://127.0.0.1:${process.env.SPEED_PROVIDER_PORT}/`;
    const partie = partieDe(process.env);
    const nav = await connecter(port);
    const resultat = { port, debut: new Date().toISOString(), etapes: [] };
    if (partie) resultat.partie = partie;
    const noter = (r) => {
        // Joué sans être dans la liste, son verrou serait dit « pas demandé » : la liste est à refaire.
        if (partie && !partie.ecrans.includes(r.ecran))
            throw new Error(
                `« ${r.ecran} » n’est pas dans la partie « ${partie.nom} »`
            );
        resultat.etapes.push(r);
        console.log(JSON.stringify(r));
    };
    let code = 1;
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
        // Deuxième sûreté : un film demandé ailleurs que sur ce PC arrête tout. Son adresse ne s'écrit pas.
        let dehors = 0;
        const cdp = await page.context().newCDPSession(page);
        cdp.on('Network.requestWillBeSent', (e) => {
            if (
                /\/(movie|live|series)\/[^/]+\/[^/]+\/\d+\./.test(
                    e.request.url
                ) &&
                !e.request.url.startsWith(base)
            )
                dehors++;
        });
        await cdp.send('Network.enable');
        await attendreLApp(page);
        resultat.vue = await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        }));
        await etapes(
            page,
            sortie,
            noter,
            () => {
                if (dehors)
                    throw new Error(
                        'REFUS : un film est demandé hors de ce PC ; la mesure s’arrête'
                    );
            },
            process.env.FICHES_ROUVERTES_SUITE
        );
        code = 0;
    } catch (x) {
        // Une étape perdue rend fausses toutes celles d'après : le passage s'arrête là, et se dit raté.
        const erreur = String(x.message).split('\n')[0].slice(0, 240);
        resultat.etapes.push({ ecran: 'arrêt', tour: 0, erreur });
        console.error('ERREUR', erreur);
        await page
            ?.screenshot({ path: sortie.replace(/\.json$/, '-arret.png') })
            .catch(() => undefined);
    }
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0.
    process.exitCode = code;
    await (
        await nav.newBrowserCDPSession()
    )
        .send('Browser.close')
        .catch(() => undefined);
    process.exit();
}

module.exports = {
    GESTES,
    HABITUDES,
    PARTIES,
    PLACES,
    attenduDe,
    juger,
    jugerLente,
    jugerMuette,
    memeTitre,
    numeroDansLaRangee,
    partieDe,
    rangDe,
    relancer,
    resumer,
    titreNet,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (
        !port ||
        !sortie ||
        !/^\d+$/.test(process.env.SPEED_PROVIDER_PORT ?? '')
    ) {
        console.error(
            'usage : SPEED_PROVIDER_PORT=<port du faux fournisseur> node measure-fiches-rouvertes.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    mesurer(port, sortie, option === '--sans-animations').catch(async (e) => {
        console.error('ERREUR', e.message);
        process.exitCode = 1;
        // L'exe resté ouvert ferait attendre pass.sh 60 s, puis refuser le passage d'après.
        const nav = await require('@playwright/test')
            .chromium.connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => null);
        if (nav)
            await (
                await nav.newBrowserCDPSession()
            )
                .send('Browser.close')
                .catch(() => undefined);
        process.exit(1);
    });
}
