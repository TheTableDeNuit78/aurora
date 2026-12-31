// node --test tools/aurora-speed/measure-defile.test.cjs (la 3, 23 déc. 2026, 5-PLAFOND-DIRECT-DECOUPE-F3) — sans exe ni fenêtre : ce que la sonde lit des
// images d'un défilement, et ce que sert le faux fournisseur. Ce qu'il prouve : un écart à l'arrivée d'un morceau se voit, un écart ailleurs n'y compte
// pas, une chaîne arrêtée ne passe jamais pour un bon temps ; la liste d'une chaîne glisse, et rien d'autre qu'elle n'est servi.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { resumer, pause, MORCEAUX_AU_MOINS } = require('./measure-defile.cjs');
const { resumer: departs } = require('./measure-ts.cjs');
const {
    filmAffiche,
    profilDuPassage,
    renommer,
    resumerClic,
    resumerRelectures,
} = require('./measure-premier-clic.cjs');
const {
    FLUX,
    MORCEAUX,
    SECONDES,
    listeDe,
    demande,
    servir,
} = require('./defile-serveur.cjs');
const chaine = require('./chaine-serveur.cjs');
const ts = require('./ts-serveur.cjs');
const { sortDeCePc } = require('./chaine-flux.cjs');

const ARRIVES = [3000, 9000, 15000, 21000, 27000];

/** Un défilement de 30 s à une image toutes les 5 ms ; `lentes` : l'heure d'une image en retard → son écart. */
function defilement(lentes = {}, arrives = ARRIVES) {
    const images = [];
    for (let t = 5; t <= 30000; t += 5) {
        const lente = Object.entries(lentes).find(
            ([quand, ecart]) => t > quand - ecart && t < quand
        );
        if (!lente) images.push([t, lentes[t] ?? 5]);
    }
    return { images, arrives, debut: 0, fin: 30000 };
}

test('une image en retard à l’arrivée de chaque morceau : c’est le chiffre', () => {
    const lentes = Object.fromEntries(ARRIVES.map((a) => [a + 40, 35]));
    const r = resumer(defilement(lentes));
    assert.equal(r.morceau, 35);
    assert.equal(r.calme, 5);
    assert.equal(r.rythme, 5);
    assert.equal(r.auDela25, 5);
    assert.deepEqual(r.chacun, [35, 35, 35, 35, 35]);
});

test('l’image déjà en route quand le morceau arrive compte aussi', () => {
    const lentes = Object.fromEntries(ARRIVES.map((a) => [a + 10, 30]));
    assert.equal(resumer(defilement(lentes)).morceau, 30);
});

test('un retard entre deux morceaux monte le témoin, jamais le chiffre', () => {
    const lentes = Object.fromEntries(ARRIVES.map((a) => [a - 1400, 35]));
    const r = resumer(defilement(lentes));
    assert.equal(r.morceau, 5);
    assert.equal(r.calme, 35);
});

test('un seul morceau en retard ne fait pas le milieu', () => {
    const r = resumer(defilement({ 9040: 35 }));
    assert.equal(r.morceau, 5);
    assert.deepEqual(r.chacun, [5, 35, 5, 5, 5]);
});

test('une chaîne arrêtée en route est une erreur, pas un bon temps', () => {
    const r = resumer(defilement({}, ARRIVES.slice(0, MORCEAUX_AU_MOINS - 1)));
    assert.match(r.erreur, /3 morceaux arrivés/);
    assert.equal(r.morceau, undefined);
    // Un morceau trop près d'un bout n'a pas ses deux fenêtres : il ne compte pas.
    assert.match(
        resumer(defilement({}, [100, ...ARRIVES.slice(0, 3), 29900])).erreur,
        /3 morceaux arrivés/
    );
});

// La sonde du premier clic sur Films (measure-premier-clic.cjs), bâtie sur la même charpente.
test('le premier clic : la 1re affiche, les cinq, et les images de la page vide', () => {
    const image = (t, films, cartes, cinqAffiches) => ({
        t,
        films,
        cartes,
        cinqAffiches,
    });
    const images = [
        image(8, false, false, false),
        image(60, true, false, false),
        image(100, true, false, false),
        image(140.4, true, true, false),
        image(171.6, true, true, true),
    ];
    assert.deepEqual(resumerClic(images), {
        contenu: 140,
        complet: 172,
        vides: 2,
    });
    assert.match(resumerClic(images.slice(0, 4)).erreur, /jamais cinq/);
    assert.match(resumerClic(images.slice(0, 3)).erreur, /jamais cinq/);
});

