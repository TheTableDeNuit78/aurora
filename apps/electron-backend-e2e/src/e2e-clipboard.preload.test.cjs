'use strict';

// The clipboard preload of the Electron e2e (e2e-clipboard.preload.cjs;
// 3O-PRESSE-PAPIERS-ECRIVAINS-F2, the 2nd window, 14 Dec 2026), on a fake
// page: its function runs in a fresh vm context, as executeInMainWorld runs it
// in the page's world (serialized: nothing from the preload's scope).
// At the end, every preload of these e2e: when it asks for DOM storage.
// Run: node --test apps/electron-backend-e2e/src/e2e-clipboard.preload.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const Module = require('node:module');
const { join } = require('node:path');
const vm = require('node:vm');

/** A page: Document and Clipboard prototypes whose originals note their calls. */
function fakePage() {
    const sandbox = vm.createContext({ Promise, String, calls: [] });
    vm.runInContext(
        `
        class Document {
            execCommand(command) { calls.push(['execCommand', command]); return false; }
        }
        class Clipboard {
            writeText(text) { calls.push(['writeText', text]); return Promise.resolve('system'); }
        }
        var document = new Document();
        var navigator = { clipboard: new Clipboard() };
        var window = globalThis;
        window.getSelection = () => '';
        `,
        sandbox
    );
    return sandbox;
}

/** Loads the preload with a fake `electron` whose bridge runs into `page`. */
function loadPreload(page, { throws = false } = {}) {
    const preloadPath = require.resolve('./e2e-clipboard.preload.cjs');
    const originalLoad = Module._load;
    const fake = {
        contextBridge: {
            executeInMainWorld: ({ func, args = [] }) => {
                if (throws) throw new Error('no main world');
                // Serialized like Electron does: only the source crosses.
                page.__args = args;
                return vm.runInContext(`(${func.toString()})(...__args)`, page);
            },
        },
    };
    delete require.cache[preloadPath];
    Module._load = function (request, ...rest) {
        return request === 'electron'
            ? fake
            : originalLoad.call(this, request, ...rest);
    };
    try {
        require(preloadPath);
    } finally {
        Module._load = originalLoad;
        delete require.cache[preloadPath];
    }
}

/** Gives the page a focused field with `text` selected, as the CDK does. */
function selectInField(page, text) {
    vm.runInContext(
        `document.activeElement = { value: 'before ' + ${JSON.stringify(text)}, selectionStart: 7, selectionEnd: 7 + ${text.length} };`,
        page
    );
}

const copies = (page) => [...vm.runInContext('window.__auroraE2eCopies', page)];
/** The page's notes, out of its realm (its arrays have the vm's prototypes). */
const calls = (page) => JSON.parse(JSON.stringify(page.calls));

test('a CDK copy (execCommand on the selected field) stays in the page and succeeds', () => {
    const page = fakePage();
    loadPreload(page);
    selectInField(page, '{"app":"Aurora"}');
    assert.equal(vm.runInContext("document.execCommand('copy')", page), true);
    assert.deepEqual(copies(page), ['{"app":"Aurora"}']);
    assert.deepEqual(calls(page), []);
});

test('copyTextToClipboard (navigator.clipboard.writeText) stays in the page and resolves', async () => {
    const page = fakePage();
    loadPreload(page);
    const result = await vm.runInContext(
        "navigator.clipboard.writeText('http://stream/1.ts')",
        page
    );
    assert.equal(result, undefined);
    assert.deepEqual(copies(page), ['http://stream/1.ts']);
    assert.deepEqual(calls(page), []);
});

test('other editing commands reach the page as before', () => {
    const page = fakePage();
    loadPreload(page);
    vm.runInContext("document.execCommand('bold')", page);
    assert.deepEqual(calls(page), [['execCommand', 'bold']]);
    assert.deepEqual(copies(page), []);
});

test('useSystemClipboard opens the machine’s clipboard to the next copies', async () => {
    const page = fakePage();
    loadPreload(page);
    vm.runInContext('window.__auroraE2eSystemClipboard = true', page);
    selectInField(page, 'x');
    vm.runInContext("document.execCommand('copy')", page);
    assert.equal(
        await vm.runInContext("navigator.clipboard.writeText('y')", page),
        'system'
    );
    assert.deepEqual(calls(page), [
        ['execCommand', 'copy'],
        ['writeText', 'y'],
    ]);
    assert.deepEqual(copies(page), []);
});

