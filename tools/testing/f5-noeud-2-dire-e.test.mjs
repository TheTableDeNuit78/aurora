// JETABLE, jamais sur master (la 5, 26 déc. 2026) : la page 5 de ce que f5-noeud.mjs a vu ; elle tombe EXPRÈS, pour le dire.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DOSSIER, FAUSSE, morceaux, pages } from './f5-noeud.mjs';

const vu = path.join(DOSSIER, 'vu.json');
const lu = existsSync(vu) ? JSON.parse(readFileSync(vu, 'utf8')) : null;
const serveur = 'apps/electron-backend/tsconfig.app.json';
const temoin = lu && `EN 20, LA FAUSSE ERREUR : ${JSON.stringify(lu.avant[serveur].vus.filter((v) => v.f === FAUSSE).map((v) => [v.l, v.code]))} (l. 3, 2591 : node 20 seul est lu ; rien : les deux le sont)`;
const l = lu ? pages([temoin, ...morceaux(lu)]) : [];
const page = l[4];
test(page ? `page 5 sur ${l.length} ¦ ${page}` : 'rien de plus', () => {
    if (page) throw new Error('dit exprès');
});
