// L'essai du rejeu des fichiers jest tombés (la 6, 25 déc. 2026), joué sur GitHub par faire-essai.cjs, jamais envoyé avec le vrai workflow.
//   unites        : nommer() et rejouerSeuls(), sur des sorties écrites ici
//   poser <cas>   : pose les faux essais d'un cas, et dit les projets à jouer (PROJETS)
//   juger <cas>   : la fin de la vraie étape de jest contre ce que le cas attend (FIN, INSTABLES)
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { nommer, rejouerSeuls } from './aurora-petits.mjs';

const A = { dossier: 'libs/shared/host-health/src/lib', projet: 'shared-host-health' };
const B = { dossier: 'libs/ui/icons/src/lib', projet: 'ui-icons' };
const CAS = {
    instable: { poser: [[A, 'instable', [1]], [B, 'instable', [1]]], fin: 'success', noms: 'rejeu-instable.spec.ts, rejeu-instable.spec.ts' },
    casse: { poser: [[A, 'casse', 'toujours']], fin: 'failure', noms: '' },
    // tombe au 1er et au 3e jeu : vert à un seul rejeu, jamais à trois
    'une-sur-deux': { poser: [[B, 'une-sur-deux', [1, 3]]], fin: 'failure', noms: '' },
    melange: { poser: [[A, 'instable', [1]], [B, 'casse', 'toujours']], fin: 'failure', noms: '' },
};

/** Un faux essai qui tombe aux jeux dits, comptés dans un fichier : chaque jeu est un autre processus. */
const faux = (nom, projet, tombe) => `import * as fs from 'node:fs';

describe('rejeu, ${nom}', () => {
    it('tombe : ${tombe}', () => {
        const compte = process.env['RUNNER_TEMP'] + '/rejeu-${projet}-${nom}.txt';
        fs.appendFileSync(compte, 'x');
        const jeu = fs.readFileSync(compte, 'utf8').length;
        expect(${tombe === 'toujours' ? 'true' : `[${tombe}].includes(jeu)`} ? \`tombé au jeu \${jeu}\` : 'vert').toBe('vert');
    });
});
`;

function unites() {
    const projet = (f) => (f.startsWith('apps/web/') ? 'web' : f.startsWith('libs/ui/') ? 'ui-playback' : null);
    const web = ' FAIL   web  apps/web/src/app/a.spec.ts (7.8 s)\n  ● x › y\n\nTest Suites: 1 failed, 204 passed, 205 total\n FAIL  src/app/a.spec.ts\n';
    const ui = '\u001b[1mFAIL\u001b[22m  libs/ui/playback/src/b.spec.ts\r\nTest Suites: 1 failed, 1 skipped, 160 passed, 161 total\r\n';
    const fin = (...t) => `\n NX   Ran target test for 6 projects\n\nFailed tasks:\n\n${t.map((x) => `- ${x}:test\n`).join('')}`;
    const de = (t) => nommer(t, projet);
    assert.deepEqual(de(web + fin('web')), { fichiers: ['apps/web/src/app/a.spec.ts'] });
    assert.deepEqual(de(web + ui + fin('web', 'ui-playback')), { fichiers: ['apps/web/src/app/a.spec.ts', 'libs/ui/playback/src/b.spec.ts'] });
    // chaque refus laisse le rouge
    assert.match(de(web + fin('web', 'eslint-tools')).refus, /^eslint-tools : tombé sans un fichier/);
    assert.match(de(web + ui + fin('web')).refus, /b\.spec\.ts : tombé, mais son projet/);
    assert.match(de(web).refus, /aucune tâche tombée/);
    assert.match(de(fin('web')).refus, /^aucun fichier d'essais nommé \(web\)/);
    assert.match(de(` FAIL  src/app/c.spec.ts\n${web}${fin('web')}`).refus, /^src\/app\/c\.spec\.ts : tombé, sans son projet/);
    assert.match(de(web.replace('1 failed', '2 failed') + fin('web')).refus, /^2 suite\(s\) tombée\(s\), 1 nommée/);
    assert.match(de(web + fin('web') + 'Jest: "global" coverage threshold for lines (80%) not met').refus, /couverture/);
    const quatre = [1, 2, 3, 4].map((n) => ` FAIL   web  apps/web/src/${n}.spec.ts\n`).join('');
    assert.match(de(`${quatre}Test Suites: 4 failed, 5 total${fin('web')}`).refus, /^4 fichiers tombés/);

    const joue = (suite) => {
        const l = [...suite];
        return ([f]) => ({ r: new Map([[f, { verts: l[0] === 'vert' ? 2 : 0, sautes: 0, tombes: l.shift() === 'rouge' ? [{ nom: 'x', message: 'y' }] : [], erreur: null }]]), fin: '' });
    };
    assert.deepEqual(rejouerSeuls(['a'], joue(['vert', 'vert', 'vert'])), {});
    assert.match(rejouerSeuls(['a'], joue(['vert', 'vert', 'rouge'])).refus, /passage 3 sur 3/);
    assert.match(rejouerSeuls(['a', 'b'], joue(['vert', 'rouge'])).refus, /passage 1 sur 3 — b : 1 TOMBÉ/);
    // aucun essai joué n'est pas un vert
    assert.match(rejouerSeuls(['a'], joue(['rien'])).refus, /AUCUN ESSAI JOUÉ/);
    let h = 0;
    assert.match(rejouerSeuls(['a'], joue(['vert', 'vert', 'vert']), () => (h += 200_000)).refus, /trop long/);
    console.log('::notice title=Petites vérifications::15 justes');
}

const [geste, cas] = process.argv.slice(2);
if (geste === 'unites') unites();
else if (geste === 'poser') {
    const projets = new Set();
    for (const [p, nom, tombe] of CAS[cas].poser) {
        writeFileSync(`${p.dossier}/rejeu-${nom}.spec.ts`, faux(nom, p.projet, tombe));
        projets.add(p.projet);
    }
    appendFileSync(process.env.GITHUB_ENV, `PROJETS=${[...projets].join(',')}\n`);
    console.log(`posé pour « ${cas} » : ${[...projets].join(', ')}`);
} else if (geste === 'juger') {
    const { fin, noms } = CAS[cas];
    const { FIN, INSTABLES } = process.env;
    const juste = FIN === fin && INSTABLES === noms;
    console.log(`::${juste ? 'notice' : 'error'} title=Rejeu, ${cas}::${juste ? 'JUSTE' : 'FAUX'} — fin « ${FIN} » (attendu « ${fin} »), instables « ${INSTABLES} » (attendu « ${noms} »)`);
    process.exitCode = juste ? 0 : 1;
} else throw new Error('usage : unites | poser <cas> | juger <cas>');
