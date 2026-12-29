// La 4, 22 déc. 2026 — « Reprendre » un téléchargement en pause, sur la fiche d'un film et sur la ligne d'un épisode (ligne 57 de l'inventaire,
// 5-REPRENDRE-TELECHARGEMENT-AU-CLIC-F4), dans L'EXE, sur le bureau caché. Le banc de ../gestes-lecture : la copie du profil branchée sur ce PC.
// Et, depuis le 26 déc. 2026 (la 8, 5-PLAFOND-TELECHARGER-NEUF-F4) : « Télécharger » lui-même, puis la pause, l'ordre, « Annuler » et « Réessayer »
// de la page Téléchargements (ligne 125).
// Mesuré : du clic au bouton qui ne dit plus « Reprendre ». Le faux fournisseur est une adresse chiffrée : l'app n'a aucun nom à chercher sur le réseau,
// qui était la grosse part de l'attente. L'« avant » d'ici est donc un MINIMUM ; le plafond, lui, ne dépend pas du réseau.
//   node sonde.cjs <port de l'exe> <sortie.json> [--sans-animations]      le port du faux fournisseur : SPEED_PROVIDER_PORT
// Code 0 : tout est mesuré ; 1 : un geste raté, dit.
'use strict';
const fs = require('node:fs');
const {
    connecter,
    aller,
    voir,
    pause,
    T,
    onglet,
    icone,
    CARTE,
    ACCUEIL,
    EPISODE,
} = require('../gestes-lecture/sonde.cjs');
const { gesteDansLaPage } = require('../gestes-lecture/dans-la-page.cjs');
const { dossierDeMesure } = require('./poser-dossier.cjs');
const { TEMOIN, VERS_LE_TEMOIN } = require('../gestes-temoin.cjs');

const TELECHARGER = T('vod-download-start');
/** L'anneau du film : en pause, il porte le signe « lecture ». */
const FILM_EN_PAUSE = `[data-testid="vod-download-progress"]:has(${icone('play_arrow')})`;
const EPISODE_TELECHARGER =
    '.download-btn:not(.download-btn--completed):not(.download-btn--paused):not(.download-btn--downloading)';
const EPISODE_EN_PAUSE = '.download-btn--paused';

/** `sur` et `parti`, le même repère : le bouton « Reprendre » n'est plus là, quel que soit le mot qui le remplace, dans l'exe d'avant comme d'après. */
const SUITE = [
    {
        onglet: onglet('movies'),
        fiche: TELECHARGER,
        telecharger: TELECHARGER,
        lancer: {
            geste: 'film-dl-lancer',
            ligne: 57,
            nom: 'Fiche, télécharger un film',
        },
        anneau: {
            geste: 'film-dl-anneau',
            ligne: 57,
            nom: 'Fiche, télécharger un film, jusqu’à son anneau',
            repere: T('vod-download-progress'),
        },
        geste: 'film-dl-reprendre',
        ligne: 57,
        nom: 'Fiche, reprendre le téléchargement d’un film',
        sur: FILM_EN_PAUSE,
        parti: FILM_EN_PAUSE,
    },
    {
        onglet: onglet('series'),
        fiche: EPISODE,
        telecharger: EPISODE_TELECHARGER,
        lancer: {
            geste: 'episode-dl-lancer',
            ligne: 57,
            nom: 'Fiche, télécharger un épisode',
        },
        geste: 'episode-dl-reprendre',
        ligne: 57,
        nom: 'Fiche, reprendre le téléchargement d’un épisode',
        sur: EPISODE_EN_PAUSE,
        parti: EPISODE_EN_PAUSE,
    },
];
const ligneDe = (id) => `[data-test-id="download-queue-item-${id}"]`;
const action = (id, nom) => `${ligneDe(id)} [data-test-action="${nom}"]`;
/** Dans Téléchargements, sur la ligne du film `id` ; `etats` : ce que le moteur doit dire ensuite, l'écran ne suffit pas. */
const FILE = [
    {
        geste: 'file-dl-pause',
        nom: 'Téléchargements, mettre en pause',
        bouton: 'pause',
        effet: (id) => ({ vu: action(id, 'resume') }),
        etats: ['paused'],
    },
    {
        geste: 'file-dl-ordre',
        nom: 'Téléchargements, descendre un titre d’un rang',
        bouton: 'move-down',
        // Le premier titre de « En cours » n'est plus le même.
        effet: () => ({
            change: '[data-test-id="downloads-active-section"] .download-queue__title',
        }),
        etats: ['paused'],
    },
    {
        geste: 'file-dl-annuler',
        nom: 'Téléchargements, annuler',
        bouton: 'cancel',
        effet: (id) => ({ parti: action(id, 'cancel') }),
        etats: ['canceled'],
    },
    {
        geste: 'file-dl-reessayer',
        nom: 'Téléchargements, réessayer',
        bouton: 'retry',
        effet: (id) => ({ parti: action(id, 'retry') }),
        etats: ['queued', 'downloading'],
    },
].map((e) => ({ ligne: 125, ...e }));
const TETE = {
    gestes: [
        TEMOIN,
        ...SUITE.flatMap(({ lancer, anneau, ...e }) => [
            lancer,
            ...(anneau ? [anneau] : []),
            e,
        ]),
        ...FILE,
    ],
    titre: 'Télécharger, « Reprendre », et la file des téléchargements',
    notes: [
        'Du clic au bouton qui ne dit plus « Reprendre ». Le fournisseur est ce PC, sans nom à chercher sur le réseau : l’« avant » est un minimum.',
    ],
};

