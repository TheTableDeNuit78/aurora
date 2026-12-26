// node --test tools/aurora-speed/measure-fiches-rouvertes.test.cjs (la 2, 24 déc. 2026, 5-FICHE-FILM-JOUE-ICI-REPRENDRE-TARD-F3) — la sonde des fiches
// rouvertes, sans aucun exe : le relevé dans une page fabriquée, le jugement, la carte de « Reprendre », et la série du faux fournisseur.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { rouvrirDansLaPage } = require('./fiches-rouvertes-dans-la-page.cjs');
const {
    GESTES,
    HABITUDES,
    PARTIES,
    PLACES,
    attenduDe,
    juger,
    jugerLente,
    jugerMuette,
    memeTitre,
    partieDe,
    rangDe,
    relancer,
    resumer,
    titreNet,
} = require('./measure-fiches-rouvertes.cjs');
const {
    DIX_SECONDES,
    FILM,
    FILM_BARRES,
    fichierDe,
    lancer,
    repondre,
    servir,
} = require('./lecteur-serveur.cjs');
const {
    API,
    IMAGES,
    PIXEL,
    brancherTmdb,
    fauxTmdb,
    numeroDuFournisseur,
} = require('./fiches-rouvertes-tmdb.cjs');

const {
    ORIGINE,
    SURVOL,
    YOUTUBE,
    annonceDansLaPage,
    brancherYoutube,
    jugerAnnonce,
    lecteurDansLeCadre,
} = require('./fiches-rouvertes-annonce.cjs');

const MARQUES = [{ nom: 'barre', sel: '.barre', lire: 'aria-valuenow' }];

/**
 * Une page où toucher la carte ouvre la fiche ; `scene` : [ms, valeur de la barre] après le clic (null : aucune barre), et les ms où la page se fige.
 * `souris` : le clic vient de la souris, 50 ms plus tard, fait à cette heure-là (null : il ne vient jamais).
 */
