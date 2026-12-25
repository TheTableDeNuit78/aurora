// THROWAWAY (window 4, Dec 25): never on master. THE VERDICT of the graphics card at a launch: the same build started in turn
//   V0   as it is;                        V0b  the same again: what the machine alone makes vary;
//   V1   its window shown as soon as its page is there;
//   V2   V1, plus the few effects of CHOSEN drawn unseen over the splash.
// Only raw values are said here, one line per turn; juger.cjs judges them, on a rule written before any measure
// (ETAT-0304.md, part 2, point 4; made exact in CARTE.md, part 5, before the first launch).
import type { APIRequestContext } from '@playwright/test';
import { rmSync } from 'node:fs';
import { announce, makeProfile, servePortal } from './ab-gestes';
import { buildWithClock, type CardRead, launchCard, slices } from './carte';
import { EFFECTS } from './carte-effets';
import { resetMockServers, test } from './electron-test-fixtures';

/** The effects of the list that leave fewer programs to prepare (CARTE.md, part 5, the choice). */
const CHOSEN: string[] = [];
/** How V1 and V2 show the window: as soon as it is created, unless the list says otherwise. */
const SHOWN: true | 'creation' = true;

const WAYS = ['V0', 'V1', 'V2', 'V0b'] as const;
type Way = (typeof WAYS)[number];
const TURNS = 12;
/** No turn is begun after this. GitHub kills a test at 20 minutes, without a word; 45 when it is asked for in « tours » (en-tours.cjs): this one must be. */
const LAST_START_MS = 30 * 60_000;

const line = (turn: number, read: CardRead) =>
    [
        turn,
        ...[
            read.trou1000,
            read.trouAccueil,
            read.accueilContenu,
            read.accueilComplet,
            read.montree,
            read.premiere,
            read.introPartie,
            read.introFinie,
        ].map((ms) => (Number.isFinite(ms) ? ms.toFixed(0) : '-')),
        read.programmes.join('/'),
        read.temps.map((ms) => ms.toFixed(0)).join('/'),
    ].join('|');

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function compareLaunches(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
        test.setTimeout(42 * 60_000);
        const unknown = CHOSEN.filter((name) => !EFFECTS[name]);
        if (unknown.length) throw new Error(`no such effect: ${unknown.join(', ')}`);
        const added = CHOSEN.map((name) => EFFECTS[name]).join('');
        // Nothing useful in the list: V2 would be V1 under another name.
        const ways = WAYS.filter((way) => way !== 'V2' || added);
        const started = Date.now();
        const template = `${dataDir}-modele`;
        const { origin, server } = await servePortal();
        const missed: string[] = [];
        const lines: Partial<Record<Way, string[]>> = {};
        let chip = '';
        const seen: string[] = [];
        let turns = 0;
        let counts = '';
        try {
            await resetMockServers(request, ['xtream']);
            counts = String(
                await makeProfile(
                    template,
                    { compte: 'performance', etapes: [] },
                    origin
                )
            );
            buildWithClock();
            const play = (way: Way, keep: boolean) =>
                launchCard(template, dataDir, {
                    ajout: way === 'V2' ? added : '',
                    image: keep
                        ? test.info().outputPath(`carte-${way}.png`)
                        : undefined,
                    attend: way === 'V1',
                    tot: way === 'V1' || way === 'V2' ? SHOWN : false,
                });
            // Not counted: the first start of this build.
            await play('V0', false).catch(() => undefined);
            for (
                ;
                turns < TURNS && Date.now() - started < LAST_START_MS;
                turns++
            ) {
                const from = (turns + machine - 1) % ways.length;
                const order = [...ways.slice(from), ...ways.slice(0, from)];
                if ((turns >> 2) % 2) order.reverse();
                for (const way of order)
                    try {
                        const read = await play(way, turns === 0);
                        chip ||= read.puce;
                        seen.push(
                            `${way} ${read.vuCarte.toFixed(0)}/${read.vuPage.toFixed(0)}`
                        );
                        (lines[way] ??= []).push(line(turns, read));
                    } catch (error) {
                        missed.push(
                            `${turns} ${way} : ${(error as Error).message.slice(0, 160)}`
                        );
                    }
            }
        } finally {
            for (const way of ways)
                announce(
                    `CARTE ${machine} ${way}`,
                    (lines[way] ?? []).join('\n') || 'rien'
                );
            announce(
                `CARTE ${machine} machine`,
                [
                    chip || 'rien dit',
                    `effets : ${CHOSEN.join(', ') || 'aucun, V2 pas jouée'}`,
                    `moments : ${slices()}`,
                    `vu depuis (carte/page) : ${seen.join(', ') || 'rien'}`,
                    `${turns} tours en ${Math.round((Date.now() - started) / 1000)} s ; ${counts}`,
                    `rates : ${missed.join(' ; ') || 'aucun'}`,
                ].join('\n')
            );
            server.closeAllConnections();
            server.close();
            rmSync(template, { force: true, maxRetries: 20, recursive: true });
        }
        if ((lines['V0']?.length ?? 0) < 5 || (lines['V1']?.length ?? 0) < 5)
            throw new Error(`not enough launches read: ${missed.join(' ; ')}`);
}
