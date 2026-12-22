// Loads one of the app's own `.ts` files from a plain Node or Electron script, as the app's build would see it: each `.ts` it
// requires is transpiled to CommonJS, and the workspace aliases of tsconfig.base.json (`@iptvnator/...`) resolve to their files.
//
// Why (3R-VERROU-SON-ALIAS-NON-RESOLU-F2, window 2, 21 Dec 2026 at 02:14): the sound lock (audio-relay-start.cjs) reads the app's
// ffmpeg arguments from audio-relay-args.ts. Its first fix (59d342ccb, 3O-VERROU-SON-PLANTE-AU-CHARGEMENT-F5) transpiled every
// required `.ts`, but `audio-relay-args.ts` → `../../util/secure-https` → `@iptvnator/shared/interfaces` is an alias plain
// require() cannot find: the lock left at load with code 2, never judged (.aurora/speed-locks/20261221-0204-f2-nuit21/son.txt).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

/** The aliases of `<root>/tsconfig.base.json` as `[key, absolute target]`, wildcard keys (`a/*`) kept with their `*`. */
function readAliases(root, ts) {
    const file = path.join(root, 'tsconfig.base.json');
    const read = ts.readConfigFile(file, ts.sys.readFile);
    if (read.error) {
        throw new Error(
            `${file}: ${ts.flattenDiagnosticMessageText(read.error.messageText, '\n')}`
        );
    }
    const options = (read.config && read.config.compilerOptions) || {};
    const base = path.resolve(root, options.baseUrl || '.');
    return Object.entries(options.paths || {})
        .filter(([, targets]) => Array.isArray(targets) && targets.length > 0)
        .map(([key, targets]) => [key, path.resolve(base, targets[0])]);
}

/** The file an alias names, or null when `request` is no alias. Exact keys first, then the longest wildcard prefix. */
function mapAlias(request, aliases) {
    for (const [key, target] of aliases) {
        if (!key.includes('*') && key === request) return target;
    }
    let best = null;
    for (const [key, target] of aliases) {
        const star = key.indexOf('*');
        if (star < 0) continue;
        const prefix = key.slice(0, star);
        const suffix = key.slice(star + 1);
        if (
            request.startsWith(prefix) &&
            request.endsWith(suffix) &&
            request.length >= prefix.length + suffix.length &&
            (!best || prefix.length > best.prefix.length)
        ) {
            const middle = request.slice(
                prefix.length,
                request.length - suffix.length
            );
            best = { prefix, file: target.replace('*', middle) };
        }
    }
    return best ? best.file : null;
}

let installedFor = null;

/** Registers the `.ts` loader and the alias resolution for `root` (once), then requires `file` (absolute, or relative to root). */
function loadAppTs(root, file) {
    const ts = require(path.join(root, 'node_modules', 'typescript'));
    if (installedFor !== root) {
        if (installedFor) {
            throw new Error(
                `load-app-ts: already installed for ${installedFor}, not ${root}`
            );
        }
        const aliases = readAliases(root, ts);
        Module._extensions['.ts'] = (module, filename) => {
            const { outputText } = ts.transpileModule(
                fs.readFileSync(filename, 'utf8'),
                {
                    compilerOptions: {
                        module: ts.ModuleKind.CommonJS,
                        target: ts.ScriptTarget.ES2019,
                        esModuleInterop: true,
                    },
                    fileName: filename,
                }
            );
            module._compile(outputText, filename);
        };
        const resolve = Module._resolveFilename;
        Module._resolveFilename = function (request, parent, isMain, options) {
            const aliased =
                typeof request === 'string' ? mapAlias(request, aliases) : null;
            return resolve.call(
                this,
                aliased || request,
                parent,
                isMain,
                options
            );
        };
        installedFor = root;
    }
    return require(path.resolve(root, file));
}

module.exports = { loadAppTs, mapAlias, readAliases };
