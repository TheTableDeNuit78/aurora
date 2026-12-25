// A piece of the app's launch, run in a new worker as a launch finds it: nothing read, nothing compiled yet. In the bench's own process,
// V8 keeps the code of the time before, and the second launch would cost less than any of Hugo's. For engine-speed.mts, « reglages-ouverts »
// and « script-avant-la-page » (window 4, 25 Dec 2026, 5-LANCEMENT-AJV-POUR-RIEN-F4 and 5-LANCEMENT-SCRIPT-AVANT-LA-PAGE-F4).
// What is timed is the piece alone, by the worker itself: neither the worker's start nor its end.
'use strict';
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const vm = require('node:vm');
const {
    isMainThread,
    parentPort,
    Worker,
    workerData,
} = require('node:worker_threads');

const nothing = () => undefined;

/** Electron is not there under node: an empty shell of what the piece asks of it. */
function giveElectron(shell) {
    const load = Module._load;
    Module._load = (request, ...rest) =>
        request === 'electron' ? shell : load(request, ...rest);
}

const PIECES = {
    /** The settings, opened as store.service.ts does; `validator`: with ajv read first, as electron-conf did until 24 Dec 2026. */
    settings({ from, folder, key, validator }) {
        giveElectron({});
        const fromApp = Module.createRequire(from);
        const fromConf = Module.createRequire(
            fromApp.resolve('electron-conf/main')
        );
        const start = performance.now();
        if (validator) fromConf('ajv');
        const { Conf } = fromApp('electron-conf/main');
        const store = new Conf({ dir: folder });
        const ms = performance.now() - start;
        if (store.get(key) === undefined)
            throw new Error(`the settings of ${folder} do not say ${key}`);
        return ms;
    },

    /** The script the page's window runs before its page (main.preload.ts, assembled in `file`), read, compiled and run. */
    preload({ file }) {
        const given = [];
        const ipcRenderer = new Proxy(
            { invoke: async () => undefined },
            { get: (own, name) => own[name] ?? nothing }
        );
        giveElectron({
            contextBridge: {
                exposeInMainWorld: (name) => given.push(name),
            },
            ipcRenderer,
            webUtils: { getPathForFile: nothing },
        });
        const location = { href: 'file:///x', search: '', protocol: 'file:' };
        const page = {
            addEventListener: nothing,
            removeEventListener: nothing,
            postMessage: nothing,
            location,
            performance,
            setTimeout,
            clearTimeout,
        };
        const document = { addEventListener: nothing, readyState: 'loading' };
        const start = performance.now();
        const run = vm.runInThisContext(
            `(function (require, module, exports, window, document, location, self) {${readFileSync(file, 'utf8')}\n})`,
            { filename: file }
        );
        const own = { exports: {} };
        run(require, own, own.exports, page, document, location, page);
        const ms = performance.now() - start;
        if (!given.includes('electron'))
            throw new Error(`${file} gives the page: ${given.join(', ')}`);
        return ms;
    },
};

/** The ms `count` launches spend on one piece, one worker after the other. */
async function launches(piece, given, count) {
    let spent = 0;
    for (let at = 0; at < count; at += 1)
        spent += await new Promise((done, failed) => {
            let ms = null;
            // Its own options: the bench's loader of .ts files is not in the app.
            const worker = new Worker(__filename, {
                execArgv: [],
                workerData: { piece, given },
            });
            worker.once('message', (said) => (ms = said));
            worker.once('error', failed);
            worker.once('exit', (code) =>
                ms === null
                    ? failed(new Error(`${piece}: no time said (${code})`))
                    : done(ms)
            );
        });
    return spent;
}

if (!isMainThread && workerData?.piece in PIECES)
    parentPort.postMessage(PIECES[workerData.piece](workerData.given));

module.exports = { launches };
