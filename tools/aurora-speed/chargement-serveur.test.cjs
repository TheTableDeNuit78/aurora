// node --test tools/aurora-speed/chargement-serveur.test.cjs (la 1, 24 déc. 2026, 5-PREMIER-CHARGEMENT-LISTES-A-LA-SUITE-F6) — sans exe ni fenêtre : ce que
// sert le faux fournisseur d'un premier chargement, et ce que la sonde lit de ses demandes. Ce qu'il prouve : le compte de la copie n'y perd jamais son
// catalogue et son nom n'en sort pas ; un trou entre deux listes se compte ; un chargement qui n'est pas celui qu'on croit n'est jamais un temps.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { TAILLES, preparer, servir } = require('./chargement-serveur.cjs');
const { LISTES, occupe, resumer } = require('./measure-chargement.cjs');

const PETIT = {
    live: { titres: 30, categories: 3 },
    vod: { titres: 40, categories: 4 },
    series: { titres: 20, categories: 2 },
};

/** Trois listes à la suite, avec ces trous ; `change` en retouche une. */
function demandes([deuxieme, troisieme], change = {}) {
    const chaines = { quoi: LISTES[0], demande: 1500, fini: 2000 };
    const films = { quoi: LISTES[1], demande: 2000 + deuxieme };
    films.fini = films.demande + 5000;
    const series = { quoi: LISTES[2], demande: films.fini + troisieme };
    series.fini = series.demande + 1000;
    return [chaines, films, series].map((d) => ({ ...d, ...change[d.quoi] }));
}
const DU_CLIC_A_LA_FIN = { debut: 1000, fin: 12000 };

test('le trou entre deux listes se compte, et ce que l’app fait attendre seule', () => {
    assert.deepEqual(resumer(DU_CLIC_A_LA_FIN, demandes([700, 1300])), {
        deuxieme: 700,
        troisieme: 1300,
        // 500 ms avant les chaînes, les deux trous, puis 2 000 ms après les séries.
        sansServeur: 11000 - 6500,
    });
});

test('le même compte, rajouté par un autre passage sur le même serveur : ses demandes ne comptent pas', () => {
    const avant = demandes([1400, 8100]).map((d) => ({
        ...d,
        demande: d.demande - 80000,
        fini: d.fini - 80000,
    }));
    const siennes = demandes([700, 1300]);
    assert.deepEqual(
        resumer(DU_CLIC_A_LA_FIN, [...avant, ...siennes]),
        resumer(DU_CLIC_A_LA_FIN, siennes)
    );
});

test('un chargement qui n’est pas celui qu’on croit est une erreur, pas un temps', () => {
    const [chaines, films, series] = demandes([700, 1300]);
    const dit = (liste, quand = DU_CLIC_A_LA_FIN) =>
        resumer(quand, liste).erreur;
    assert.match(dit([chaines, films, series, films]), /demandée 2 fois/);
    assert.match(dit([chaines, films]), /get_series : demandée 0 fois/);
    assert.match(
        dit(demandes([700, 1300], { get_vod_streams: { demande: 1900 } })),
        /deux listes à la fois/
    );
    assert.match(
        dit(demandes([700, 1300], { get_series: { fini: null } })),
        /avant la fin d’une liste/
    );
    assert.match(
        dit([chaines, films, series], { debut: 1000, fin: 9500 }),
        /avant la fin d’une liste/
    );
});

test('deux réponses en route au même moment ne comptent qu’une fois', () => {
    const deux = [
        { demande: 100, fini: 400 },
        { demande: 200, fini: 300 },
        { demande: 350, fini: 600 },
    ];
    assert.equal(occupe(deux, 0, 1000), 500);
    // Avant le clic et après la fin, rien ne compte.
    assert.equal(occupe(deux, 250, 500), 250);
    // Abandonnée par l'app : jusqu'à sa coupure, jamais jusqu'à la fin.
    assert.equal(
        occupe([{ demande: 100, fini: null, coupee: 150 }], 0, 1000),
        50
    );
});

test('un catalogue de la taille de celui de Hugo', () => {
    const { get_vod_streams: films, get_live_categories: groupes } = preparer(
        'http://127.0.0.1:3970',
        { ...PETIT, live: TAILLES.live, vod: TAILLES.vod }
    );
    const lus = JSON.parse(films);
    assert.equal(lus.length, 106174);
    assert.equal(JSON.parse(groupes).length, 365);
    assert.equal(new Set(lus.map((f) => f.category_id)).size, 142);
    assert.equal(lus[0].stream_icon.length, 80);
    const chacun = films.length / lus.length;
    assert.ok(chacun > 380 && chacun < 480, `${chacun} octets par film`);
});

test('un compte neuf reçoit ses listes au rythme dit ; celui de la copie garde les siennes', async (t) => {
    const rythme = { attente: 60, debit: 50e3 };
    const { port, fermer } = await servir(0, { tailles: PETIT, rythme });
    t.after(fermer);
    const base = `http://127.0.0.1:${port}`;
    const demander = (compte, action) =>
        fetch(
            `${base}/player_api.php?username=${compte}&password=secret${action ? `&action=${action}` : ''}`
        );

    const abonnement = await demander('vrai-nom');
    assert.equal((await abonnement.json()).user_info.auth, 1);
    for (const action of LISTES)
        assert.equal((await demander('vrai-nom', action)).status, 503);

    const debut = Date.now();
    const films = await (await demander('mesure-1', 'get_vod_streams')).json();
    const duree = Date.now() - debut;
    assert.equal(films.length, 40);
    const texte = await (await fetch(`${base}/mesure`)).text();
    const etat = JSON.parse(texte);
    const [lue, ...autres] = etat.comptes['mesure-1'];
    assert.deepEqual(autres, []);
    assert.equal(lue.quoi, 'get_vod_streams');
    const attendue = rythme.attente + (lue.octets / rythme.debit) * 1000;
    assert.ok(lue.fini - lue.demande >= attendue - 2, 'trop vite');
    assert.ok(duree >= attendue - 2, `${duree} ms, attendu ${attendue}`);
    assert.equal(lue.coupee, undefined);
    assert.equal(etat.pannes, 3);
    assert.doesNotMatch(texte, /vrai-nom|secret/);

    // Une demande que l'app abandonne dit quand, et n'est jamais finie.
    const abandon = new AbortController();
    const laissee = fetch(
        `${base}/player_api.php?username=mesure-2&password=secret&action=get_series`,
        { signal: abandon.signal }
    );
    await laissee;
    abandon.abort();
    let coupee = null;
    for (let i = 0; i < 100 && !coupee?.coupee; i++) {
        await new Promise((r) => setTimeout(r, 10));
        const lu = await (await fetch(`${base}/mesure`)).json();
        [coupee] = lu.comptes['mesure-2'];
    }
    assert.equal(coupee.fini, null);
    assert.ok(coupee.coupee >= coupee.demande);
});
