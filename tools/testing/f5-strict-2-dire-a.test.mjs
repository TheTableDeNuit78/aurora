// JETABLE, jamais sur master (la 5, 26 déc. 2026) : la page 1 de ce que f5-strict.mjs a vu ; elle tombe EXPRÈS, pour le dire.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DOSSIER, morceaux, pages } from './f5-strict.mjs';

const vu = path.join(DOSSIER, 'vu.json');
const l = existsSync(vu) ? pages(morceaux(JSON.parse(readFileSync(vu, 'utf8')))) : [];
const page = l[0];
test(page ? `page 1 sur ${l.length} ¦ ${page}` : 'rien de plus', () => {
    if (page) throw new Error('dit exprès');
});