test('une liste relue : le milieu des relectures, et jamais celle que l’écran n’a pas montrée', () => {
    const tour = (sorte, image, travail, montre = true) => ({
        sorte,
        image,
        travail,
        montre,
    });
    const repos = tour('repos', 6.94, 60);
    const relues = [
        tour('titre', 84, 330),
        tour('pareille', 7.1, 62),
        tour('titre', 70, 270),
        tour('pareille', 9.3, 74),
        tour('titre', 72, 290),
    ];
    assert.deepEqual(resumerRelectures([repos, ...relues]), {
        image: 72,
        pareille: 8.2,
        repos: 6.9,
        chacune: [84, 7.1, 70, 9.3, 72],
        travail: 230,
        travailPareille: 8,
    });
    // Le nouveau nom jamais montré : la page n'a rien relu, si peu qu'elle ait travaillé ou autant qu'on veuille.
    const sourde = [...relues.slice(0, 4), tour('titre', 7, 400, false)];
    assert.match(
        resumerRelectures([repos, ...sourde]).erreur,
        /2 noms changés vus à l'écran sur 3/
    );
    const bougee = [tour('pareille', 7, 62, false), ...relues];
    assert.match(resumerRelectures([repos, ...bougee]).erreur, /rien de neuf/);
    assert.match(resumerRelectures([repos]).erreur, /0 noms changés/);
});

test('le film renommé : dans une copie de mesure seulement, et lui seul', () => {
    const { DatabaseSync } = require('node:sqlite');
    const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'premier-clic-'));
    const profil = path.join(racine, '.aurora', 'profil-mesure-speed-f2');
    const base = path.join(profil, 'databases', 'iptvnator.db');
    fs.mkdirSync(path.dirname(base), { recursive: true });
    const lire = () => {
        const db = new DatabaseSync(base);
        try {
            return db.prepare('SELECT id, title FROM content').all();
        } finally {
            db.close();
        }
    };
    try {
        const db = new DatabaseSync(base);
        db.exec(`CREATE TABLE content (id INTEGER PRIMARY KEY, title TEXT, type TEXT);
            INSERT INTO content VALUES (7, 'FR - Une série', 'series'), (8, 'FR - Le film (2020)', 'movie'), (9, 'FR - Un autre', 'movie')`);
        db.close();
        const env = { AURORA_MAIN: racine, SPEED_WINDOW: 'f2' };
        assert.equal(profilDuPassage(env), profil);
        const film = filmAffiche(profil, ['x', '7', '8', '9']);
        assert.equal(film.id, 8);
        renommer(profil, film, 'Zrelu1');
        renommer(profil, film, 'Zrelu3');
        assert.deepEqual(
            lire().map((r) => r.title),
            ['FR - Une série', 'FR - Le film (2020) Zrelu3', 'FR - Un autre']
        );
        assert.throws(
            () => renommer(profil, { id: 99, title: 'x' }, 'Zrelu1'),
            /pas renommé/
        );
        assert.throws(() => filmAffiche(profil, ['7']), /aucun film/);
        // Une copie branchée à la sauvegarde en ligne ne s'écrit jamais.
        fs.writeFileSync(path.join(profil, 'firebase-backup.json'), '{}');
        assert.throws(() => profilDuPassage(env), /REFUS/);
    } finally {
        fs.rmSync(racine, { recursive: true, force: true });
    }
});

