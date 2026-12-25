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
const { fenetreDuProgramme, lireFenetres } = require('./cachee-lanceur.cjs');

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

test('the cross goes to the window of the program, never to one Windows added, a hidden one or an owned one', () => {
    // Read on Hugo's PC, 25 Dec 2026, 07:50, topmost first: Process.CloseMainWindow closed the first of them, and Aurora stayed open
    const lues = lireFenetres(
        [
            '426836666 42372 vue 0 UAC_InputIndicatorOverlayWnd',
            '285804800 42372 vue 0 UAC Input Indicator',
            '899156012 42372 vue 0 Chrome_WidgetWin_1',
            '',
        ].join('\r\n')
    );
    assert.equal(lues.length, 3);
    assert.equal(fenetreDuProgramme(lues)?.h, '899156012');
    const autre = (vue, de) =>
        lireFenetres(`7 42372 ${vue} ${de} Chrome_WidgetWin_1`)[0];
    for (const f of [autre('non', '0'), autre('vue', '899156012')])
        assert.equal(fenetreDuProgramme([f, ...lues])?.h, '899156012');
    // Two of them, or none: nothing is closed at random
    assert.equal(fenetreDuProgramme([autre('vue', '0'), ...lues]), null);
    assert.equal(fenetreDuProgramme(lues.slice(0, 2)), null);
    // Windows' numbers above 0x7fffffff read negative: such a window is still seen, its owner too
    const [haute, tenue] = lireFenetres(
        '-1978922402 42372 vue 0 Chrome_WidgetWin_1\n7 42372 vue -1978922402 Chrome_WidgetWin_1'
    );
    assert.equal(fenetreDuProgramme([haute, tenue])?.h, '-1978922402');
    assert.equal(tenue?.de, '-1978922402');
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
        // Two programs of Windows do not read the very same clock: 1 to 2 ms apart, 57 times out of 100 (25 Dec 2026, 08:12)
        const ecart = Math.max(avant - lu.t0, lu.t0 - Date.now());
        assert.ok(ecart <= 50, `${ecart} ms`);
        assert.ok(lu.fin - lu.t0 >= 300, `${lu.fin - lu.t0}`);
        // node has no window of its own: the windows are read, and none is closed (elsewhere than Windows, they cannot be read)
        const croix = await demander('/croix');
        assert.equal(
            croix.code,
            process.platform === 'win32' ? 2 : 4,
            JSON.stringify(croix)
        );
        await demander('/fin');
        assert.equal(await parti, 0);
    } finally {
        lanceur.kill();
    }
});
