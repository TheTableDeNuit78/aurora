// node --test tools/aurora-speed/measure-fiches-rouvertes.test.cjs (la 2, 24 déc. 2026, 5-FICHE-FILM-JOUE-ICI-REPRENDRE-TARD-F3) — la sonde des fiches
// rouvertes, sans aucun exe : le relevé dans une page fabriquée, le jugement, la carte de « Reprendre », et la série du faux fournisseur.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { rouvrirDansLaPage } = require('./fiches-rouvertes-dans-la-page.cjs');
const {
    GESTES,
    PLACES,
    attenduDe,
    juger,
    jugerMuette,
    memeTitre,
    rangDe,
    resumer,
    titreNet,
} = require('./measure-fiches-rouvertes.cjs');
const { fichierDe, repondre, servir } = require('./lecteur-serveur.cjs');
const {
    API,
    IMAGES,
    PIXEL,
    brancherTmdb,
    fauxTmdb,
} = require('./fiches-rouvertes-tmdb.cjs');

const MARQUES = [{ nom: 'barre', sel: '.barre', lire: 'aria-valuenow' }];

/** Une page où toucher la carte ouvre la fiche ; `scene` : [ms, valeur de la barre] après le clic (null : aucune barre). */
async function ouvrir(scene, { deja = false, sansCarte = false } = {}) {
    let fiche = deja;
    let barre = null;
    const element = (autres = {}) => ({
        isConnected: true,
        parentElement: null,
        getBoundingClientRect: () => ({ width: 10, height: 10 }),
        getAttribute: () => null,
        ...autres,
    });
    const montrer = (v) => {
        fiche = true;
        barre = v;
    };
    const carte = element({
        click: () =>
            scene.forEach(([t, v]) =>
                t ? setTimeout(montrer, t, v) : montrer(v)
            ),
    });
    const vus = {
        '.carte': () => (sansCarte ? [] : [carte]),
        '.fiche': () => (fiche ? [element()] : []),
        '.barre': () =>
            fiche && barre !== null
                ? [element({ getAttribute: () => String(barre) })]
                : [],
    };
    const page = {
        document: { body: null, querySelectorAll: (s) => vus[s]() },
        getComputedStyle: () => ({
            visibility: 'visible',
            display: 'block',
            opacity: '1',
        }),
        requestAnimationFrame: (f) => setTimeout(f, 5),
    };
    Object.assign(globalThis, page);
    try {
        return await rouvrirDansLaPage({
            geste: 'essai',
            sur: '.carte',
            fiche: '.fiche',
            marques: MARQUES,
            calme: 200,
            delai: 1500,
        });
    } finally {
        for (const nom of Object.keys(page)) delete globalThis[nom];
    }
}

test('la bonne place dès la première image : aucun retard, aucune image fausse', async () => {
    const { barre } = (await ouvrir([[0, 41]])).marques;
    assert.deepEqual([barre.valeur, barre.tard, barre.fausses], ['41', 0, 0]);
});

test('l’ancienne place, puis la bonne : le retard se compte depuis la fiche, pas depuis le clic', async () => {
    const r = await ouvrir([
        [150, 12],
        [300, 41],
    ]);
    const { barre } = r.marques;
    assert.equal(barre.valeur, '41');
    assert.ok(r.fiche >= 140, `fiche ${r.fiche}`);
    assert.ok(barre.tard >= 100 && barre.tard < r.fiche + 150, `${barre.tard}`);
    assert.ok(barre.fausses >= 2, `${barre.fausses}`);
    assert.deepEqual(
        barre.suite.map(([, v]) => v),
        ['12', '41']
    );
});

test('aucune barre, puis la bonne : « rien » est une valeur fausse comme une autre', async () => {
    const { barre } = (
        await ouvrir([
            [0, null],
            [120, 41],
        ])
    ).marques;
    assert.deepEqual(
        barre.suite.map(([, v]) => v),
        [null, '41']
    );
    assert.ok(barre.tard >= 80 && barre.fausses >= 2, JSON.stringify(barre));
});