test('la liste d’une chaîne : trois morceaux à l’ouverture, puis elle glisse', () => {
    const morceaux = (age) => listeDe(age, '12').match(/^m-.*$/gm);
    assert.deepEqual(morceaux(0), [
        'm-12-0-s000.ts',
        'm-12-1-s001.ts',
        'm-12-2-s002.ts',
    ]);
    assert.equal(morceaux(SECONDES).length, 4);
    const plusTard = listeDe(10 * SECONDES, '12');
    assert.match(plusTard, /#EXT-X-MEDIA-SEQUENCE:8\n/);
    assert.equal(plusTard.match(/^m-/gm).length, 5);
    assert.doesNotMatch(plusTard, /#EXT-X-DISCONTINUITY\n/);
});

test('le film reprend au début : la coupure est annoncée, puis comptée', () => {
    const autour = listeDe((MORCEAUX - 1) * SECONDES, '12');
    assert.match(
        autour,
        /m-12-19-s019\.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:6\.000,\nm-12-20-s000\.ts/
    );
    assert.match(autour, /#EXT-X-DISCONTINUITY-SEQUENCE:0\n/);
    const apres = listeDe((MORCEAUX + 3) * SECONDES, '12');
    assert.match(apres, /#EXT-X-MEDIA-SEQUENCE:21\n/);
    assert.match(apres, /#EXT-X-DISCONTINUITY-SEQUENCE:1\n/);
});

// 5-SONDE-TMDB-PRISE-POUR-UN-FLUX-F4 : une fiche de TMDB demandée pendant le passage le faisait refuser, « un flux est parti hors de ce PC ».
test('un flux parti : celui d’un autre serveur, jamais une fiche de TMDB', () => {
    for (const flux of [
        'http://ailleurs.test/live/a/b/12.m3u8',
        'https://ailleurs.test:8080/movie/a/b/12.mp4',
        'http://ailleurs.test/series/a/b/12.mkv',
        'http://ailleurs.test/streaming/timeshift.php?stream=12',
        'http://tmdb.org.ailleurs.test/movie/a/b/12.mp4',
    ])
        assert.equal(sortDeCePc(flux), true, flux);
    for (const autre of [
        'https://api.themoviedb.org/3/movie/550?language=fr-FR',
        'https://api.themoviedb.org/3/movie/550/images',
        'https://api.themoviedb.org/3/trending/movie/week',
        'http://127.0.0.1:3969/live/a/b/12.m3u8',
        'http://ailleurs.test/player_api.php?action=get_vod_info',
        'blob:http://ailleurs.test/live/a/b/12.m3u8',
    ])
        assert.equal(sortDeCePc(autre), false, autre);
});

test('une adresse : une liste, un morceau de ce dossier, ou rien', () => {
    assert.deepEqual(demande('/live/a/b/12.m3u8'), { liste: '12' });
    assert.deepEqual(demande('/live/a/b/m-12-7-s007.ts'), {
        morceau: path.join(FLUX, 's007.ts'),
    });
    for (const autre of [
        '/live/a/b/12.ts',
        '/live/a/b/m-12-7-..%2Ffilm.mp4',
        '/live/a/b/m-12-7-s007.ts/..',
        '/movie/a/b/12.mp4',
    ])
        assert.equal(demande(autre), null, autre);
});

test('servi pour de vrai : le compte, le programme, la liste ; le reste est refusé', async () => {
    const s = await servir(0);
    const lire = (chemin) => fetch(`http://127.0.0.1:${s.port}${chemin}`);
    try {
        const compte = await (await lire('/player_api.php')).json();
        assert.equal(compte.user_info.status, 'Active');
        const guide = await (
            await lire(
                '/player_api.php?action=get_short_epg&stream_id=12&limit=2'
            )
        ).json();
        assert.equal(guide.epg_listings.length, 2);
        const liste = await lire('/live/a/b/12.m3u8');
        assert.equal(liste.headers.get('access-control-allow-origin'), '*');
        assert.equal((await liste.text()).match(/^m-12-/gm).length, 3);
        assert.equal((await lire('/live/a/b/12.ts')).status, 404);
        // Le catalogue n'est pas servi : la copie garde le sien.
        assert.equal(
            (await lire('/player_api.php?action=get_live_streams')).status,
            503
        );
        assert.deepEqual(await (await lire('/mesure')).json(), {
            listes: 1,
            morceaux: 0,
            pannes: 1,
            inconnus: 1,
        });
    } finally {
        s.fermer();
    }
});

// 5-FAUX-FOURNISSEUR-LISTE-INSTANTANEE-F5 : rendue d'un coup, la liste cacherait ce que la page fait pendant qu'elle l'attend.
test('le banc des chaînes rend une liste au temps du vrai fournisseur, jamais d’un coup', async () => {
    const s = await chaine.servir(0);
    try {
        const debut = performance.now();
        const liste = await fetch(
            `http://127.0.0.1:${s.port}/live/a/b/12.m3u8`
        );
        const lignes = await liste.text();
        const ms = performance.now() - debut;
        assert.equal(lignes.match(/^direct-\d+\.ts$/gm).length, 6);
        assert.ok(ms >= 149, `la liste vient en ${Math.round(ms)} ms`);
    } finally {
        s.fermer();
    }
});

// 5-SONDE-CHAINE-SANS-APPUI-F5 : l'app demande la liste d'une chaîne quand la souris appuie, pas une fois relâchée ; un clic sans appui
// mesurerait plus que ce que Hugo attend, et ses plafonds tomberaient à tort.
test('le banc des chaînes les lance comme à la main, la souris appuyée 80 ms', () => {
    const { SUITE } = require('./measure-chaine.cjs');
    // Chaque geste qui lance une image, ceux à venir compris (la liste écrite à la main était restée rouge, sans que personne la joue).
    const lancent = SUITE.filter(
        (e) => e.image || e.geste === 'direct-changer-programme'
    );
    assert.ok(lancent.length >= 11, `${lancent.length} gestes`);
    assert.deepEqual(
        lancent.filter((e) => e.appui !== 80).map((e) => e.geste),
        []
    );
    // « Chaîne précédente », puis le retour, pas mesuré : la chaîne muette d'après reste la même.
    const ici = SUITE.findIndex((e) => e.geste === 'direct-chaine-precedente');
    assert.equal(SUITE[ici + 2].touche, SUITE[ici].sur);
});

// 5-CHAINES-TS-DEPART-PLAFOND-F3 : un compte qui offrirait le m3u8, ou une chaîne quittée restée ouverte, mesurerait autre chose que le départ d'un .ts.
test('une chaîne .ts : le compte n’offre qu’elle, la rafale puis le rythme vrai, et deux flux ensemble se voient', async () => {
    const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-flux-'));
    for (let n = 0; n < MORCEAUX; n++)
        fs.writeFileSync(
            path.join(dossier, `s${String(n).padStart(3, '0')}.ts`),
            Buffer.alloc(6000, 0x47)
        );
    const s = await ts.servir(0, dossier);
    const lire = (chemin, options) =>
        fetch(`http://127.0.0.1:${s.port}${chemin}`, options);
    const ouvrir = async (chaine) => {
        const coupe = new AbortController();
        const { body, headers } = await lire(`/live/a/b/${chaine}.ts`, {
            signal: coupe.signal,
        });
        assert.equal(headers.get('content-type'), 'video/mp2t');
        const flux = { octets: 0, quitter: () => coupe.abort() };
        (async () => {
            for await (const bout of body) flux.octets += bout.length;
        })().catch(() => undefined);
        return flux;
    };
    const venus = async (flux, octets) => {
        for (let i = 0; i < 250 && flux.octets < octets; i++) await pause(20);
        // De quoi voir ce qui viendrait en trop, et passer les 300 ms laissées à la chaîne quittée.
        await pause(400);
        return flux.octets;
    };
    try {
        const compte = await (await lire('/player_api.php')).json();
        assert.deepEqual(compte.user_info.allowed_output_formats, ['ts']);
        assert.equal((await lire('/live/a/b/12.m3u8')).status, 404);
        // Trois morceaux d'un coup, puis un 60e de morceau toutes les 100 ms.
        const une = await ouvrir(12);
        const lente = await venus(une, 18001);
        assert.ok(lente > 18000 && lente < 24000, `${lente} octets`);
        une.quitter();
        await lire('/mesure?rafale=20');
        const deux = await ouvrir(13);
        assert.equal(await venus(deux, 120000), 120000);
        assert.equal(s.etat.ensemble, 0);
        // La 3e s'ouvre sans que la 2e soit quittée.
        await venus(await ouvrir(14), 120000);
        assert.deepEqual(await (await lire('/mesure')).json(), {
            rafale: 20,
            flux: 3,
            listes: 1,
            ensemble: 1,
            pannes: 0,
            inconnus: 0,
        });
    } finally {
        s.fermer();
        fs.rmSync(dossier, { recursive: true, force: true });
    }
});

test('les départs des chaînes .ts : la 1re d’un côté, les suivantes de l’autre, chacune à son milieu', () => {
    const blocs = [
        { premiere: 120, suivantes: [80, 90, 300] },
        { premiere: 110, suivantes: [85, 70, 75] },
        { premiere: 400, suivantes: [82.04, 88, 79] },
    ];
    assert.deepEqual(departs(blocs), { premiere: 120, suivantes: 82 });
});

test('le banc des chaînes rend une émission passée au rythme du réseau, jamais d’un coup', async () => {
    const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'chaine-flux-'));
    const film = path.join(dossier, 'film.ts');
    fs.writeFileSync(film, Buffer.alloc(188 * 8000, 0x47));
    const debut = performance.now();
    let [premier, demi, venus] = [0, 0, 0];
    try {
        await new Promise((fini) => {
            let fermer;
            const reponse = {
                on: (_, quoi) => (fermer = quoi),
                write: (bout) => {
                    const ms = performance.now() - debut;
                    premier ||= ms;
                    venus += bout.length;
                    if (venus >= 512 * 1024) demi ||= ms;
                },
                end: () => {
                    fermer();
                    fini();
                },
            };
            chaine.verser(reponse, film);
        });
        assert.equal(venus, 188 * 8000);
        // Chez le vrai fournisseur : le premier octet à 55 ms, 512 Ko à 162.
        assert.ok(
            premier >= 54 && demi >= 161,
            `premier octet ${Math.round(premier)} ms, 512 Ko ${Math.round(demi)}`
        );
    } finally {
        fs.rmSync(dossier, { recursive: true, force: true });
    }
});
