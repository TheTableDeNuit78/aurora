// THROWAWAY (window 5, 25 Dec 2026), never on master. On Hugo's PC, twelve
// more changes follow the closing of the TV guide than the day before, the last
// about 220 ms later, with the animations only: which elements are they? Only
// the names count here, never the milliseconds of a GitHub machine.
import { writeFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import type { APIRequestContext, Page } from '@playwright/test';
import sharp = require('sharp');
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

const TOURS = 8;
const MODES = ['avec', 'sans'] as const;
const GESTES = ['fermer', 'refermer'] as const;
type Mode = (typeof MODES)[number];
type Geste = (typeof GESTES)[number];

interface Change {
    readonly ms: number;
    readonly quoi: string;
    /** Seen on the screen, as the PC's probe counts it. */
    readonly vu: boolean;
}
interface Releve {
    readonly contenu: number;
    readonly changements: readonly Change[];
    /** Transitions, animations and scrolls: what may bring the changes. */
    readonly autour: readonly Change[];
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** In the page: Escape as measure-direct-guide.cjs sends it, then every change. */
function fermerEtNoter(): Promise<Releve> {
    const GUIDE = 'app-epg-guide';
    const vis = (e: Element | null): boolean => {
        if (!e?.isConnected) return false;
        const r = e.getBoundingClientRect();
        if (
            !(r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0) ||
            r.top >= innerHeight ||
            r.left >= innerWidth
        )
            return false;
        for (
            let n: Element | null = e;
            n && n !== document.body;
            n = n.parentElement
        ) {
            const s = getComputedStyle(n);
            if (
                s.visibility === 'hidden' ||
                s.display === 'none' ||
                Number(s.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const nom = (n: Node | null): string => {
        if (!(n instanceof Element)) return n?.nodeName ?? '?';
        const id =
            n.getAttribute('data-test-id') ?? n.getAttribute('data-testid');
        return `${[n.localName, ...Array.from(n.classList).slice(0, 3)].join('.')}${id ? `[${id}]` : ''}`;
    };
    const chemin = (n: Node): string => {
        const bouts: string[] = [];
        for (
            let e = n instanceof Element ? n : n.parentElement;
            e && e !== document.body && bouts.length < 5;
            e = e.parentElement
        )
            bouts.push(nom(e));
        return bouts.join(' < ') || 'body';
    };
    const guide = Array.from(document.querySelectorAll(GUIDE)).find(vis);
    if (!guide) throw new Error('no guide on the page');
    return new Promise((fini) => {
        const t0 = performance.now();
        const ms = () => Math.round(performance.now() - t0);
        const attente: { e: Element | null; ms: number; quoi: string }[] = [];
        const changements: Change[] = [];
        const autour: Change[] = [];
        let contenu = -1;
        const noter = (n: Node, quoi: string) =>
            attente.push({
                e: n instanceof Element ? n : n.parentElement,
                ms: ms(),
                quoi,
            });
        const guet = new MutationObserver((liste) => {
            for (const m of liste) {
                if (m.type === 'attributes')
                    noter(
                        m.target,
                        `${m.attributeName} dans ${chemin(m.target)}`
                    );
                if (m.type === 'characterData')
                    noter(m.target, `texte dans ${chemin(m.target)}`);
                for (const n of Array.from(m.addedNodes))
                    if (
                        n instanceof Element ||
                        (n instanceof Text && n.data.trim())
                    )
                        noter(n, `+ ${nom(n)} dans ${chemin(m.target)}`);
                if (m.removedNodes.length && !m.addedNodes.length)
                    noter(
                        m.target,
                        `- ${Array.from(m.removedNodes).map(nom).join(' ')} dans ${chemin(m.target)}`
                    );
            }
        });
        const ecouter = (e: Event) => {
            const cible = e.target instanceof Element ? e.target : null;
            const quelle =
                e instanceof TransitionEvent
                    ? e.propertyName
                    : e instanceof AnimationEvent
                      ? e.animationName
                      : '';
            autour.push({
                ms: ms(),
                quoi: `${e.type} ${quelle} ${cible ? chemin(cible) : 'la page'}`,
                vu: vis(cible),
            });
        };
        const genres = [
            'transitionrun',
            'transitionend',
            'animationstart',
            'animationend',
            'scroll',
            'focusin',
        ];
        for (const g of genres) document.addEventListener(g, ecouter, true);
        const tour = () => {
            for (const { e, ms: quand, quoi } of attente.splice(0))
                changements.push({ ms: quand, quoi, vu: vis(e) });
            if (
                contenu < 0 &&
                !Array.from(document.querySelectorAll(GUIDE)).some(vis)
            ) {
                contenu = ms();
                guet.observe(document.body, {
                    subtree: true,
                    childList: true,
                    characterData: true,
                    attributes: true,
                    attributeFilter: [
                        'aria-pressed',
                        'aria-checked',
                        'aria-expanded',
                        'aria-selected',
                    ],
                });
            }
            if (ms() < 2500) {
                requestAnimationFrame(tour);
                return;
            }
            guet.disconnect();
            for (const g of genres)
                document.removeEventListener(g, ecouter, true);
            fini({ contenu, changements, autour });
        };
        const la =
            document.activeElement && document.activeElement !== document.body
                ? document.activeElement
                : guide;
        la.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                code: 'Escape',
                keyCode: 27,
                bubbles: true,
                cancelable: true,
            })
        );
        requestAnimationFrame(tour);
    });
}

/** A click from the page, like the PC's probe: no mouse, no focus. */
async function toucher(page: Page, sur: string): Promise<void> {
    await page
        .locator(sur)
        .first()
        .evaluate((e) => (e as HTMLElement).click());
}

async function ouvrir(page: Page): Promise<void> {
    await toucher(page, '[data-test-id="xtream-epg-guide"]');
    await expect(page.locator('app-epg-guide-row').first()).toBeVisible({
        timeout: 30_000,
    });
    await pause(1500);
}

/** The guide's own menu before the first closing, as in the PC's suite. */
async function passerParLeMenu(page: Page): Promise<void> {
    await toucher(page, '.guide-toolbar__display');
    const serre = page.locator('.guide-toolbar__menu-density').first();
    await expect(serre).toBeVisible();
    await pause(500);
    for (const sur of [
        '.guide-toolbar__menu-density',
        '.guide-toolbar__menu-density',
        '.guide-toolbar__menu-epg',
        '.guide-toolbar__menu-epg',
    ]) {
        await toucher(page, sur);
        await pause(500);
    }
    await page.evaluate(() =>
        (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                code: 'Escape',
                keyCode: 27,
                bubbles: true,
                cancelable: true,
            })
        )
    );
    await expect(serre).toBeHidden();
    await pause(1200);
}

/** Two days of programmes for every channel. */
function programmes(chaines: readonly { epg_channel_id: string }[]): string {
    const date = (ms: number) =>
        new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14);
    const debut = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 43_200_000;
    const lignes = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>'];
    for (const { epg_channel_id: id } of chaines)
        lignes.push(
            `<channel id="${id}"><display-name>${id}</display-name></channel>`
        );
    for (const [n, { epg_channel_id: id }] of chaines.entries())
        for (let t = debut, i = 0; t < debut + 2 * 86_400_000; i++) {
            const duree = (25 + ((n * 7 + i * 13) % 15) * 5) * 60_000;
            lignes.push(
                `<programme start="${date(t)} +0000" stop="${date(t + duree)} +0000" channel="${id}"><title>Magazine ${id} ${i}</title></programme>`
            );
            t += duree;
        }
    return [...lignes, '</tv>'].join('\n');
}