test('a test that installs its own execCommand or writeText on the page still wins', async () => {
    const page = fakePage();
    loadPreload(page);
    vm.runInContext(
        `document.execCommand = () => 'mine';
         Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => Promise.reject(new Error('simulated')) });`,
        page
    );
    assert.equal(vm.runInContext("document.execCommand('copy')", page), 'mine');
    await assert.rejects(
        vm.runInContext("navigator.clipboard.writeText('z')", page),
        /simulated/
    );
    assert.deepEqual(copies(page), []);
});

test('a second load in the same page does not wrap twice', () => {
    const page = fakePage();
    loadPreload(page);
    loadPreload(page);
    selectInField(page, 'once');
    vm.runInContext("document.execCommand('copy')", page);
    assert.deepEqual(copies(page), ['once']);
});

test('a frame without a main world is left alone, without an error', () => {
    const page = fakePage();
    assert.doesNotThrow(() => loadPreload(page, { throws: true }));
    assert.equal(vm.runInContext('window.__auroraE2eCopies', page), undefined);
});

/**
 * Loads `file` in a page being born, `kept` already in its DOM storage: what
 * was asked of that storage before the page is parsed, and what it holds then.
 */
function openPage(file, kept = {}) {
    const page = fakePage();
    const asked = [];
    const stored = {};
    for (const name of ['localStorage', 'sessionStorage']) {
        stored[name] = { ...kept };
        Object.defineProperty(page, name, {
            get() {
                asked.push(name);
                return {
                    getItem: (key) => stored[name][key] ?? null,
                    setItem: (key, value) => {
                        stored[name][key] = String(value);
                    },
                };
            },
        });
    }
    const frames = [];
    const parsed = [];
    page.top = page.window;
    page.performance = performance;
    page.requestAnimationFrame = (frame) => frames.push(frame);
    page.MutationObserver = class {
        observe() {
            // No intro comes in this page.
        }
    };
    page.document.querySelector = () => null;
    page.document.addEventListener = (type, listener) => {
        if (type === 'readystatechange') parsed.push(listener);
    };
    page.require = () => ({
        contextBridge: { executeInMainWorld: ({ func }) => func() },
    });
    vm.runInContext(readFileSync(join(__dirname, file), 'utf8'), page);
    // A frame may be painted before the end of the parsing.
    for (const frame of frames.splice(0)) frame();
    const askedAtBirth = [...asked];
    for (const listener of parsed) listener();
    return { askedAtBirth, stored };
}

// DEFAUT-LOCALSTORAGE-FERMETURE-F3 (e2e-main-loader.cjs says why).
const STORED_FOR_THE_APP = {
    'e2e-english-ui.preload.cjs': {
        localStorage: { 'iptvnator:preferred-language': 'en' },
    },
    'e2e-no-intro.preload.cjs': { sessionStorage: { 'aurora:intro': 'off' } },
    'e2e-intro-witness.preload.cjs': {
        sessionStorage: {
            'aurora:e2e-intro:webdriver': '0',
            'aurora:intro': 'on',
        },
    },
};
for (const file of readdirSync(__dirname).filter((name) =>
    name.endsWith('.preload.cjs')
)) {
    test(`${file} leaves DOM storage alone until the page is parsed`, () => {
        const { askedAtBirth, stored } = openPage(file);
        assert.deepEqual(askedAtBirth, []);
        assert.deepEqual(stored, {
            localStorage: {},
            sessionStorage: {},
            ...STORED_FOR_THE_APP[file],
        });
    });
}

test('a language or an intro the page already stored is kept', () => {
    const kept = { 'iptvnator:preferred-language': 'fr', 'aurora:intro': 'on' };
    for (const file of [
        'e2e-english-ui.preload.cjs',
        'e2e-no-intro.preload.cjs',
    ]) {
        assert.deepEqual(openPage(file, kept).stored, {
            localStorage: kept,
            sessionStorage: kept,
        });
    }
});
