// L'APP CONSTRUITE POUR LES E2E WEB DE GITHUB (3O-C530-E-SERVE-STATIC-F4 ; la 5, 22 déc. 2026) — posé seulement si le relevé web la garde.
//
//   node .github/scripts/aurora-app-construite.mjs
//
// Bâtit l'app une fois dans son propre dossier (jamais dist/apps/web : les e2e Electron y lancent la leur), y pose l'adresse que les
// e2e simulent, écrit la config qui la sert, et donne ses variables à l'étape d'après (GITHUB_ENV). L'étape d'après joue alors
// « --config=playwright.releve.config.ts ». La config, l'adresse et les variables sont celles du relevé qui l'a mesurée.
// Codes : 0 prête ; 2 une panne, dite en annotation.
import { spawnSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CONFIG, envDuBras, poserAdresse } from './aurora-releve-web.mjs';

// le dossier que sert la config du relevé : lu dans elle, jamais recopié
const dossier = /--staticFilePath=(\S+)\/browser/.exec(CONFIG)?.[1];
try {
    if (!dossier) throw new Error('la config du relevé ne dit plus quel dossier elle sert');
    if (!process.env.GITHUB_ENV) throw new Error('GITHUB_ENV absent : ce script ne sert que sur GitHub');
    const r = spawnSync(`pnpm exec nx run web:build:pwa --outputPath=${dossier} --excludeTaskDependencies --skip-nx-cache --output-style=static`, { shell: true, stdio: 'inherit', timeout: 15 * 60_000 });
    if (r.status !== 0) throw new Error(`l'app ne se bâtit pas (code ${r.status})`);
    const neufs = poserAdresse('.', path.join(dossier, 'browser'));
    writeFileSync('apps/web-e2e/playwright.releve.config.ts', CONFIG);
    appendFileSync(process.env.GITHUB_ENV, Object.entries({ AURORA_BRAS: 'statique', ...envDuBras('statique') }).map(([k, v]) => `${k}=${v}\n`).join(''));
    console.log(`l'app construite est prête dans ${dossier} (l'adresse posée dans ${neufs} fichier(s))`);
} catch (e) {
    console.log(`::error title=L'app construite%3A PANNE::${String(e.message).replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
    process.exitCode = 2;
}
