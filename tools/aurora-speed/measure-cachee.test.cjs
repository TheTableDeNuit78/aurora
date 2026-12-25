// node --test tools/aurora-speed/measure-cachee.test.cjs (window 3, 25 Dec 2026, 5-ROUVRIR-AURORA-CACHEE-F3) — the probe of an Aurora hidden, then brought
// back: what it reads out of its reopenings, and its launcher, with node in Aurora's place. The gesture itself is played in the exe (pass.sh).
'use strict';
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const {
    demanderA,
    enEtapes,
    lireReouverture,
} = require('./measure-cachee.cjs');

const geste = (fois, image) => ({
    fois,
    revenue: image - 20,
    image,
    fini: image + 100,
});

test('a pass gives the first reopening alone, then the middle of the others', () => {
    const lues = enEtapes(
        [geste(1, 900), geste(2, 300), geste(3, 340), geste(4, 310)],
        4
    );
    const ecran = 'aurora-rouverte';
    assert.deepEqual(lues, [
        { ecran, tour: 1, contenu: 900, revenue: 880, fini: 1000 },
        { ecran, tour: 2, contenu: 310, revenue: 290, fini: 410 },
    ]);
});

test('a pass cut short is an error on both steps, never a time', () => {
    const court = enEtapes([geste(1, 900), geste(2, 300)], 6);
    assert.deepEqual(
        court.map((e) => [e.tour, e.erreur, e.contenu]),
        [
            [1, '2 réouverture(s) sur 6', undefined],
            [2, '2 réouverture(s) sur 6', undefined],
        ]
    );
    // Its own reason first, even when every reopening asked for was there
    const rate = enEtapes([geste(1, 900), geste(2, 300)], 2, 'la croix');
    assert.deepEqual(
        rate.map((e) => e.erreur),
        ['la croix', 'la croix']
    );
});

test('a reopening counts from the second program, and only one that did its work', () => {
    const vue = { cachee: 500, revenue: 1250, image: 1290 };
    assert.deepEqual(lireReouverture(vue, { t0: 1000, fin: 1400, code: 0 }), {
        revenue: 250,
        image: 290,
        fini: 400,
    });
    assert.throws(
        () => lireReouverture(vue, { t0: 1000, fin: 1400, code: 1 }),
        /le second programme/
    );
    assert.throws(
        () => lireReouverture(vue, { t0: 1000, fin: 1400, erreur: 'x' }),
        /le second programme/
    );
    assert.throws(
        () => lireReouverture(vue, { t0: 1260, fin: 1400, code: 0 }),
        /revenue avant le second programme/
    );
});

test('the launcher starts the program with its arguments, says when it left and with what code, then leaves', async () => {
    const port = await new Promise((ok) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => {
            const p = s.address().port;
            s.close(() => ok(p));
        });
    });
    const lanceur = spawn(
        process.execPath,
        [
            path.join(__dirname, 'cachee-lanceur.cjs'),
            String(port),
            process.execPath,
            '-e',
            'setTimeout(() => process.exit(7), 300)',
        ],
        { stdio: 'inherit', windowsHide: true }
    );
    const parti = new Promise((ok) => lanceur.once('exit', ok));
    try {
        const demander = demanderA(port);
        let pret = null;
        for (let i = 0; i < 100 && !pret; i++) {
            pret = await demander('/', 1000).catch(() => null);
            if (!pret) await new Promise((r) => setTimeout(r, 50));
        }
        assert.deepEqual(pret, { pret: true });
        const avant = Date.now();
        const lu = await demander('/go');
        assert.equal(lu.code, 7);
        assert.ok(lu.t0 >= avant && lu.t0 <= Date.now(), `${lu.t0}`);
        assert.ok(lu.fin - lu.t0 >= 300, `${lu.fin - lu.t0}`);
        await demander('/fin');
        assert.equal(await parti, 0);
    } finally {
        lanceur.kill();
    }
});
