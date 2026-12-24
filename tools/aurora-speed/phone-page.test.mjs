// node --test tools/aurora-speed/phone-page.test.mjs (window 4, 23 Dec 2026, 5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4): the judge of the page
// the PC serves to a phone (phone-page-ceiling.mjs), then the page taken out of an exe (phone-page-server.mjs). No browser, no exe.
import assert from 'node:assert/strict';
import fs, { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { judgePhonePage } from './phone-page-ceiling.mjs';
import {
    auroraStarts,
    FIRST_SCREEN,
    unpackPage,
} from './phone-page-server.mjs';

const CEILINGS = {
    ouverture: { maxMs: 1000, maxKo: 1400, maxDemandes: 77 },
    redemarrage: { maxMs: 900, maxKo: 3, maxDemandes: 9 },
    temoin: { maxMs: 300 },
};
const SHIPPED = new URL('./phone-page-ceilings-f4.json', import.meta.url);
const opening = (ms, ko, demandes) => ({ ms, ko, demandes });
/** Three same rounds; `change` gives other values to one opening, or to the witness. */
const rounds = ({ ouverture, redemarrage, temoin } = {}) => ({
    ouverture: Array(3).fill({ ...opening(1000, 1400, 77), ...ouverture }),
    redemarrage: Array(3).fill({ ...opening(900, 3, 9), ...redemarrage }),
    temoin: Array(3).fill(temoin ?? 300),
});
const judged = (change) => {
    const { verdict, code } = judgePhonePage(rounds(change), CEILINGS);
    return [verdict, code];
};

test('passes at every ceiling; one value above its own is enough to fall, at either opening', () => {
    assert.deepEqual(judged(), ['passe', 0]);
    for (const visit of ['ouverture', 'redemarrage'])
        for (const above of [{ ms: 1001 }, { ko: 1401 }, { demandes: 78 }])
            assert.deepEqual(
                judged({ [visit]: above }),
                ['tombé', 1],
                `${visit} ${JSON.stringify(above)}`
            );
});

test('a loaded machine excuses a time, never what the PC sends, and never undoes a pass', () => {
    const temoin = 301;
    assert.deepEqual(judged({ temoin }), ['passe', 0]);
    assert.deepEqual(judged({ temoin, redemarrage: { ms: 901 } }), [
        'machine chargée',
        3,
    ]);
    assert.deepEqual(judged({ temoin, redemarrage: { ko: 4362 } }), [
        'tombé',
        1,
    ]);
    assert.deepEqual(judged({ temoin, redemarrage: { demandes: 66 } }), [
        'tombé',
        1,
    ]);
});

test('it is judged on the medians: one slow round out of three changes nothing', () => {
    const three = rounds();
    three.ouverture = [900, 5000, 910].map((ms) => opening(ms, 1229, 66));
    const { medianes, code } = judgePhonePage(three, CEILINGS);
    assert.deepEqual([medianes.ouverture.ms, code], [910, 0]);
});

test('the line says each opening, its ceilings and the witness, in French', () => {
    const { ligne } = judgePhonePage(
        rounds({ redemarrage: opening(950.4, 1.94, 8), temoin: 210 }),
        CEILINGS
    );
    assert.equal(
        ligne,
        'tombé : la page servie au téléphone, 1re ouverture 1000 ms pour 1000, 1400,0 ko pour 1400,0, 77 demandes pour 77 ; ' +
            'après un redémarrage d’Aurora 950 ms pour 900, 1,9 ko pour 3,0, 8 demandes pour 9 (témoin 210 ms pour 300 ms)'
    );
});

test('nothing measured never passes; unpaired rounds and ceilings without a value are refused', () => {
    const nothing = judgePhonePage(
        { ouverture: [], redemarrage: [], temoin: [] },
        CEILINGS
    );
    assert.equal(nothing.code, 3);
    assert.match(nothing.ligne, /rien mesuré/);
    for (const part of ['ouverture', 'redemarrage', 'temoin'])
        assert.throws(
            () =>
                judgePhonePage(
                    { ...rounds(), [part]: rounds()[part].slice(1) },
                    CEILINGS
                ),
            /the rounds do not pair/
        );
    for (const [part, own] of Object.entries(CEILINGS))
        for (const ceiling of Object.keys(own))
            assert.throws(
                () =>
                    judgePhonePage(rounds(), {
                        ...CEILINGS,
                        [part]: { ...own, [ceiling]: undefined },
                    }),
                new RegExp(`${part} without ${ceiling}`)
            );
});

// Written by the first measure: until then run-speed-locks.sh says « pas encore de plafonds », and there is nothing to judge here.
const shippedOnly = {
    skip: existsSync(SHIPPED) ? false : 'phone-page-ceilings-f4.json: not yet',
};
test(
    'the page as it was sent before falls on the shipped ceilings',
    shippedOnly,
    () => {
        const shipped = JSON.parse(readFileSync(SHIPPED, 'utf8'));
        assert.match(shipped.temoin.mesure_du, /\d+ déc\. 2026/);
        const { medianes, verdict } = judgePhonePage(
            shipped.comme_avant,
            shipped
        );
        assert.equal(verdict, 'tombé');
        // Each ceiling on its own: one set too high would hide behind the others.
        for (const [visit, field, ceiling] of [
            ['ouverture', 'ms', 'maxMs'],
            ['ouverture', 'ko', 'maxKo'],
            ['redemarrage', 'ms', 'maxMs'],
            ['redemarrage', 'ko', 'maxKo'],
            ['redemarrage', 'demandes', 'maxDemandes'],
        ])
            assert.ok(
                medianes[visit][field] > shipped[visit][ceiling],
                `${visit}.${ceiling} lets the old page through`
            );
    }
);

/** A small archive of Electron's, written by hand: its four numbers, its table, then the files one after the other. */
function archive(file, tree) {
    const bodies = [];
    let offset = 0;
    const table = (node) => ({
        files: Object.fromEntries(
            Object.entries(node).map(([name, value]) => {
                if (value && !Buffer.isBuffer(value) && !value.unpacked)
                    return [name, table(value)];
                if (value.unpacked) return [name, { size: 1, unpacked: true }];
                const entry = { size: value.length, offset: String(offset) };
                offset += value.length;
                bodies.push(value);
                return [name, entry];
            })
        ),
    });
    const json = Buffer.from(JSON.stringify(table(tree)), 'utf8');
    const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4);
    json.copy(padded);
    const head = Buffer.alloc(16);
    head.writeUInt32LE(4, 0);
    head.writeUInt32LE(padded.length + 8, 4);
    head.writeUInt32LE(padded.length + 4, 8);
    head.writeUInt32LE(json.length, 12);
    fs.writeFileSync(file, Buffer.concat([head, padded, ...bodies]));
}

