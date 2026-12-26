// UNE SONDE, jamais commitée : rouge exprès, son message porte les temps. jsdom 26.1.0 (le nôtre) contre 31.3.0, sur nos essais d'écran.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { RACINE, TMP, court, dire, groupes, jest, mediane, pris, sec } from './sonde-outils.mjs';

const j31 = path.join(TMP, 'j31');
fs.mkdirSync(j31);
fs.writeFileSync(path.join(j31, 'package.json'), '{ "private": true }\n');
const pose = spawnSync('npm install --no-audit --no-fund --ignore-scripts jsdom@31.3.0 @jest/environment-jsdom-abstract@30 tslib', { cwd: j31, shell: true, encoding: 'utf8', timeout: 3 * 60_000 });
// notre environnement tel quel, jsdom 31 dessous
const notre = fs.readFileSync(path.join(RACINE, 'tools/testing/jsdom-native-yield.environment.cjs'), 'utf8');
const de = "const { TestEnvironment } = require('jest-environment-jsdom');";
const neuf = path.join(RACINE, 'tools/testing/sonde-jsdom31.environment.cjs');
if (notre.split(de).length !== 2) throw new Error('la ligne à changer a bougé');
fs.writeFileSync(neuf, notre.replace(de, () => `const la = require('node:module').createRequire(${JSON.stringify(path.join(j31, 'package.json'))});
const abstrait = la('@jest/environment-jsdom-abstract');
const Base = abstrait.default ?? abstrait;
const jsdom = la('jsdom');
class TestEnvironment extends Base {
    constructor(config, context) {
        super(config, context, jsdom);
    }
}`));
const version = () => JSON.parse(fs.readFileSync(path.join(j31, 'node_modules/jsdom/package.json'), 'utf8')).version;
const tous = groupes(true);

test('posé', () => dire(`POSÉ : npm code ${pose.status}, jsdom ${pose.status === 0 ? version() : (pose.stderr ?? '').slice(-200)} ; ${tous.reduce((n, [, l]) => n + l.length, 0)} fichiers d'écran, ${tous.length} configs : ${tous.slice(0, 8).map(([c, l]) => `${court(c)} ${l.length}`).join(', ')}`));

for (const i of [0, 1])
    test(`jsdom 31, config ${i + 1}`, () => {
        const [conf, liste] = tous[i];
        const l = pris(liste, 36);
        jest(conf, l);
        jest(conf, l, [`--env=${neuf}`]);
        const vieux = [jest(conf, l)];
        const jeunes = [jest(conf, l, [`--env=${neuf}`]), jest(conf, l, [`--env=${neuf}`])];
        vieux.push(jest(conf, l));
        const deja = new Set(vieux[0].rouges.map((r) => r.f));
        const neufs = jeunes[0].rouges.filter((r) => !deja.has(r.f));
        dire(`JSDOM 31, ${court(conf)}, ${l.length} fichiers de ${liste.length} : 26 ${sec(vieux)} s ; 31 ${sec(jeunes)} s ; ${(100 * (1 - mediane(jeunes.map((x) => x.s)) / mediane(vieux.map((x) => x.s)))).toFixed(0)} % de moins ; verts ${vieux[0].verts} et ${jeunes[0].verts} ; rouges avec la 31 seule : ${neufs.length} fichiers, ${neufs.reduce((n, r) => n + r.n, 0)} essais : ${neufs.map((r) => `${r.f} ${r.m}`).join(' ; ')}`);
    });