/** Pourquoi ce téléchargement ne peut pas être celui de la mesure ; vide : il l'est. L'adresse ne s'écrit pas. */
function refusDe(ligne, base) {
    if (!String(ligne.url ?? '').startsWith(`${base}/`))
        return 'REFUS : un téléchargement part hors de ce PC';
    if (
        ligne.filePath &&
        !dossierDeMesure(require('node:path').win32.dirname(ligne.filePath))
    )
        return 'REFUS : un téléchargement s’écrit hors de la copie de mesure';
    return '';
}

const liste = (page) => page.evaluate(() => window.electron.downloadsGetList());
const annuler = (page, id) =>
    page.evaluate((n) => window.electron.downloadsCancel(n), id);

/** Ce téléchargement-là, une fois dans l'un de ces états ; refusé s'il part hors de ce PC. */
async function attendreCeluiLa(page, base, id, etats) {
    for (let i = 0; i < 100; i++) {
        const ligne = (await liste(page)).find((l) => l.id === id);
        const refus = ligne && refusDe(ligne, base);
        if (refus) {
            await annuler(page, id);
            throw new Error(refus);
        }
        if (ligne && etats.includes(ligne.status)) return;
        await pause(200);
    }
    throw new Error(
        `le téléchargement n’est jamais « ${etats.join(' » ni « ')} »`
    );
}

/** DANS LA PAGE : le premier bouton offert et visible reçoit une marque, pour ne suivre que lui ; vrai s'il y en a un. */
function marquer(repere) {
    for (const e of document.querySelectorAll('[data-mesure]'))
        e.removeAttribute('data-mesure');
    const e = [...document.querySelectorAll(repere)].find(
        (x) => !x.disabled && x.getBoundingClientRect().width > 0
    );
    e?.setAttribute('data-mesure', 'telecharger');
    return !!e;
}
const MARQUE = '[data-mesure="telecharger"]:enabled';

/** DANS LA PAGE : posé avant le geste, il compte du même clic à ce repère ; `null` : jamais venu en 8 s. */
function guetter(repere) {
    window.mesureAnneau = new Promise((ok) => {
        const auClic = () => {
            const t0 = performance.now();
            const tour = () => {
                const t = performance.now() - t0;
                if (document.querySelector(repere)) ok(Math.round(t));
                else if (t > 8000) ok(null);
                else requestAnimationFrame(tour);
            };
            requestAnimationFrame(tour);
        };
        document.addEventListener('click', auClic, {
            capture: true,
            once: true,
        });
    });
}

/** Le seul téléchargement en cours, une fois qu'il est dans cet état. */
async function attendreEtat(page, base, etat) {
    for (let i = 0; i < 100; i++) {
        const ligne = (await liste(page)).find((l) =>
            ['queued', 'downloading', 'paused', 'failed'].includes(l.status)
        );
        if (ligne) {
            const refus = refusDe(ligne, base);
            if (refus) {
                await annuler(page, ligne.id);
                throw new Error(refus);
            }
            if (ligne.status === 'failed')
                throw new Error('le téléchargement a échoué');
            if (ligne.status === etat) return ligne.id;
        }
        await pause(200);
    }
    throw new Error(`le téléchargement n’est jamais « ${etat} »`);
}

/** Le geste dans la page ; sa photo au 1er tour, ou quand il rate. `verifier` : ce qui doit avoir suivi. */
async function mesurerUnGeste(page, e, tour, noter, sortie, verifier) {
    const r = await page.evaluate(gesteDansLaPage, e).catch((x) => ({
        ecran: e.geste,
        erreur: String(x.message).split('\n')[0].slice(0, 200),
    }));
    if (!r.erreur && verifier)
        await verifier().catch((x) => (r.erreur = x.message));
    noter({ ...r, tour, ligne: e.ligne });
    if (tour === 1 || r.erreur)
        await page
            .screenshot({ path: sortie.replace(/\.json$/, `-${e.geste}.png`) })
            .catch(() => undefined);
}

