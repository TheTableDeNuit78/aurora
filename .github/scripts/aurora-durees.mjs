// Ce que nx a mis pour chaque projet (NX_PROFILE), dit dans une annotation du run (la 8, 25 déc. 2026).
//   node .github/scripts/aurora-durees.mjs <profil.json> <titre> [dossier dont dire la taille]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';

const [profil, titre, dossier] = process.argv.slice(2);
const taches = JSON.parse(readFileSync(profil, 'utf8')).filter((x) => x.ph === 'X');
const debut = Math.min(...taches.map((x) => x.ts));
const s = Object.fromEntries(taches.sort((a, b) => b.dur - a.dur).map((x) => [x.name.replace(/:test$/, ''), Math.round(x.dur / 1e5) / 10]));
const mur = Math.round((Math.max(...taches.map((x) => x.ts + x.dur)) - debut) / 1e6);
let taille = '';
if (dossier && existsSync(dossier)) {
    const f = readdirSync(dossier, { recursive: true, withFileTypes: true }).filter((d) => d.isFile());
    const o = f.reduce((n, d) => n + statSync(path.join(d.parentPath, d.name)).size, 0);
    taille = ` ; cache ${(o / 1048576).toFixed(0)} Mo, ${f.length} fichiers`;
}
const rouges = taches.filter((x) => !['success', 'local-cache'].includes(x.args.status)).map((x) => x.name);
console.log(`::notice title=${titre}::${JSON.stringify({ processeur: cpus()[0].model.trim(), coeurs: cpus().length, mur, somme: Math.round(Object.values(s).reduce((a, b) => a + b, 0)), rouges, s })}${taille}`);