async function importer(page: Page, request: APIRequestContext) {
    const reponse = await request.get(
        `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_live_streams`
    );
    const xmltv = await createMutableTextServer(
        programmes((await reponse.json()) as { epg_channel_id: string }[]),
        {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/guide.xml',
        }
    );
    await page.evaluate(
        (url) => window.electron.forceFetchEpg(url),
        xmltv.resourceUrl
    );
    await xmltv.close();
    await openSettings(page);
    await openSettingsSection(page, 'epg');
    const dabord = page
        .getByTestId('toggle-prefer-uploaded-epg')
        .getByRole('switch');
    await dabord.click();
    await expect(dabord).toBeChecked();
    await saveSettings(page);
}

type Lus = Readonly<Record<Mode, readonly Releve[]>>;

/** One line per name: in how many closings, how many times, from when to when. */
function compter(
    lus: readonly Releve[],
    lire: (r: Releve) => readonly Change[]
): Map<string, string> {
    const noms = new Map<string, { tours: Set<number>; ms: number[] }>();
    for (const [n, r] of lus.entries())
        for (const { ms, quoi, vu } of lire(r)) {
            const cle = `${vu ? 'VU' : 'caché'} ${quoi}`;
            const un = noms.get(cle) ?? { tours: new Set(), ms: [] };
            un.tours.add(n);
            un.ms.push(ms);
            noms.set(cle, un);
        }
    return new Map(
        [...noms]
            .sort(([, a], [, b]) => Math.max(...b.ms) - Math.max(...a.ms))
            .map(([cle, { ms, tours }]) => [
                cle,
                `${tours.size}/${lus.length}, ${ms.length} fois, ${Math.min(...ms)} à ${Math.max(...ms)} ms`,
            ])
    );
}