test('une fiche jamais venue, déjà là, ou aucune carte : rien n’est mesuré', async () => {
    assert.match((await ouvrir([])).erreur, /jamais venue/);
    assert.match(
        (await ouvrir([[0, 1]], { deja: true })).erreur,
        /déjà à l’écran/
    );
    assert.match(
        (await ouvrir([[0, 1]], { sansCarte: true })).erreur,
        /rien à toucher/
    );
});

const geste = (nom) => GESTES.find((g) => g.geste === nom);
const vu = (valeurs) => ({
    marques: Object.fromEntries(
        Object.entries(valeurs).map(([nom, [valeur, tard, suite]]) => [
            nom,
            {
                valeur,
                tard,
                fausses: tard ? 3 : 0,
                suite: suite ?? [[0, valeur]],
            },
        ])
    ),
});

test('ce que la fiche montre à la fin doit être la place laissée, sinon le geste est raté', () => {
    assert.deepEqual(attenduDe(PLACES.un), [40, 44]);
    assert.deepEqual(attenduDe(PLACES.deux), [66, 71]);
    const film = (barre, bouton = 'Reprendre') =>
        juger(
            geste('film-accueil'),
            vu({ barre: [barre, 0], bouton: [bouton, 0] })
        ).erreur;
    assert.equal(film('41'), undefined);
    assert.match(film('12'), /finit à 12/);
    assert.match(film(null), /sans rien dire : barre/);
    assert.match(film('41', null), /sans rien dire : bouton/);
    const serie = (saison) =>
        juger(
            geste('serie-grille'),
            vu({
                saison: [saison, 0],
                bouton: ['Reprendre S02E01', 0],
                barre: ['68.5%', 0],
            })
        ).erreur;
    assert.equal(serie('Saison 2'), undefined);
    assert.match(serie('Saison 1'), /attendu la 2e saison/);
});

test('la saison suivante finit avec l’image et le résumé de la 2e, jamais ceux de la 1re', () => {
    const suivante = (saison, image, resume) =>
        juger(
            geste('serie-suivante'),
            vu({ saison: [saison, 0], image: [image, 9], resume: [resume, 9] })
        ).erreur;
    const image = (s) => `https://image.tmdb.org/t/p/w300/mesure-s${s}e1.jpg`;
    const resume = (s) => `Résumé de l’épisode 1 de la saison ${s}.`;
    assert.equal(suivante('Saison 2', image(2), resume(2)), undefined);
    assert.match(suivante('Saison 1', image(2), resume(2)), /la 2e saison/);
    assert.match(suivante('Saison 2', image(1), resume(2)), /repère, image/);
    assert.match(suivante('Saison 2', image(2), resume(1)), /repère, resume/);
    assert.match(suivante('Saison 2', null, resume(2)), /sans rien dire/);
    assert.equal(
        resumer(
            vu({
                image: [
                    image(2),
                    900,
                    [
                        [0, null],
                        [900, image(2)],
                    ],
                ],
            })
        ).imageTard,
        900
    );
});

test('le faux TMDB : la série cherchée et elle seule, puis 300 épisodes à leur image et à leur résumé', () => {
    const repondre = fauxTmdb();
    const demander = (chemin) =>
        repondre(`https://api.themoviedb.org/3${chemin}`);
    const { results } = demander(
        '/search/tv?query=S%C3%A9rie%20de%20mesure%207&api_key=x'
    );
    assert.deepEqual(
        results.map((r) => r.name),
        ['Série de mesure 7']
    );
    const [{ id }] = results;
    assert.notEqual(demander('/search/tv?query=Autre').results[0].id, id);
    assert.equal(demander(`/tv/${id}`).name, 'Série de mesure 7');
    const { episodes } = demander(`/tv/${id}/season/2?language=fr-FR`);
    assert.equal(episodes.length, 300);
    assert.equal(new Set(episodes.map((e) => e.still_path)).size, 300);
    assert.match(episodes[0].overview, /de la saison 2\.$/);
    assert.match(
        `https://image.tmdb.org/t/p/w300${episodes[0].still_path}`,
        IMAGES
    );
    assert.doesNotMatch('https://image.tmdb.org/t/p/w342/affiche.jpg', IMAGES);
    assert.equal(demander('/trending/tv/week'), null);
});