async function ouvrir(
    scene,
    { deja = false, sansCarte = false, souris, delai = 1500 } = {}
) {
    let fiche = deja;
    let barre = null;
    const element = (autres = {}) => ({
        isConnected: true,
        parentElement: null,
        getBoundingClientRect: () => ({ width: 10, height: 10 }),
        getAttribute: () => null,
        ...autres,
    });
    const montrer = (v, fige = 0) => {
        fiche = true;
        barre = v;
        for (const fin = performance.now() + fige; performance.now() < fin;);
    };
    const carte = element({
        click: () =>
            scene.forEach(([t, ...etape]) =>
                t ? setTimeout(montrer, t, ...etape) : montrer(...etape)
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
        document: {
            body: null,
            querySelectorAll: (s) => vus[s](),
            addEventListener: (type, entendre) =>
                souris &&
                setTimeout(() => {
                    entendre({ type, timeStamp: souris() });
                    carte.click();
                }, 50),
        },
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
            delai,
            vraiClic: souris !== undefined,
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

test('la plus longue image figée : celle de la fiche à l’écran, jamais l’attente avant elle', async () => {
    const { figee, fiche } = await ouvrir([
        [600, 12],
        [700, 41, 150],
    ]);
    assert.ok(fiche >= 590, `fiche ${fiche}`);
    assert.ok(figee >= 150 && figee < 450, `figée ${figee}`);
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

test('un clic de la souris : le temps se compte depuis lui, même entendu en retard ; jamais venu, rien n’est mesuré', async () => {
    // Fait une demi-seconde avant que la page, occupée, ne l'entende : ces 500 ms, on les attend devant l'écran.
    const r = await ouvrir([[0, 41]], {
        souris: () => performance.now() - 500,
    });
    assert.equal(r.erreur, undefined);
    assert.ok(r.fiche >= 500, `fiche ${r.fiche}`);
    assert.match(
        (await ouvrir([[0, 41]], { souris: null, delai: 100 })).erreur,
        /aucun clic/
    );
});

test('une série chez un fournisseur lent : du clic à la tête de sa fiche ; pas demandée au survol, ou cliquée trop tard, rien n’est mesuré', () => {
    const r = { fiche: 31, marques: {} };
    assert.equal(jugerLente(r, 1, 320).contenu, 31);
    for (const [rate, dit] of [
        [jugerLente(r, 0, 320), /pas été demandée au survol/],
        [jugerLente(r, 1, 620), /trop tard, 620 ms/],
        [jugerLente({ erreur: 'raté' }, 1, 320), /raté/],
    ]) {
        assert.match(rate.erreur, dit);
        assert.equal(rate.contenu, undefined);
    }
});

test('l’app relancée retrouve ce que « serie-lente » a laissé sur l’appareil, ou rien ; elle n’est prête que sur une page neuve, l’intro finie', async () => {
    const globales = ['document', 'localStorage', 'window'];
    const avant = globales.map((nom) => [nom, globalThis[nom]]);
    try {
        for (const laisse of ['[["series:1",[600,610,605]]]', null]) {
            // Des gestes plus rapides sont passés depuis.
            const appareil = new Map([[HABITUDES, '[["series:1",[20]]]']]);
            const page = (marque, intro) => ({
                documentElement: { dataset: {} },
                querySelector: (s) =>
                    (s === '.aurora-intro' ? intro : marque) || null,
            });
            const vues = [];
            let auDepart;
            globalThis.localStorage = {
                setItem: (cle, valeur) => appareil.set(cle, valeur),
                removeItem: (cle) => appareil.delete(cle),
            };
            // L'ancienne page, entière, reste là une lecture ; puis une page vide, l'intro, l'app.
            const pages = [
                page(true, false),
                page(false, false),
                page(true, true),
                page(true, false),
            ];
            globalThis.document = pages[0];
            globalThis.window = {
                location: {
                    reload() {
                        auDepart = appareil.get(HABITUDES) ?? null;
                        throw new Error('la page est partie');
                    },
                },
            };
            await relancer(
                {
                    evaluate: async (f, x) => f(x),
                    waitForFunction: async (f, x) => {
                        for (const p of pages) {
                            globalThis.document = p;
                            vues.push(Boolean(f(x)));
                            if (vues.at(-1)) return;
                        }
                        throw new Error('jamais prête');
                    },
                },
                laisse,
                0
            );
            assert.equal(auDepart, laisse);
            assert.deepEqual(vues, [false, false, false, true]);
        }
    } finally {
        for (const [nom, valeur] of avant) globalThis[nom] = valeur;
    }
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

test('la saison suivante finit avec l’image et le résumé de la 2e, jamais ceux de la 1re ; une série neuve, avec ceux de la 1re', () => {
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
    const neuve = (image, resume) =>
        juger(
            geste('serie-neuve'),
            vu({ image: [image, 9], resume: [resume, 9] })
        ).erreur;
    assert.equal(neuve(image(1), resume(1)), undefined);
    assert.match(neuve(image(2), resume(1)), /repère, image/);
    assert.match(neuve(image(1), resume(2)), /repère, resume/);
    // La souris laisse à TMDB le temps d'une réponse, jamais de deux à la suite : sinon le geste ne voit plus rien.
    const { tmdb, survol, calme } = geste('serie-neuve');
    assert.ok(survol >= 1.4 * tmdb, 'une réponse n’a pas le temps d’arriver');
    assert.ok(survol <= 1.6 * tmdb, 'deux réponses à la suite s’y cachent');
    assert.ok(calme > 2 * tmdb, 'la fiche se dit finie entre deux réponses');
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
    assert.equal(
        id,
        numeroDuFournisseur(7),
        'la recherche et le fournisseur doivent dire le même numéro'
    );
    assert.equal(
        demander(`/tv/${numeroDuFournisseur(12)}`).name,
        'Série de mesure 12',
        'la page du numéro donné doit dire son titre sans aucune recherche'
    );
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

/** `quoi` avec ces noms posés comme dans une page, puis ôtés. */
async function dansUnePage(noms, quoi) {
    const avant = Object.keys(noms).map((nom) => [
        nom,
        Object.getOwnPropertyDescriptor(globalThis, nom),
    ]);
    for (const [nom, value] of Object.entries(noms))
        Object.defineProperty(globalThis, nom, {
            value,
            configurable: true,
            writable: true,
        });
    try {
        return await quoi();
    } finally {
        for (const [nom, d] of avant)
            if (d) Object.defineProperty(globalThis, nom, d);
            else delete globalThis[nom];
    }
}

const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ORDRE = JSON.stringify({ event: 'command', func: 'playVideo', args: [] });

test('le faux lecteur de YouTube : seul avec autoplay, sinon à l’ordre, sourd avant d’être prêt, et une seule fois', async () => {
    const jouer = async (search, ordres) => {
        const dits = [];
        let entendre;
        await dansUnePage(
            {
                location: { search },
                document: { body: { style: {} } },
                parent: { postMessage: (m) => dits.push(JSON.parse(m)) },
                addEventListener: (_, f) => void (entendre = f),
            },
            async () => {
                lecteurDansLeCadre({ pret: 60, video: 10 });
                for (const ms of ordres) {
                    await attendre(ms);
                    entendre({ data: ORDRE });
                }
                await attendre(120);
            }
        );
        return dits;
    };
    const joue = { event: 'infoDelivery', info: { playerState: 1 } };
    assert.deepEqual(await jouer('?autoplay=1', []), [joue]);
    assert.deepEqual(await jouer('?enablejsapi=1', [0]), [], 'pas prêt');
    assert.deepEqual(await jouer('?enablejsapi=1', [0, 100, 0]), [joue]);
});

test('branché : la page du lecteur attend autant, chaque lecteur de la fenêtre se compte, celui du fond d’une fiche non', async () => {
    const routes = new Map();
    const page = {
        route: async (quoi, f) => void routes.set(quoi, f),
        unroute: async (quoi) => void routes.delete(quoi),
    };
    const { vu, debrancher } = await brancherYoutube(page, {
        page: 60,
        pret: 1,
        video: 1,
    });
    const demander = async (suite) => {
        let rendu;
        await routes.get(YOUTUBE)({
            request: () => ({ url: () => `${ORIGINE}/embed/x?${suite}` }),
            fulfill: async (r) => void (rendu = r),
        });
        return rendu;
    };
    const debut = performance.now();
    assert.match((await demander('autoplay=1')).body, /playVideo/);
    assert.ok(performance.now() - debut >= 55, 'répondu trop tôt');
    await demander('autoplay=1&loop=1');
    assert.equal(vu.demandees, 1);
    await debrancher();
    assert.equal(routes.size, 0);
    assert.ok(SURVOL >= 150 + 600, 'le clic partirait avant le lecteur prêt');
});

test('du clic à la vidéo de la fenêtre, jamais celle d’un autre lecteur ; un lecteur demandé deux fois est raté', async () => {
    const siens = {};
    const ouvrirAnnonce = (messages, bouton = true) => {
        let entendre;
        return dansUnePage(
            {
                document: {
                    querySelectorAll: () =>
                        bouton
                            ? [
                                  {
                                      getBoundingClientRect: () => ({
                                          width: 10,
                                      }),
                                      click: () =>
                                          messages.forEach(([ms, m]) =>
                                              setTimeout(
                                                  () => entendre?.(m),
                                                  ms
                                              )
                                          ),
                                  },
                              ]
                            : [],
                    querySelector: () => ({ contentWindow: siens }),
                },
                addEventListener: (_, f) => void (entendre = f),
                removeEventListener: () => void (entendre = null),
            },
            () =>
                annonceDansLaPage({
                    bouton: '.b',
                    origine: ORIGINE,
                    delai: 200,
                })
        );
    };
    const joue = (source, etat = 1) => ({
        origin: ORIGINE,
        source,
        data: JSON.stringify({ info: { playerState: etat } }),
    });
    const { contenu } = await ouvrirAnnonce([
        [5, joue({})],
        [10, joue(siens, 3)],
        [80, joue(siens)],
    ]);
    assert.ok(contenu >= 75 && contenu < 180, `${contenu}`);
    assert.match((await ouvrirAnnonce([[5, joue({})]])).erreur, /ne joue pas/);
    assert.match((await ouvrirAnnonce([], false)).erreur, /pas à l’écran/);

    assert.deepEqual(jugerAnnonce({ contenu: 140 }, 1, 1), {
        contenu: 140,
        demandeeAuSurvol: true,
    });
    assert.equal(jugerAnnonce({ contenu: 740 }, 0, 1).demandeeAuSurvol, false);
    const deux = jugerAnnonce({ contenu: 740 }, 1, 2);
    assert.match(deux.erreur, /2 fois/);
    assert.equal(deux.contenu, undefined);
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
    // Sa plus longue image figée, seulement toute sa saison bâtie.
    for (const [lignes, figee] of [
        [300, 38],
        [299, undefined],
    ])
        assert.equal(
            jugerMuette({ ...juste, figee: 38 }, 1, lignes, 300).figee,
            figee
        );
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
    // Les muettes jouées seules disent leur partie au juge ; chaque écran d'une partie a son plafond, le témoin est toujours dedans.
    // « serie-premiere » (la 8) : le sien vient avec sa première mesure.
    const { temoin, verrous } = require('./fiches-rouvertes-ceilings-f2.json');
    assert.deepEqual(partieDe({ MESURE_MUETTES_SEULES: '1' }), {
        nom: 'muettes',
        ecrans: [temoin.ecran, 'film-muet', 'serie-muette'],
    });
    for (const nom of Object.keys(PARTIES)) {
        const { ecrans } = partieDe({ FICHES_ROUVERTES_SUITE: nom });
        assert.equal(ecrans[0], temoin.ecran);
        for (const ecran of ecrans.slice(1))
            assert.ok(
                ecran === 'serie-premiere' ||
                    verrous.some((v) => v.ecran === ecran),
                `${nom} : ${ecran} n’a aucun plafond`
            );
    }
    assert.equal(partieDe({}), null);
    assert.throws(
        () => partieDe({ FICHES_ROUVERTES_SUITE: 'lentes' }),
        /partie inconnue/
    );
});

test('une bande-annonce seulement à la demande ; muet : la première demande de chaque fiche attend, la même redemandée répond aussitôt, puis il ne l’est plus ; lent : toutes attendent', async () => {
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
    const annonce = async (demande) => {
        await fetch(`${adresse}/mesure?${demande}`);
        const r = await fetch(
            `${adresse}/player_api.php?action=get_vod_info&vod_id=6`
        );
        return (await r.json()).info.youtube_trailer;
    };
    try {
        assert.equal(await annonce(''), undefined);
        assert.match(await annonce('annonce=1'), /^[\w-]{6,}$/);
        assert.equal(await annonce('annonce=0'), undefined);
        assert.equal(await fiche(7), false);
        await muet(300);
        assert.deepEqual(await Promise.all([fiche(7), fiche(8)]), [true, true]);
        assert.equal(await fiche(7), false);
        assert.equal((await muet(0)).tues, 2);
        assert.equal(await fiche(9), false);
        await muet(300);
        assert.equal(await fiche(7), true, 'chaque passage repart de zéro');
        await fetch(`${adresse}/mesure?muet=0&lent=300`);
        assert.deepEqual([await fiche(7), await fiche(7)], [true, true]);
        await fetch(`${adresse}/mesure?lent=0`);
        assert.equal(await fiche(7), false);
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
    assert.equal(fichierDe('/movie/u/p/7.mp4'), FILM);
    assert.equal(fichierDe('/movie/u/p/7.mp4', true), FILM_BARRES);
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
        const adresse = `http://127.0.0.1:${serveur.port}`;
        const serie = async (demande) => {
            await fetch(`${adresse}/mesure?${demande}`);
            const fiche = await fetch(
                `${adresse}/player_api.php?action=get_series_info&series_id=12`
            );
            return (await fiche.json()).info;
        };
        const avec = await serie('numero=1');
        assert.equal(avec.tmdb, numeroDuFournisseur(12));
        // Le même nom ET la même année que la page de ce numéro : l'app ne la croit qu'ainsi.
        const page = fauxTmdb()(`https://api.themoviedb.org/3/tv/${avec.tmdb}`);
        assert.deepEqual(
            [avec.name, avec.releaseDate],
            [page.name, page.first_air_date]
        );
        assert.equal(serveur.etat.serie, '12');
        const sans = await serie('numero=0');
        assert.deepEqual([sans.tmdb, sans.releaseDate], [undefined, '']);
    } finally {
        serveur.fermer();
    }
});

// La 5, 25 déc. 2026, 5-SONDE-FORMAT-IMAGE-SANS-BARRE-F5 : sans barre, le bouton du format ne change rien (l'idée 3), et la mesure du lecteur s'arrêtait.
test('le film à barres : le code de l’app y lit ses deux barres à tout moment, et lui seul est servi quand la sonde le demande', async () => {
    const os = require('node:os');
    const fs = require('node:fs');
    const path = require('node:path');
    const { measurePictureBars } = await import(
        require('node:url').pathToFileURL(
            path.resolve(
                __dirname,
                '../../libs/ui/playback/src/lib/player-controls/picture-bars.ts'
            )
        ).href
    );
    const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'film-a-barres-'));
    try {
        lancer(dossier, [...DIX_SECONDES, 'dix.mp4']);
        lancer(dossier, [
            ...['-i', 'dix.mp4', '-vf', 'fps=2,scale=960:540'],
            ...['-pix_fmt', 'rgba', '-f', 'rawvideo', 'images'],
        ]);
        const images = fs.readFileSync(path.join(dossier, 'images'));
        const taille = 960 * 540 * 4;
        assert.ok(images.length >= 18 * taille);
        for (let i = 0; (i + 1) * taille <= images.length; i++) {
            const lu = measurePictureBars({
                data: images.subarray(i * taille, (i + 1) * taille),
                width: 960,
                height: 540,
            });
            assert.ok(
                lu &&
                    Math.abs(lu.height - 138 / 1080) < 0.006 &&
                    lu.width < 0.01,
                `à ${i / 2} s : ${JSON.stringify(lu)}`
            );
        }
    } finally {
        fs.rmSync(dossier, { recursive: true, force: true });
    }
    const serveur = await servir(0);
    try {
        const adresse = `http://127.0.0.1:${serveur.port}/mesure`;
        const barres = async (demande) =>
            (await (await fetch(adresse + demande)).json()).barres;
        assert.equal(await barres(''), false);
        assert.equal(await barres('?barres=1&extension=mp4'), true);
        assert.equal(await barres('?extension=m3u8'), true);
        assert.equal(await barres('?barres=0'), false);
    } finally {
        serveur.fermer();
    }
});