function raconter(geste: Geste, lus: Lus): string[] {
    const lignes = [`== ${geste.toUpperCase()}`];
    for (const mode of MODES) {
        const dits = lus[mode].map(({ changements, contenu }) => {
            const vus = changements.filter(({ vu }) => vu);
            const dernier = vus.at(-1);
            return `${contenu}/${vus.length}/${dernier?.ms ?? '-'}`;
        });
        lignes.push(
            `${mode} animations, parti/changements vus/le dernier : ${dits.join(' ; ')}`
        );
    }
    const avec = compter(lus.avec, (r) => r.changements);
    const sans = compter(lus.sans, (r) => r.changements);
    lignes.push('-- AVEC LES ANIMATIONS SEULEMENT');
    for (const [cle, dit] of avec)
        if (!sans.has(cle)) lignes.push(`${dit} : ${cle}`);
    lignes.push('-- SANS LES ANIMATIONS SEULEMENT');
    for (const [cle, dit] of sans)
        if (!avec.has(cle)) lignes.push(`${dit} : ${cle}`);
    lignes.push('-- LES DEUX (avec | sans)');
    for (const [cle, dit] of avec)
        if (sans.has(cle)) lignes.push(`${dit} | ${sans.get(cle)} : ${cle}`);
    return lignes;
}

// A text in squares of four greys: GitHub hands an image back as a small JPEG,
// where long words can no longer be read (window 7's lire-carres.cjs reads it).
const LARGE = 137;
const HAUT = 136;
const COTE = 8;
async function ecrire(chemin: string, lignes: string[]): Promise<void> {
    writeFileSync(chemin.replace(/png$/, 'txt'), lignes.join('\n'));
    const place = Math.floor((LARGE * HAUT) / 4);
    let n = lignes.length;
    let serre = brotliCompressSync(Buffer.from(lignes.join('\n')));
    while (serre.length + 2 > place) {
        n = Math.floor(n * 0.95);
        serre = brotliCompressSync(
            Buffer.from(
                [...lignes.slice(0, n), `… ${lignes.length - n} de plus`].join(
                    '\n'
                )
            )
        );
    }
    const octets = Buffer.alloc(place);
    octets.writeUInt16BE(serre.length);
    serre.copy(octets, 2);
    const large = LARGE * COTE;
    const points = Buffer.alloc(large * HAUT * COTE);
    for (let i = 0; i < LARGE * HAUT; i++) {
        const gris = ((octets[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 85;
        const gauche = (i % LARGE) * COTE;
        const haut = Math.floor(i / LARGE) * COTE;
        for (let y = haut; y < haut + COTE; y++)
            points.fill(gris, y * large + gauche, y * large + gauche + COTE);
    }
    await sharp(points, {
        raw: { width: large, height: HAUT * COTE, channels: 1 },
    })
        .png()
        .toFile(chemin);
}

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    guideImporte: boolean
): Promise<void> {
    test.setTimeout(15 * 60_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const vides = (): Record<Mode, Releve[]> => ({ avec: [], sans: [] });
    const lus = { fermer: vides(), refermer: vides() };
    const lignes = [`guide importé : ${guideImporte}`];
    try {
        await page.setViewportSize({ width: 1264, height: 681 });
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        if (guideImporte) await importer(page, request);
        await page.getByTestId('bar-tab-live').click();
        const tuiles = page.locator(
            'app-grid-list.live-all-items-grid mat-card'
        );
        await expect(tuiles.first()).toBeVisible({ timeout: 30_000 });
        await tuiles.first().click();
        await expect(page.getByTestId('xtream-epg-guide')).toBeEnabled({
            timeout: 30_000,
        });
        await page.mouse.move(1, 1);
        await pause(3000);
        for (let tour = 0; tour < TOURS; tour++)
            for (const mode of tour % 2 ? [...MODES].reverse() : MODES) {
                // A GitHub machine may ask for less motion by itself.
                await page.emulateMedia({
                    reducedMotion: mode === 'sans' ? 'reduce' : 'no-preference',
                });
                for (const geste of GESTES) {
                    await ouvrir(page);
                    if (geste === 'fermer') await passerParLeMenu(page);
                    lus[geste][mode].push(await page.evaluate(fermerEtNoter));
                    await pause(500);
                }
            }
        for (const geste of GESTES) lignes.push(...raconter(geste, lus[geste]));
        for (const geste of GESTES) {
            lignes.push(`== AUTOUR DE ${geste.toUpperCase()}, avec`);
            for (const [cle, dit] of compter(lus[geste].avec, (r) => r.autour))
                lignes.push(`${dit} : ${cle}`);
        }
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('guide.png'), lignes);
        await closeElectronAppAndConfirmExit(app);
    }
    for (const geste of GESTES)
        for (const mode of MODES)
            expect(
                lus[geste][mode].map(({ contenu }) => contenu >= 0),
                `${geste}, ${mode}`
            ).toEqual(Array.from({ length: TOURS }, () => true));
}
