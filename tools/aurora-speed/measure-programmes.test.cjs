// node --test tools/aurora-speed/measure-programmes.test.cjs (la 2, 24 déc. 2026) — sans exe ni fenêtre : ce que la sonde lit d'une descente de Direct, et le faux
// fournisseur qui n'a aucun programme.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {
    CATEGORIES,
    choisirLesCategories,
    AU_MOINS,
    AU_MOINS_A_L_ECRAN,
    AU_MOINS_DE_CARTES,
    DES_CATEGORIES,
    DES_CLICS,
    DESCENTES,
    dejaVues,
    lireCategorie,
    lireClic,
    lireDescente,
    resumer,
} = require('./measure-programmes.cjs');
const { tournerDansLaPage } = require('./programmes-dans-la-page.cjs');
const { servir } = require('./defile-serveur.cjs');

const PERIODE = 16;
/** `n` chaînes qui entrent toutes les 10 ms et restent `reste` ms à l'écran ; `titre(vue)` dit quand leur programme vient. */
const descente = (n, reste, titre, arret = 1e6) => ({
    suivies: Array.from({ length: n }, (_, i) => {
        const vue = 1000 + i * 10;
        return {
            cle: `c${i}`,
            vue,
            partie: vue + reste < arret ? vue + reste : null,
            titre: titre(vue),
        };
    }),
    images: [0, 16, 32, 80],
    arret,
    fin: arret + 1500,
});
const TOUTES = Array.from({ length: 100 }, (_, i) => `c${i}`);
const lire = (lu, avec = TOUTES) => lireDescente(lu, avec, PERIODE);

test('une catégorie que la copie du profil cache est dite aussitôt, et les suivantes ne sont pas cliquées', async () => {
    const demandees = [];
    const page = {
        locator: (_, { hasText }) => {
            demandees.push(hasText);
            const cachee = hasText === CATEGORIES[1];
            const ligne = {
                first: () => ligne,
                waitFor: () =>
                    cachee
                        ? Promise.reject(new Error('Timeout'))
                        : Promise.resolve(),
                evaluate: () =>
                    Promise.resolve({
                        liste: 10,
                        tuiles: Array.from({ length: 9 }, () => 20),
                    }),
            };
            return ligne;
        },
    };
    const lu = await choisirLesCategories(page, () => Promise.resolve());
    assert.match(lu.erreur, new RegExp(`« ${CATEGORIES[1]} » n’est pas dans`));
    assert.deepEqual(demandees, CATEGORIES.slice(0, 2));
    assert.equal(lu.descentes[0].programmes, 9);
});

test('le programme vient 40 ms après la chaîne : 40 ms d’attente, aucune passée sans lui', () => {
    const d = lire(descente(30, 500, (vue) => vue + 40));
    assert.deepEqual([d.attente, d.pire, d.passees, d.jamais], [40, 40, 30, 0]);
});

test('il était déjà écrit quand elle entre : zéro, jamais moins', () => {
    assert.equal(lire(descente(30, 500, (vue) => vue - 200)).attente, 0);
});

test('il ne vient pas, ou après son départ : tout son passage compte', () => {
    for (const titre of [() => null, (vue) => vue + 900]) {
        const d = lire(descente(30, 500, titre));
        assert.deepEqual([d.attente, d.pire, d.jamais], [500, 500, 30]);
    }
});

test('une chaîne sans programme sur ce PC ne compte pas ; trop peu d’autres, rien ne se juge', () => {
    const lu = descente(30, 500, (vue) => vue + 40);
    assert.equal(lire(lu, TOUTES.slice(0, AU_MOINS)).connues, AU_MOINS);
    assert.match(
        lire(lu, TOUTES.slice(0, AU_MOINS - 1)).erreur,
        /^11 chaînes avec un programme sur 30 : il en faut 12$/
    );
});

test('la liste arrêtée : le temps jusqu’au dernier programme de l’écran', () => {
    const d = lire(descente(30, 500, () => 1700, 1350));
    assert.equal(d.passees, 0);
    assert.equal(d.arret, 350);
});

test('les images perdues : un écart de trois images en perd deux', () => {
    assert.equal(lire(descente(30, 500, (vue) => vue)).perdues, 2);
});

test('le verrou lit le milieu des descentes ; une seule ratée, et rien ne se juge', () => {
    const attentes = [40, 900, 50].slice(0, DESCENTES);
    const bonnes = attentes.map((ms) =>
        lire(descente(30, 1000, (vue) => vue + ms))
    );
    assert.equal(resumer(bonnes).attente, 50);
    assert.equal(resumer(bonnes).erreur, undefined);
    assert.equal(resumer([...bonnes, { erreur: 'ratée' }]).erreur, 'ratée');
});

test('une catégorie : sa liste, puis le premier programme, la moitié et tous ; une tuile qui n’en a pas ne compte pas', () => {
    const lu = {
        liste: 41.04,
        tuiles: [90, null, 60, 70, 80, 2000, 100, null],
    };
    assert.deepEqual(lireCategorie(lu), {
        liste: 41,
        premier: 60,
        moitie: 80,
        tous: 2000,
        programmes: 6,
        tuiles: 8,
    });
});

test('une catégorie sans sa liste, ou trop peu de programmes à l’écran : rien ne se juge, et les deux autres non plus', () => {
    const tuiles = Array(AU_MOINS_A_L_ECRAN).fill(50);
    const bonne = lireCategorie({ liste: 40, tuiles });
    assert.equal(bonne.erreur, undefined);
    const sansListe = lireCategorie({ liste: null, tuiles });
    assert.match(sansListe.erreur, /n’est pas venue$/);
    const peu = lireCategorie({
        liste: 40,
        tuiles: [null, ...tuiles.slice(1)],
    });
    assert.equal(peu.erreur, '5 tuiles avec un programme sur 6 : il en faut 6');
    for (const ratee of [sansListe, peu])
        assert.equal(
            resumer([bonne, ratee, bonne], DES_CATEGORIES).erreur,
            ratee.erreur
        );
});

