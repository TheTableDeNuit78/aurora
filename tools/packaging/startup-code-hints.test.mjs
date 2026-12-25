import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

// 5-LANCEMENT-CODE-GARDE-F4: the functions of the launch, compiled by V8 while
// the files load. One wrong character and V8 drops the whole list without a
// word: the list is read back here as V8 reads it (scanner.cc, vlq-base64.cc).
const require = createRequire(import.meta.url);
const {
    PREFIX,
    addHints,
    listFunctions,
    removeHints,
} = require('./startup-code-hints.cjs');
const beforePack = require('./electron-before-pack.cjs');
const { hintScreens, readLists, restoreScreens } = beforePack;
const builder = require('../../electron-builder.json');

const BASE64 =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Where V8 will look for each function: every gap adds to the one before. */
function readAsV8(code) {
    const end = code.indexOf('\n');
    const list = code.slice(PREFIX.length, end);
    const positions = [];
    let position = end;
    for (let at = 0; at < list.length;) {
        let value = 0;
        let shift = 0;
        let digit;
        do {
            digit = BASE64.indexOf(list[at++]);
            assert.ok(digit >= 0, 'a character V8 refuses');
            value += (digit & 31) << shift;
            shift += 5;
        } while (digit & 32);
        position += value & 1 ? -(value >> 1) : value >> 1;
        positions.push(position);
    }
    return positions;
}

/** Every kind of function a build holds; `a`, `b`… are the minifier's names. */
const BUILT = [
    'import{x as a}from"./chunk-AAAAAAAA.js";var b=[];',
    'function c(d,e){return b.push("é😀",d),d+e}',
    'const f=g=>h=>{b.push(g+h)},i=()=>b.push(1),j=async k=>k+1;',
    'const l=function*(m){yield m};async function n(){await 0}',
    'class o{static s(){return 1}constructor(p){this.v=p}get g(){return this.v}set g(p){this.v=p}["m"+1](q){return q}#r(){return 3}}',
    'const t={meth(u){return u},get acc(){return 4},fl:v=>v};',
].join('\n');
/** The same code built again: other names, another hash in the file name. */
const BUILT_AGAIN = BUILT.replace('AAAAAAAA', 'BBBBBBBB').replace(
    /(?<![\w.#"])([b-fh-l])(?=\W)/g,
    '$1$1'
);

const fingerprintsOf = (code) =>
    new Set(listFunctions(code).map((fn) => fn.fingerprint));

test('each function of the list is named where V8 looks for it, in a later build too', () => {
    assert.notEqual(BUILT_AGAIN, BUILT);
    const all = listFunctions(BUILT);
    assert.equal(all.length, 16);

    const { code, matched } = addHints(BUILT_AGAIN, fingerprintsOf(BUILT));
    assert.equal(matched.length, all.length);
    const positions = readAsV8(code);
    assert.equal(positions.length, all.length);
    for (const position of positions)
        assert.match(code.slice(position), /^(\(|\w+=>)/);
    assert.equal(new Set(positions).size, all.length);

    // Back as built, byte for byte; packed twice, one list.
    assert.equal(removeHints(code), BUILT_AGAIN);
    assert.equal(addHints(code, fingerprintsOf(BUILT)).code, code);

    // Only what the launch calls; nothing of it here: the file does not change.
    const one = new Set([all[1].fingerprint]);
    assert.equal(readAsV8(addHints(BUILT, one).code).length, 1);
    assert.equal(addHints(BUILT, new Set(['unknown'])).code, BUILT);
});

test('the package names them, and dist/apps/web comes back as nx built it', (t) => {
    const web = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-startup-code-'));
    t.after(() => fs.rmSync(web, { recursive: true, force: true }));
    const built = {
        'main-AAAAAAAA.js': BUILT,
        'chunk-Zz_-1234.js': 'function never(a){return a.other}',
        'worker-AAAAAAAA.js': BUILT,
        'index.html': '<html></html>',
    };
    for (const [name, text] of Object.entries(built))
        fs.writeFileSync(path.join(web, name), text);
    const read = () =>
        Object.fromEntries(
            Object.keys(built).map((name) => [
                name,
                fs.readFileSync(path.join(web, name), 'utf8'),
            ])
        );

    // Two lists, named together; the share of each is its own.
    const all = [...fingerprintsOf(BUILT)];
    const launch = new Set([...all.slice(0, 5), 'gone']);
    const said = hintScreens(web, [launch, new Set(all.slice(5))]);
    assert.deepEqual([said.files, said.functions], [1, 16]);
    assert.deepEqual(said.shares, [5 / 6, 1]);
    const packed = read();
    assert.ok(packed['main-AAAAAAAA.js'].startsWith(PREFIX));
    assert.deepEqual({ ...packed, 'main-AAAAAAAA.js': BUILT }, built);

    assert.equal(restoreScreens(web), 1);
    assert.deepEqual(read(), built);
    // No build of the screens (the tests of the package): nothing to do.
    assert.equal(restoreScreens(path.join(web, 'none')), 0);
});

test('electron-builder calls it, with a list of the launch and one of the first time each screen opens', () => {
    assert.equal(
        require(path.resolve(import.meta.dirname, '../..', builder.beforePack)),
        beforePack
    );
    const lists = readLists();
    assert.equal(lists.length, 2);
    for (const list of lists) {
        assert.ok(list.size > 2_000, `${list.size} functions`);
        assert.deepEqual(
            [...list].filter((line) => !/^[\w-]{10}$/.test(line)),
            []
        );
    }
    // Measured apart: nothing of the launch is in the second.
    const [launch, firstUse] = lists;
    assert.deepEqual(
        [...firstUse].filter((line) => launch.has(line)),
        []
    );
});