async function jouer(page, base, e, tour, noter, sortie) {
    await aller(page, ACCUEIL, '.rails-page');
    await aller(page, e.onglet, CARTE);
    await aller(page, CARTE, e.fiche, tour - 1);
    // Le bouton attend la fiche entière : grisé jusque-là.
    await page.waitForFunction(marquer, e.telecharger, { timeout: 25000 });
    await page.locator(MARQUE).hover({ timeout: 10000 });
    await pause(1200);
    if (e.anneau) await page.evaluate(guetter, e.anneau.repere);
    await mesurerUnGeste(
        page,
        { ...e.lancer, sur: MARQUE, parti: MARQUE },
        tour,
        noter,
        sortie
    );
    const id = await attendreEtat(page, base, 'downloading');
    if (e.anneau) {
        const ms = await page.evaluate(() => window.mesureAnneau);
        noter({
            ecran: e.anneau.geste,
            contenu: ms,
            complet: ms,
            longues: [],
            tour,
            ligne: e.anneau.ligne,
            ...(ms === null && { erreur: 'l’anneau n’est jamais venu (8 s)' }),
        });
    }
    // Quelques morceaux sur le disque : une vraie reprise, pas un départ.
    await pause(1500);
    if (
        !(await page.evaluate((n) => window.electron.downloadsPause(n), id))
            .success
    )
        throw new Error('la pause est refusée');
    await attendreEtat(page, base, 'paused');
    await voir(page, e.sur);
    // La souris sur le bouton, comme sous une vraie main : les boutons d'un épisode peuvent n'être visibles que là.
    await page.locator(e.sur).first().hover({ timeout: 10000 });
    await pause(1200);
    // Le bouton parti ne suffit pas : la reprise doit avoir eu lieu.
    await mesurerUnGeste(page, e, tour, noter, sortie, () =>
        attendreEtat(page, base, 'downloading').catch((x) => {
            throw new Error(`repris au clic, mais ${x.message}`);
        })
    );
    await annuler(page, id);
    await pause(1000);
    return id;
}

/** La page Téléchargements, le film et l'épisode de ce tour relancés l'un derrière l'autre : l'un avance, l'autre attend. */
async function laFile(page, base, [film, episode], tour, noter, sortie) {
    for (const [id, etat] of [
        [film, 'downloading'],
        [episode, 'queued'],
    ]) {
        await page.evaluate(
            async (n) =>
                window.electron.downloadsRetry(
                    n,
                    await window.electron.downloadsGetDefaultFolder()
                ),
            id
        );
        await attendreCeluiLa(page, base, id, [etat]);
    }
    await aller(page, onglet('downloads'), T('downloads-tabs'));
    await aller(page, T('downloads-tab-active'), T('downloads-panel-active'));
    for (const { bouton, effet, etats, ...e } of FILE) {
        // Le film en pause, l'épisode est parti : l'ordre ne se change qu'entre deux titres qui attendent.
        if (bouton === 'move-down') {
            await attendreCeluiLa(page, base, episode, ['downloading']);
            await page.evaluate(
                (n) => window.electron.downloadsPause(n),
                episode
            );
            await attendreCeluiLa(page, base, episode, ['paused']);
        }
        // Qui démarre passe devant ceux qui attendent (RUNNING_QUEUE_POSITION) : l'épisode est le premier des deux, seul à pouvoir descendre.
        const titre = bouton === 'move-down' ? episode : film;
        const sur = action(titre, bouton);
        await voir(page, `${sur}:enabled`);
        await page.locator(sur).first().hover({ timeout: 10000 });
        await pause(1200);
        await mesurerUnGeste(
            page,
            { ...e, sur, ...effet(titre) },
            tour,
            noter,
            sortie,
            () => attendreCeluiLa(page, base, titre, etats)
        );
    }
    for (const id of [episode, film]) await annuler(page, id);
    await pause(1000);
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
        // Avant le premier clic : rien ne s'écrira hors de la copie, et rien d'ancien ne repart.
        if (
            !dossierDeMesure(
                await page.evaluate(() =>
                    window.electron.downloadsGetDefaultFolder()
                )
            )
        )
            throw new Error(
                'REFUS : l’app téléchargerait hors de la copie de mesure'
            );
        if ((await liste(page)).length)
            throw new Error(
                'REFUS : la liste des téléchargements n’est pas vide'
            );
        for (const tour of [1, 2]) {
            await aller(page, VERS_LE_TEMOIN.va, VERS_LE_TEMOIN.jusqua);
            await mesurerUnGeste(page, TEMOIN, tour, noter, sortie);
            await pause(700);
            const titres = [];
            for (const e of SUITE)
                titres.push(await jouer(page, base, e, tour, noter, sortie));
            await laFile(page, base, titres, tour, noter, sortie);
        }
        resultat.serveur = await (await fetch(`${base}/mesure`)).json();
    } catch (x) {
        // Une étape perdue rend fausses celles d'après : le passage s'arrête là, et se dit raté.
        noter({
            ecran: 'arrêt',
            tour: 0,
            erreur: String(x.message).split('\n')[0].slice(0, 240),
        });
        await page
            ?.screenshot({ path: sortie.replace(/\.json$/, '-arret.png') })
            .catch(() => undefined);
        for (const l of (await (page && liste(page).catch(() => []))) || [])
            await annuler(page, l.id).catch(() => undefined);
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
    SUITE,
    FILE,
    TETE,
    refusDe,
    EPISODE_TELECHARGER,
    TELECHARGER,
    marquer,
    guetter,
    jouer,
    laFile,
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