test('branché dans la page : chaque réponse attend autant, les saisons se comptent, puis la page est rendue au vrai', async () => {
    const routes = new Map();
    const page = {
        route: async (quoi, f) => void routes.set(quoi, f),
        unroute: async (quoi, f) =>
            void (routes.get(quoi) === f && routes.delete(quoi)),
    };
    const tmdb = await brancherTmdb(page, 60, 200);
    const demander = async (quoi, adresse) => {
        let rendu;
        await routes.get(quoi)({
            request: () => ({ url: () => adresse }),
            fulfill: async (r) => void (rendu = r),
        });
        return rendu;
    };
    const debut = performance.now();
    const saison = demander(API, 'https://api.themoviedb.org/3/tv/9/season/1');
    assert.deepEqual([tmdb.demandees, tmdb.rendues], [[1], []]);
    const attendue = tmdb.rendue(1);
    // Chronométrée sur la réponse même : `rendue` ne regarde que toutes les 50 ms, et une réponse immédiate y passait pour une réponse retardée.
    const { json } = await saison;
    assert.ok(performance.now() - debut >= 55, 'répondu trop tôt');
    assert.equal(json.season_number, 1);
    await attendue;
    const autre = await demander(API, 'https://api.themoviedb.org/3/person/9');
    assert.equal(autre.status, 404);
    assert.equal((await demander(IMAGES, 'x')).body, PIXEL);
    await assert.rejects(tmdb.rendue(2), /la saison 2 : éteint/);
    await tmdb.debrancher();
    assert.equal(routes.size, 0);
});

test('un nombre par repère pour le juge des plafonds, et le pire ; un geste raté n’en a aucun', () => {
    const r = resumer(
        vu({
            saison: ['Saison 2', 60],
            bouton: ['Reprendre', 0],
            barre: ['41%', 330],
        })
    );
    assert.deepEqual(
        [r.saisonTard, r.boutonTard, r.barreTard, r.contenu, r.fausses],
        [60, 0, 330, 330, 3]
    );
    const lu = resumer(
        vu({
            saison: [
                'Saison 2',
                70,
                [
                    [0, null],
                    [59, 'Saison 1'],
                    [70, 'Saison 2'],
                ],
            ],
            bouton: [
                'Reprendre',
                9,
                [
                    [0, 'Lire'],
                    [9, 'Reprendre'],
                ],
            ],
            barre: [
                '41%',
                330,
                [
                    [0, null],
                    [330, '41%'],
                ],
            ],
        })
    );
    assert.deepEqual(
        [lu.saisonTrompeur, lu.boutonTrompeur, lu.barreTrompeur],
        [11, 9, 0],
        'pas encore dessiné, un repère ne trompe personne'
    );
    assert.equal(
        resumer({ ...vu({ barre: ['41', 5] }), erreur: 'raté' }).contenu,
        undefined
    );
});

test('un fournisseur muet : du clic à la fiche entière ; une fiche déjà là, jamais grise ou restée grise est ratée', () => {
    const grise = (...suite) => {
        const [tard, valeur] = suite.at(-1);
        return { fiche: 30, marques: { grise: { valeur, tard, suite } } };
    };
    const juste = grise([0, 'hero-pending-chip'], [1590, null]);
    assert.equal(jugerMuette(juste, 1).contenu, 1620);
    for (const [r, tues, raison] of [
        [juste, 0, /déjà demandée/],
        [grise([0, null]), 1, /jamais été grise/],
        [grise([0, 'hero-pending-chip']), 1, /restée grise/],
        [{ erreur: 'la fiche n’est jamais venue' }, 1, /jamais venue/],
    ]) {
        const lu = jugerMuette(r, tues);
        assert.match(lu.erreur, raison);
        assert.equal(lu.contenu, undefined);
    }
});