function inFolder(use) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-page-server-'));
    try {
        return use(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('the page comes out of the archive byte for byte, its folders too, and nothing else of the archive', () =>
    inFolder((dir) => {
        const script = Buffer.from('é — a script', 'utf8');
        const picture = Buffer.from([0, 255, 10, 13, 0, 26]);
        const asar = path.join(dir, 'app.asar');
        archive(asar, {
            'main.js': Buffer.from('not the page'),
            'hosted-pwa': {
                'index.html': Buffer.from('<app-root></app-root>'),
                assets: { i18n: { 'fr.json': script }, 'icon.png': picture },
                'empty.css': Buffer.alloc(0),
            },
        });
        const page = path.join(dir, 'page');
        assert.equal(unpackPage(asar, page), 4);
        const read = (name) => fs.readFileSync(path.join(page, name));
        assert.equal(String(read('index.html')), '<app-root></app-root>');
        assert.deepEqual(read('assets/i18n/fr.json'), script);
        assert.deepEqual(read('assets/icon.png'), picture);
        assert.equal(read('empty.css').length, 0);
        assert.deepEqual(fs.readdirSync(page).sort(), [
            'assets',
            'empty.css',
            'index.html',
        ]);
    }));

test('the browser gets a text that runs on its own: the time of the first image without the splash, kept', () => {
    const shown = new Set(['initial-splash']);
    const frames = [];
    let changed;
    let watched;
    let now = 0;
    // Nothing else than a browser's own names: one more (tsx's `__name`) and the text does not run.
    const browser = vm.createContext({
        document: {
            querySelector: (s) =>
                s === 'app-root *' && shown.has('app') ? {} : null,
            getElementById: (id) => (shown.has(id) ? {} : null),
        },
        MutationObserver: class {
            constructor(callback) {
                changed = callback;
            }
            observe(_page, options) {
                watched = options;
            }
        },
        performance: { now: () => now },
        requestAnimationFrame: (frame) => frames.push(frame),
    });
    browser.window = browser;
    vm.runInContext(FIRST_SCREEN, browser);
    assert.ok(watched.childList && watched.subtree);
    changed();
    shown.add('app');
    changed();
    assert.equal(frames.length, 0);
    shown.delete('initial-splash');
    changed();
    changed();
    assert.equal(browser.firstScreen, undefined);
    for (now of [420, 437]) frames.shift()();
    assert.equal(browser.firstScreen, 420);
    changed();
    assert.equal(frames.length, 0);

    const speed = new URL('./phone-page-speed.mts', import.meta.url);
    const sent = readFileSync(speed, 'utf8').match(/addInitScript\(.*\)/g);
    assert.deepEqual(sent, ['addInitScript({ content: FIRST_SCREEN })']);
});

test('an archive without the page, or a file of the page kept out of it, is refused', () =>
    inFolder((dir) => {
        const asar = path.join(dir, 'app.asar');
        archive(asar, { 'main.js': Buffer.from('x') });
        assert.throws(
            () => unpackPage(asar, path.join(dir, 'a')),
            /has no hosted-pwa/
        );
        archive(asar, { 'hosted-pwa': { 'main.js': { unpacked: true } } });
        assert.throws(
            () => unpackPage(asar, path.join(dir, 'b')),
            /hosted-pwa\/main\.js is not in the archive/
        );
    }));

test('Aurora starts: every file of the page, in its folders too, takes the time of that start', () =>
    inFolder((dir) => {
        fs.mkdirSync(path.join(dir, 'media'));
        const files = ['index.html', path.join('media', 'font.woff2')];
        for (const f of files) fs.writeFileSync(path.join(dir, f), f);
        const at = Date.UTC(2026, 11, 23, 14, 0, 0);
        auroraStarts(dir, at);
        for (const f of files)
            assert.equal(fs.statSync(path.join(dir, f)).mtimeMs, at, f);
    }));