test('le verrou lit le milieu des trois catégories', () => {
    const de = (ms) =>
        lireCategorie({
            liste: ms,
            tuiles: Array(AU_MOINS_A_L_ECRAN).fill(ms * 2),
        });
    const lu = resumer([de(30), de(400), de(35)], DES_CATEGORIES);
    assert.deepEqual(
        [lu.liste, lu.premier, lu.moitie, lu.tous],
        [35, 70, 70, 70]
    );
    assert.equal(lu.attente, undefined);
});

/** L'Accueil en faux : `a(ms)` dit le texte d'une carte à tant de ms du clic ; une image toutes les 16 ms, chaque carte à l'écran dès le clic. */
async function tourner(t, textes) {
    let ici = 0;
    let depuis = null;
    let voir = null;
    t.mock.method(performance, 'now', () => ici);
    globalThis.requestAnimationFrame = (image) => {
        setImmediate(() => {
            ici += 16;
            image();
        });
    };
    globalThis.IntersectionObserver = function (vues) {
        voir = vues;
        return { observe: () => null, disconnect: () => null };
    };
    t.after(() => {
        delete globalThis.requestAnimationFrame;
        delete globalThis.IntersectionObserver;
    });
    const cartes = textes.map((a) => ({
        isConnected: true,
        querySelector: () => ({
            textContent: depuis === null ? '' : a(ici - depuis),
        }),
    }));
    const fleche = {
        parentElement: { querySelectorAll: () => cartes },
        click() {
            depuis = ici;
            voir(
                cartes.map((target) => ({
                    target,
                    isIntersecting: true,
                    intersectionRatio: 1,
                    time: ici,
                }))
            );
        },
    };
    return tournerDansLaPage(fleche, {
        carte: 'carte',
        titre: 'heure',
        calme: 500,
        max: 5000,
    });
}

test('la flèche de l’Accueil : un programme remplacé par celui du fournisseur n’est pas une attente ; effacé puis réécrit, si', async (t) => {
    const { avant, cartes } = await tourner(t, [
        (ms) => (ms < 400 ? '20:00' : '20:30'),
        (ms) => (ms > 100 && ms < 300 ? '' : '20:00'),
        () => '',
    ]);
    assert.equal(avant, 0);
    assert.deepEqual(cartes, [
        { vue: 0, venu: 16 },
        { vue: 0, venu: 304 },
        { vue: 0, venu: null },
    ]);
});

/** La flèche de l'Accueil : une carte arrive toutes les 100 ms ; `venu(vue, i)` dit quand son programme s'écrit. */
const clic = (n, venu, avant = 0) =>
    lireClic({
        avant,
        cartes: Array.from({ length: n }, (_, i) => {
            const vue = 100 + i * 100;
            return { vue, venu: venu(vue, i) };
        }),
    });

test('la flèche de l’Accueil : l’attente de la carte qui attend le plus, puis du clic à la dernière écrite', () => {
    // Le guide du PC, d'un coup ; puis, comme avant, une carte toutes les 200 ms ; puis écrites avant d'arriver à l'écran.
    assert.deepEqual(
        clic(4, (vue) => vue + 16),
        { attente: 16, clic: 416, cartes: 4 }
    );
    assert.deepEqual(
        clic(4, (_, i) => 120 + i * 200),
        { attente: 320, clic: 720, cartes: 4 }
    );
    assert.deepEqual(
        clic(4, () => 90),
        { attente: 0, clic: 400, cartes: 4 }
    );
});

test('la flèche de l’Accueil : une carte jamais écrite, trop peu de cartes, ou déjà là sans programme, et rien ne se juge', () => {
    const bon = clic(AU_MOINS_DE_CARTES, (vue) => vue);
    assert.equal(bon.erreur, undefined);
    const ratees = [
        [clic(4, (vue, i) => (i === 3 ? null : vue)), /1 cartes sur 4 jamais/],
        [clic(AU_MOINS_DE_CARTES - 1, (vue) => vue), /2 cartes neuves/],
        [clic(4, (vue) => vue, 2), /2 cartes déjà là/],
    ];
    for (const [ratee, dite] of ratees) {
        assert.match(ratee.erreur, dite);
        assert.equal(
            resumer([bon, ratee, bon], DES_CLICS).erreur,
            ratee.erreur
        );
    }
});

test('des chaînes déjà montrées par l’autre genre : au-delà d’une sur cinq, rien ne se juge', () => {
    const noms = ['VTM', 'EEN', 'CANVAS', 'KETNET', 'EUROSPORT 1'];
    assert.equal(dejaVues(noms, new Set(['EUROSPORT 1', 'TF1'])), '');
    assert.match(
        dejaVues(noms, new Set(['EUROSPORT 1', 'VTM'])),
        /^2 chaînes sur 5 déjà vues/
    );
});

test('le faux fournisseur sans programme n’en rend aucun, et compte qu’on lui en demande', async (t) => {
    const s = await servir(0, true);
    t.after(() => s.fermer());
    const demander = async (q) =>
        (await fetch(`http://127.0.0.1:${s.port}${q}`)).json();
    assert.equal((await demander('/mesure')).programmes, 0);
    for (const action of ['get_short_epg', 'get_simple_data_table'])
        assert.deepEqual(
            await demander(`/player_api.php?action=${action}&stream_id=5`),
            { epg_listings: [] }
        );
    assert.equal((await demander('/mesure')).programmes, 2);
});
