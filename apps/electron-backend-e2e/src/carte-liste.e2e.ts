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
    picture,
    slices,
} from './carte';
import { resetMockServers, test } from './electron-test-fixtures';

/** One step from the splash's background (#1f1f23): drawn, not seen. */
const C = '#1f1f24';
const box = (style: string, inside = '') =>
    `<i style="display:block;position:relative;width:60px;height:36px;margin:12px;${style}">${inside}</i>`;
const STAR = `<path d="M12 2l3 7h7l-6 4 2 8-6-5-6 5 2-8-6-4h7z" fill="${C}"/><circle cx="12" cy="12" r="9" fill="none" stroke="${C}" stroke-width="2"/>`;
const svg = (style = '') =>
    `<svg viewBox="0 0 24 24" width="24" height="24" style="${style}">${STAR}</svg>`;
const img = (style: string) =>
    `<img alt="" src="${picture(96, 144)}" style="display:block;width:60px;height:80px;object-fit:cover;${style}">`;

const EFFECTS: Record<string, string> = {
    rond:
        box(`border-radius:8px;background:${C}`) +
        box(`border-radius:50%;background:${C};width:36px`) +
        box(`border-radius:8px 8px 0 0;background:${C}`),
    bord:
        box(`border-radius:8px;border:1px solid ${C}`) +
        box(`border-radius:12px;box-shadow:inset 0 0 0 1px ${C}`) +
        box(`border-radius:12px;box-shadow:0 0 0 4px ${C}`),
    'ombre ronde':
        box(`border-radius:12px;box-shadow:0 6px 16px ${C}`) +
        box(`border-radius:18px;width:36px;box-shadow:0 0 12px ${C}`),
    'ombre droite': box(`box-shadow:0 18px 40px ${C}`),
    degrade:
        box(`background:linear-gradient(#1f1f23,${C})`) +
        box(`background:linear-gradient(120deg,#1f1f23,${C} 48%,#1f1f23)`) +
        box(`background:linear-gradient(180deg,transparent,${C} 40%,#1f1f23)`) +
        box(`border-radius:8px;background:linear-gradient(90deg,${C},transparent)`),
    'degrade rond':
        box(`background:radial-gradient(circle,${C},transparent)`) +
        box(`background:conic-gradient(#1f1f23,${C},#1f1f23)`),
    texte:
        `<b style="display:block;font:600 13px 'Segoe UI'">Aurora</b>` +
        `<b style="display:block;font:700 44px 'Segoe UI'">Aurora</b>` +
        `<b style="display:block;font:600 13px 'Segoe UI';transform:rotate(1deg)">Aurora</b>`,
    'texte a ombre': `<b style="display:block;margin:12px;font:700 32px 'Segoe UI';text-shadow:0 1px 8px ${C}">Aurora</b>`,
    image:
        img('') +
        img('border-radius:8px') +
        img('width:200px;height:120px;opacity:.5'),
    dessin: svg() + svg('transform:rotate(9deg) scale(1.7)'),
    filtre:
        svg('filter:drop-shadow(0 2px 6px #1f1f24)') +
        box(`background:${C};filter:blur(8px) saturate(1.4)`),
    verre: box('backdrop-filter:blur(8px);border-radius:18px'),
    masque: box(
        `background:${C};mask-image:linear-gradient(180deg,#000 58%,transparent 90%)`
    ),
    couche:
        box('will-change:transform;overflow:hidden;border-radius:12px', img('')) +
        box(`will-change:transform,opacity;opacity:.5;background:${C}`) +
        box('will-change:transform;transform:scale(.93)', img('border-radius:8px')),
};
const ALL = Object.values(EFFECTS).join('');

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
            tot: boolean,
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
        const run = async (name: string, tot: boolean, ajout = '', keep = '') => {
            const read = await play(name, tot, ajout, keep);
            if (read) (reads[name] ??= []).push(read);
        };
        for (let i = 0; i < 3; i++) {
            await run('V0', false, '', i ? '' : 'V0');
            await run('V1', true, '', i ? '' : 'V1');
            await run('V1 tout', true, ALL, i ? '' : 'V2');
        }
        await run('V0 tout', false, ALL);
        for (const [name, added] of Object.entries(EFFECTS))
            await run(`+ ${name}`, true, added);

        const middle = (all: CardRead[], pick: (one: CardRead) => number) =>
            median(all.map(pick)).toFixed(0);
        const table = Object.entries(reads).map(
            ([name, all]) =>
                `${name} (${all.length}) : ${[0, 1, 2, 3, 4].map((n) => middle(all, ({ programmes }) => programmes[n])).join(' / ')} ; ${[0, 1, 2, 3, 4].map((n) => middle(all, ({ temps }) => temps[n])).join(' / ')} ms`
        );
        announce(
            'Carte - les programmes, par moment',
            [`${slices()} ; puis le temps du fil de la carte`, ...table].join('\n')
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
        for (const name of ['V0', 'V1', 'V1 tout']) {
            const read = reads[name]?.at(-1);
            if (read)
                announce(`Carte - qui les demande, ${name}`, read.taches.join('\n'));
        }
        announce('Carte - les rates', missed.join('\n') || 'aucun');
        if ((reads['V0']?.length ?? 0) < 2 || (reads['V1']?.length ?? 0) < 2)
            throw new Error(`not enough launches read: ${missed.join(' ; ')}`);
    } finally {
        server.closeAllConnections();
        server.close();
        rmSync(template, { force: true, maxRetries: 20, recursive: true });
    }
});
