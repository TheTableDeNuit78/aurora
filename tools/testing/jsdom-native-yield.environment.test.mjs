// UNE SONDE, jamais commitée : rouge exprès, son message porte les temps.
// 1 et 2 : les essais sans écran, avec jsdom et la préparation d'Angular, puis en « node » sans elle. 3 : le cache de compilation de Node.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { RACINE, TMP, court, dire, groupes, jest, mediane, pris, sec } from './sonde-outils.mjs';

const vide = path.join(RACINE, 'tools/testing/sonde-vide.environment.cjs');
fs.writeFileSync(vide, "'use strict';\n");
const SANS = ['--env=node', `--setupFilesAfterEnv=${vide}`];
const tous = groupes(false);
const total = tous.reduce((n, [, l]) => n + l.length, 0);

test('combien', () => dire(`COMBIEN : ${total} fichiers sans écran passent par jsdom, dans ${tous.length} configs : ${tous.map(([c, l]) => `${court(c)} ${l.length}`).join(', ')}`));

for (const i of [0, 1])
    test(`sans écran, config ${i + 1}`, () => {
        const [conf, liste] = tous[i];
        const l = pris(liste, 40);
        jest(conf, l);
        jest(conf, l, SANS);
        const avec = [];
        const sans = [];
        for (const tour of [0, 1, 2]) {
            if (tour % 2) { sans.push(jest(conf, l, SANS)); avec.push(jest(conf, l)); }
            else { avec.push(jest(conf, l)); sans.push(jest(conf, l, SANS)); }
        }
        const gain = mediane(avec.map((x) => x.s)) - mediane(sans.map((x) => x.s));
        dire(`SANS ÉCRAN, ${court(conf)}, ${l.length} fichiers de ${liste.length}, 3 à la fois : jsdom ${sec(avec)} s ; node ${sec(sans)} s ; ${((1000 * gain) / l.length).toFixed(0)} ms de moins par fichier ; verts ${avec[0].verts} et ${sans[0].verts} ; rouges en node seul : ${sans[0].rouges.map((r) => `${r.f} (${r.n})`).join(', ') || 'aucun'}`);
    });

test('le cache de compilation de Node', () => {
    const [conf, liste] = tous[0];
    const l = pris(liste, 3);
    const cache = { NODE_COMPILE_CACHE: path.join(TMP, 'compile') };
    jest(conf, l);
    jest(conf, l, [], cache);
    const sans = [];
    const avec = [];
    for (const tour of [0, 1, 2, 3, 4]) {
        if (tour % 2) { avec.push(jest(conf, l, [], cache)); sans.push(jest(conf, l)); }
        else { sans.push(jest(conf, l)); avec.push(jest(conf, l, [], cache)); }
    }
    dire(`CACHE DE NODE, ${court(conf)}, 3 fichiers : sans ${sec(sans)} s ; avec ${sec(avec)} s ; ${(mediane(sans.map((x) => x.s)) - mediane(avec.map((x) => x.s))).toFixed(2)} s de moins par lancement ; verts ${sans[0].verts} et ${avec[0].verts}`);
});