test('muet : la première demande de chaque fiche attend, la même redemandée répond aussitôt, puis il ne l’est plus', async () => {
    const serveur = await servir(0);
    const adresse = `http://127.0.0.1:${serveur.port}`;
    const fiche = async (id) => {
        const debut = performance.now();
        const r = await fetch(
            `${adresse}/player_api.php?action=get_vod_info&vod_id=${id}`
        );
        const { info } = await r.json();
        assert.equal(info.name, `Film de mesure ${id}`);
        return performance.now() - debut >= 290;
    };
    const muet = async (ms) =>
        (await fetch(`${adresse}/mesure?muet=${ms}`)).json();
    try {
        assert.equal(await fiche(7), false);
        await muet(300);
        assert.deepEqual(await Promise.all([fiche(7), fiche(8)]), [true, true]);
        assert.equal(await fiche(7), false);
        assert.equal((await muet(0)).tues, 2);
        assert.equal(await fiche(9), false);
        await muet(300);
        assert.equal(await fiche(7), true, 'chaque passage repart de zéro');
    } finally {
        serveur.fermer();
    }
});

test('la carte de « Reprendre » par son numéro entier, et la fiche ouverte par son titre', () => {
    const ids = [
        'recent-12-compte-2026-12-24 08:01:19',
        null,
        'fav-1-compte-0',
        'recent-1-compte-2026-12-24 08:00:02',
    ];
    assert.equal(rangDe(ids, '1'), 3);
    assert.equal(rangDe(ids, 12), 0);
    assert.equal(rangDe(ids, '2'), -1);
    assert.equal(
        titreNet('  Film de  mesure 4512 (2026) '),
        'film de mesure 4512'
    );
    assert.ok(memeTitre('Film de mesure 4512 (2026)', 'Film de mesure 4512'));
    assert.ok(!memeTitre('Film de mesure 4512', 'Film de mesure 4513'));
    assert.ok(!memeTitre(null, null));
});

test('le faux fournisseur : chaque film dit son numéro, une série a trois saisons de 300 épisodes, les autres serveurs n’en ont aucune', async () => {
    assert.equal(
        repondre('get_vod_info', '7', 'mp4').info.name,
        'Film de mesure 7'
    );
    assert.equal(repondre('get_series_info', '7', 'mp4'), null);
    assert.ok(fichierDe('/movie/u/p/7.mp4'));
    assert.equal(
        fichierDe('/series/u/p/71001.mp4'),
        fichierDe('/movie/u/p/7.mp4')
    );
    assert.equal(fichierDe('/live/u/p/7.mp4'), null);
    const serveur = await servir(0);
    try {
        const r = await fetch(
            `http://127.0.0.1:${serveur.port}/player_api.php?action=get_series_info&series_id=7`
        );
        const { info, episodes } = await r.json();
        assert.equal(info.name, 'Série de mesure 7');
        assert.equal(
            info.releaseDate,
            '',
            'une année inventée : la série jouée n’entre pas dans « Reprendre »'
        );
        assert.deepEqual(Object.keys(episodes), ['1', '2', '3']);
        const numeros = Object.values(episodes)
            .flat()
            .map((e) => e.id);
        assert.equal(numeros.length, 900);
        assert.equal(new Set(numeros).size, 900);
        assert.equal(serveur.etat.fiches, 1);
        assert.equal(serveur.etat.pannes, 0);
    } finally {
        serveur.fermer();
    }
});
