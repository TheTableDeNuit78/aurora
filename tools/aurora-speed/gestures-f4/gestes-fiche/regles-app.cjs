// La 4, 23 déc. 2026 — les vraies règles de l'app pour choisir les fiches mesurées (choisir-fiches.cjs), lues dans son code à chaque fois : jamais
// recopiées, jamais en retard. esbuild les met en un morceau, en mémoire, sans rien écrire.
'use strict';
const Module = require('node:module');
const path = require('node:path');
const racine = path.resolve(__dirname, '../../../..');
const { buildSync } = require(path.join(racine, 'node_modules/esbuild'));

const { outputFiles } = buildSync({
    stdin: {
        contents: `
      export { filmCopyOf, isForeignLanguageCategory, isForeignLanguageTitle } from '@iptvnator/shared/interfaces'
      export { matchRecommendationsToCatalog } from './libs/portal/xtream/feature/src/lib/tmdb-similar.util'
    `,
        resolveDir: racine,
        loader: 'ts',
    },
    tsconfig: path.join(racine, 'tsconfig.base.json'),
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    logLevel: 'error',
});
const m = new Module(path.join(racine, 'regles-app.cjs'), module);
m.paths = Module._nodeModulePaths(racine);
m._compile(outputFiles[0].text, m.id);
module.exports = m.exports;
