// THROWAWAY (window 4, Dec 25): never on master. NO VERDICT HERE, a list: how many drawing programs the graphics card prepares at a
// launch, when, for which drawings; whether the window shown as soon as its page is there (V1) lets the splash be drawn before the app's
// code; and which small things, drawn unseen over the splash (V2), leave fewer of them to prepare afterwards.
// The verdict is carte-ab.e2e.ts's, on a rule written before any measure (ETAT-0304.md, part 2, point 4).
import { rmSync } from 'node:fs';
import { announce, makeProfile, servePortal } from './ab-gestes';
import {
    buildWithClock,
    type CardRead,
    FULL,
    launchCard,
    median,
    slices,
} from './carte';
import { ALL, EFFECTS } from './carte-effets';
import { resetMockServers, test } from './electron-test-fixtures';

test('@electron the drawing programs of a launch, counted', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(32 * 60_000);
    const started = Date.now();
    const template = `${dataDir}-modele`;
    const { origin, server } = await servePortal();
    const missed: string[] = [];
    try {
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(
            template,
            { compte: 'performance', etapes: [] },
            origin
        );
        buildWithClock();
        const built = Math.round((Date.now() - started) / 1000);

        const image = (name: string) => test.info().outputPath(`carte-${name}.png`);
        const play = async (
            name: string,
            tot: boolean | 'creation',
            ajout = '',
            keep = ''
        ): Promise<CardRead | null> =>
            launchCard(template, dataDir, {
                ajout,
                categories: FULL,
                image: keep ? image(keep) : undefined,
                tot,
            }).catch((error: Error) => {
                missed.push(`${name} : ${error.message.slice(0, 200)}`);
                return null;
            });
        // Not counted: the first start of this build.
        await play('a blanc', false);

        const reads: Record<string, CardRead[]> = {};
        const run = async (
            name: string,
            tot: boolean | 'creation',
            ajout = '',
            keep = ''
        ) => {
            const read = await play(name, tot, ajout, keep);
            if (read) (reads[name] ??= []).push(read);
        };
        for (let i = 0; i < 3; i++) {
            await run('V0', false, '', i ? '' : 'V0');
            await run('V1', true, '', i ? '' : 'V1');
            await run('VC', 'creation', '', i ? '' : 'VC');
            await run('VC tout', 'creation', ALL, i ? '' : 'V2');
        }
        for (const [name, added] of Object.entries(EFFECTS))
            await run(`+ ${name}`, 'creation', added);

        const middle = (all: CardRead[], pick: (one: CardRead) => number) =>
            median(all.map(pick)).toFixed(0);
        const table = Object.entries(reads).map(
            ([name, all]) =>
                `${name} (${all.length}) : ${[0, 1, 2, 3, 4].map((n) => middle(all, ({ programmes }) => programmes[n])).join(' / ')} ; ${[0, 1, 2, 3, 4].map((n) => middle(all, ({ temps }) => temps[n])).join(' / ')} ms ; ANGLE ${[0, 1, 2, 3, 4].map((n) => middle(all, ({ preparations }) => preparations[n])).join(' / ')}`
        );
        announce(
            'Carte - les programmes, par moment',
            [`${slices()} ; puis le temps du fil de la carte ; puis les préparations d’ANGLE`, ...table].join('\n')
        );
        announce(
            'Carte - chaque lancement',
            Object.entries(reads)
                .map(
                    ([name, all]) =>
                        `${name} : ${all.map((one) => `${one.programmes.join('/')} (creee ${one.creee.toFixed(0)}, montree ${one.montree.toFixed(0)}, 1re image ${one.premiere.toFixed(0)}, code ${one.corps.toFixed(0)}, intro part ${one.introPartie.toFixed(0)})`).join(' ; ')}`
                )
                .join('\n')
        );
        announce(
            'Carte - les heures',
            Object.entries(reads)
                .filter(([name]) => name.startsWith('V'))
                .map(
                    ([name, all]) =>
                        `${name} : montree ${middle(all, (one) => one.montree)}, 1re image ${middle(all, (one) => one.premiere)}, code ${middle(all, (one) => one.corps)}, intro part ${middle(all, (one) => one.introPartie)}, Accueil ${middle(all, (one) => one.accueilContenu)}, complet ${middle(all, (one) => one.accueilComplet)}, intro finie ${middle(all, (one) => one.introFinie)} ; trou avant 1 000 : ${all.map((one) => one.trou1000.toFixed(0)).join(', ')} ; avant l'Accueil : ${all.map((one) => `${one.trouAccueil.toFixed(0)} (${one.trouOu})`).join(', ')} ; descente ${all.map((one) => one.descente).join(', ')}`
                )
                .join('\n')
        );
        announce(
            'Carte - la machine',
            `${reads['V0']?.[0]?.puce} ; ${counts} ; construit en ${built} s, fini en ${Math.round((Date.now() - started) / 1000)} s`
        );
        announce(
            'Carte - ce que la trace voit',
            Object.entries(reads)
                .filter(([name]) => name.startsWith('V'))
                .map(
                    ([name, all]) =>
                        `${name} : la carte depuis ${all.map((one) => one.vuCarte.toFixed(0)).join(', ')} ms, la page depuis ${all.map((one) => one.vuPage.toFixed(0)).join(', ')} ; Skia : ${all[0].noms || 'rien'}`
                )
                .join('\n')
        );
        for (const name of ['V0', 'V1', 'VC', 'VC tout']) {
            const read = reads[name]?.at(-1);
            if (read)
                announce(
                    `Carte - ${name} - qui les demande`,
                    read.taches.join('\n')
                );
        }
        announce('Carte - les rates', missed.join('\n') || 'aucun');
        if ((reads['V0']?.length ?? 0) < 2 || (reads['VC']?.length ?? 0) < 2)
            throw new Error(`not enough launches read: ${missed.join(' ; ')}`);
    } finally {
        server.closeAllConnections();
        server.close();
        rmSync(template, { force: true, maxRetries: 20, recursive: true });
    }
});
