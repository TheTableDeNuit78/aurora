// Les fichiers d'essais les plus longs d'un projet, dits dans une annotation (la 8, 25 déc. 2026).
//   node .github/scripts/aurora-lents.mjs <sortie de jest --json> <titre> <mur en s>
import { readFileSync } from 'node:fs';
import path from 'node:path';
const [fichier, titre, mur] = process.argv.slice(2);
const r = JSON.parse(readFileSync(fichier, 'utf8'));
const f = r.testResults
    .map((t) => ({ nom: path.relative(process.cwd(), t.name).replaceAll('\\', '/'), s: (t.endTime - t.startTime) / 1000, essais: t.assertionResults.reduce((n, a) => n + (a.duration ?? 0), 0) / 1000, debut: t.startTime }))
    .sort((a, b) => b.s - a.s);
const t0 = Math.min(...f.map((x) => x.debut));
const somme = f.reduce((n, x) => n + x.s, 0);
const essais = f.reduce((n, x) => n + x.essais, 0);
const dit = f.slice(0, 25).map((x) => `${x.s.toFixed(1)} s (dont essais ${x.essais.toFixed(1)}, parti à ${((x.debut - t0) / 1000).toFixed(0)}) ${x.nom}`);
console.log(`::notice title=${titre}::mur ${mur} s ; ${f.length} fichiers, ${somme.toFixed(0)} s cumulées dont ${essais.toFixed(0)} dans les essais ; plus de 5 s : ${f.filter((x) => x.s > 5).length}, plus de 1 s : ${f.filter((x) => x.s > 1).length} ; médiane ${f[f.length >> 1].s.toFixed(2)} s ; rouges ${r.numFailedTests}%0A${dit.join('%0A')}`);
