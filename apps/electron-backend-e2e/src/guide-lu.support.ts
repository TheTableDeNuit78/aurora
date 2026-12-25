import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    expect,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import { liveChannels } from './xtream-live-format.fixture';

// THROWAWAY (window 5, Dec 25): never on master. Window 5's portal, as it is:
// the mock one, its live channel a real stream whose pieces come at the pace of
// the real provider. « muet »: a channel's list is never answered.
const MORCEAU = 4;
const FENETRE = 6;

type Rythme = 'vrai' | 'rien';
interface Trace {
    quoi: string;
    /** En ms de l'horloge murale, comme `performance.timeOrigin`. */
    a: number;
}
const maintenant = () => performance.timeOrigin + performance.now();

export function fabriquer(dossier: string): Buffer[] {
    mkdirSync(dossier, { recursive: true });
    execFileSync(
        require('ffmpeg-static') as string,
        [
            ...['-hide_banner', '-loglevel', 'error'],
            ...['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25'],
            ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'],
            ...['-t', '40', '-c:v', 'libx264', '-preset', 'veryfast'],
            ...['-pix_fmt', 'yuv420p', '-g', '50', '-keyint_min', '50'],
            ...['-sc_threshold', '0', '-b:v', '4300k', '-minrate', '4300k'],
            ...['-maxrate', '4300k', '-bufsize', '4300k'],
            ...['-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', '-b:a', '128k'],
            ...['-f', 'hls', '-hls_time', String(MORCEAU)],
            ...['-hls_list_size', '0', '-hls_segment_filename'],
            join(dossier, 'm%02d.ts'),
            join(dossier, 'liste.m3u8'),
        ],
        { stdio: 'pipe', windowsHide: true }
    );
    return readdirSync(dossier)
        .filter((f) => f.endsWith('.ts'))
        .sort()
        .map((f) => readFileSync(join(dossier, f)));
}

const PALIERS = [
    [55, 0],
    [115, 128 * 1024],
    [162, 512 * 1024],
];
function octetsVenus(ms: number): number {
    const i = PALIERS.findIndex(([t]) => ms < t);
    if (i === 0) return 0;
    const [t0, o0] = PALIERS[(i < 0 ? PALIERS.length : i) - 1];
    if (i < 0) return Math.floor(o0 + ((ms - t0) / 1000) * 17e6);
    const [t1, o1] = PALIERS[i];
    return Math.floor(o0 + ((o1 - o0) * (ms - t0)) / (t1 - t0));
}

export async function fournisseur(morceaux: Buffer[]) {
    const etat = { emissions: 0, muet: false, rythme: 'vrai' as Rythme, traces: [] as Trace[] };
    const noter = (quoi: string) => etat.traces.push({ quoi, a: maintenant() });
    const tete = {
        'Access-Control-Allow-Origin': '*',
        'Timing-Allow-Origin': '*',
        'Cache-Control': 'no-store',
    };
    const liste = () => {
        const dernier = Math.floor(Date.now() / 1000 / MORCEAU);
        const premier = dernier - FENETRE + 1;
        const n = morceaux.length;
        const lignes = [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            `#EXT-X-TARGETDURATION:${MORCEAU}`,
            `#EXT-X-MEDIA-SEQUENCE:${premier}`,
            `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.ceil(premier / n)}`,
        ];
        for (let i = premier; i <= dernier; i++) {
            if (i % n === 0 && i !== premier)
                lignes.push('#EXT-X-DISCONTINUITY');
            lignes.push(`#EXTINF:${MORCEAU}.000,`, `piece-${i}.ts`);
        }
        return `${lignes.join('\n')}\n`;
    };
    const verser = (octets: Buffer, reponse: ServerResponse) => {
        reponse.writeHead(200, {
            ...tete,
            'Content-Type': 'video/mp2t',
            'Content-Length': octets.length,
        });
        if (etat.rythme === 'rien') {
            noter('serveur : 1er octet');
            reponse.end(octets);
            return;
        }
        const debut = performance.now();
        let place = 0;
        const horloge = setInterval(() => {
            const permis = Math.min(
                octets.length,
                octetsVenus(performance.now() - debut)
            );
            if (permis > place) {
                if (!place) noter('serveur : 1er octet');
                if (place < 131072 && permis >= 131072)
                    noter('serveur : 128 Ko partis');
                if (place < 524288 && permis >= 524288)
                    noter('serveur : 512 Ko partis');
                reponse.write(octets.subarray(place, permis));
                place = permis;
            }
            if (place < octets.length) return;
            clearInterval(horloge);
            reponse.end();
        }, 5);
        reponse.on('close', () => clearInterval(horloge));
    };
    let origine = '';
    const serveur = createServer((demande, reponse) => {
        const chemin = (demande.url ?? '/').split('?')[0];
        if (chemin.startsWith('/live/')) {
            const m = /piece-(\d+)\.ts$/.exec(chemin);
            if (m) {
                noter('serveur : morceau demandé');
                verser(morceaux[Number(m[1]) % morceaux.length], reponse);
                return;
            }
            noter('serveur : liste demandée');
            if (etat.muet) return;
            reponse
                .writeHead(200, {
                    ...tete,
                    'Content-Type': 'application/vnd.apple.mpegurl',
                })
                .end(liste());
            return;
        }
        const url = demande.url ?? '/';
        if (/action=get_(short_epg|simple_data_table)(&|$)/.test(url))
            etat.emissions++;
        void repondre(url, origine, reponse).catch(() => reponse.destroy());
    });
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    origine = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    return {
        etat,
        origine,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
}

/** What is kept of the big account: as many channels as Hugo's, one shelf of the rest. */
const GARDEES = { live: 22, series: 1, vod: 1 } as const;
/** The channels of each category this PC has a guide of, an hour a programme. */
const GUIDEES = 40;
const HEURES = 30;
const COMPTE = 'username=performance&password=performance';
interface Chaine {
    category_id: string;
    epg_channel_id: string;
}

const demander = async <T>(action: string): Promise<T> =>
    (
        await fetch(
            `${xtreamMockServer}/player_api.php?${COMPTE}&action=${action}`
        )
    ).json() as Promise<T>;
const categories = new Map<string, Promise<Set<string>>>();
/** The categories kept of one kind, asked once. */
function gardees(sorte: keyof typeof GARDEES): Promise<Set<string>> {
    const deja = categories.get(sorte);
    if (deja) return deja;
    const lues = demander<{ category_id: string }[]>(
        `get_${sorte}_categories`
    ).then(
        (toutes) =>
            new Set(
                toutes
                    .slice(0, GARDEES[sorte])
                    .map(({ category_id }) => category_id)
            )
    );
    categories.set(sorte, lues);
    return lues;
}

/** The guide this PC is given: every hour from yesterday to tomorrow. */
async function guideDuPc(): Promise<string> {
    const garde = await gardees('live');
    const compte = new Map<string, number>();
    const ids: string[] = [];
    for (const { category_id, epg_channel_id } of await demander<Chaine[]>(
        'get_live_streams'
    )) {
        const n = compte.get(category_id) ?? 0;
        if (!garde.has(category_id) || n >= GUIDEES) continue;
        compte.set(category_id, n + 1);
        ids.push(epg_channel_id);
    }
    const heure = 3_600_000;
    const debut = Math.floor(Date.now() / heure) - HEURES;
    const date = (h: number) =>
        `${new Date(h * heure)
            .toISOString()
            .replace(/[-:T]/g, '')
            .slice(0, 14)} +0000`;
    const lignes = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>'];
    for (const id of ids)
        lignes.push(
            `<channel id="${id}"><display-name>${id}</display-name></channel>`
        );
    for (const id of ids)
        for (let h = debut; h < debut + 2 * HEURES; h++)
            lignes.push(
                `<programme channel="${id}" start="${date(h)}" stop="${date(h + 1)}"><title>Une émission de ${h % 24} h</title><desc>Ce que ce PC en sait.</desc></programme>`
            );
    lignes.push('</tv>');
    return lignes.join('\n');
}

/** The mock portal's answers, cut to the size of the real account. */
async function repondre(
    url: string,
    origine: string,
    reponse: ServerResponse
): Promise<void> {
    if (url.startsWith('/affiche/')) {
        reponse
            .writeHead(200, {
                'cache-control': 'public, max-age=86400',
                'content-type': 'image/png',
            })
            .end(
                readFileSync(
                    join(
                        workspaceRoot,
                        'apps/web/src/assets/icons/android-chrome-512x512.png'
                    )
                )
            );
        return;
    }
    if (url.startsWith('/guide-du-pc.xml')) {
        const guide = await guideDuPc();
        reponse
            .writeHead(200, { 'content-type': 'application/xml; charset=utf-8' })
            .end(guide);
        return;
    }
    const lue = await fetch(`${xtreamMockServer}${url}`);
    let texte = await lue.text();
    const liste =
        /action=get_(live|vod|series)(?:_(categories|streams))?(?:&|$)/.exec(
            url
        );
    if (liste && texte.startsWith('[')) {
        const garde = await gardees(liste[1] as keyof typeof GARDEES);
        let n = 0;
        texte = JSON.stringify(
            (JSON.parse(texte) as Record<string, unknown>[])
                .filter(({ category_id }) => garde.has(String(category_id)))
                .map((un) =>
                    liste[2] === 'categories'
                        ? un
                        : {
                              ...un,
                              name: `FR - ${un['name']}`,
                              ...(un['stream_icon'] === ''
                                  ? {
                                        stream_icon: `${origine}/affiche/${++n}`,
                                    }
                                  : {}),
                          }
                )
        );
    }
    reponse
        .writeHead(lue.status, {
            'content-type':
                lue.headers.get('content-type') ?? 'application/json',
        })
        .end(texte.replaceAll('https://picsum.photos/seed/', `${origine}/affiche/`));
}

export type GuidePortal = Awaited<ReturnType<typeof fournisseur>>;

/** In the Settings, as he would: a guide kept twelve hours, never read again at a launch. */
export async function readGuideOnThisPc(
    page: Page,
    origine: string
): Promise<string> {
    await openSettings(page);
    await openSettingsSection(page, 'epg');
    await page.getByRole('button', { name: 'Add EPG source' }).click();
    await page
        .locator('.epg-source-row input')
        .fill(`${origine}/guide-du-pc.xml`);
    await saveSettings(page);
    const garde = await gardees('live');
    const ids = (await demander<Chaine[]>('get_live_streams'))
        .filter(({ category_id }) => garde.has(category_id))
        .filter((_, i) => i % 1000 === GUIDEES - 1)
        .map(({ epg_channel_id }) => epg_channel_id);
    const lues = () =>
        page.evaluate(async (channelIds) => {
            const heure = 3_600_000;
            const rows = await window.electron.getEpgProgramsForChannels({
                channelIds,
                fromMs: Date.now() - 6 * heure,
                toMs: Date.now() + 6 * heure,
            });
            return Object.values(rows).filter(({ length }) => length > 5)
                .length;
        }, ids);
    await expect
        .poll(lues, { intervals: [1000], timeout: 180_000 })
        .toBe(ids.length);
    await pause(3000);
    return `${ids.length} catégories avec leur guide sur ce PC`;
}

export const GUIDE_GESTURES: Record<string, string[]> = {
    chaine: ['chaine-lancer', 'chaine-autre'],
    guide: [
        'guide-ouvrir',
        'guide-plein',
        'chaine-lancer',
        'repos-tout',
        'repos-chaine',
    ],
};
const GUIDE = '[data-test-id="xtream-epg-guide"]';
const IDLE_ROW =
    'app-live-stream-layout .sidebar app-portal-channels-list [data-test-id="channel-item"]:not(.active)';
const CATEGORY = 'app-workspace-context-panel .category-item:visible';
/** Clicked again, it leaves for « Tout »: the rows of the whole account. */
const CHOSEN =
    'app-workspace-context-panel .category-item[aria-current="true"]:visible';
interface GuideTimes {
    /** From the pointer down to the frame with what was asked. */
    content: number;
    /** The guide alone: to the frame where each row on screen has a programme. */
    full: number;
    rows: number;
}
interface GuideStep {
    ecran: string;
    tour: number;
    contenu?: number;
    complet?: number;
    erreur?: string;
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Direct, on its first category. */
async function openLive(page: Page): Promise<void> {
    await page.locator('[data-test-id="bar-tab-live"]').first().click();
    await page
        .locator('app-grid-list mat-card.grid-card--tile')
        .first()
        .waitFor({ timeout: 30_000 });
    await pause(1500);
    const numbered = page
        .locator(CATEGORY)
        .filter({ hasText: /Performance/u })
        .first();
    if (!(await numbered.isVisible()))
        await page
            .locator('.category-group__head[aria-expanded="false"]')
            .first()
            .click({ timeout: 5000 });
    await numbered.click({ timeout: 10_000 });
    await expect(liveChannels(page).nth(2)).toBeVisible({ timeout: 20_000 });
    await page.mouse.move(1, 1);
    await pause(1500);
}

/** The mouse over it, then a real click; timed in the page itself (window 4's sonde). */
async function hoverThenClick(
    page: Page,
    target: ReturnType<Page['locator']>,
    asked: 'guide' | 'channel'
): Promise<GuideTimes> {
    await target.hover();
    await pause(600);
    await page.evaluate((asked) => {
        const probe = window as Window & { __played?: Promise<GuideTimes> };
        const video = () =>
            document.querySelector<HTMLVideoElement>(
                'app-web-player-view video'
            );
        const old = video();
        const source = old?.currentSrc;
        /** The rows on screen, and how many of them have a programme on screen. */
        const guide = () => {
            const rows = Array.from(
                document.querySelectorAll('app-epg-guide app-epg-guide-row')
            ).filter((row) => {
                const { bottom, height, top } = row.getBoundingClientRect();
                return height > 0 && bottom > 0 && top < innerHeight;
            });
            const filled = rows.filter((row) =>
                Array.from(
                    row.querySelectorAll('.epg-guide-row__block')
                ).some((one) => one.getBoundingClientRect().width > 0)
            );
            return { filled: filled.length, rows: rows.length };
        };
        const plays = () => {
            const now = video();
            return (
                !!now &&
                (now !== old || now.currentSrc !== source) &&
                now.readyState >= 2 &&
                !now.paused &&
                now.videoWidth > 0 &&
                now.currentTime > 0
            );
        };
        probe.__played = new Promise<GuideTimes>((done, fail) => {
            const start = (event: PointerEvent) => {
                const from = event.timeStamp;
                let content = 0;
                let full = 0;
                let rows = 0;
                const look = () => {
                    const now = performance.now() - from;
                    if (asked === 'channel') {
                        if (!content && plays()) content = full = now;
                    } else if (!full) {
                        const seen = guide();
                        if (!content && seen.filled) content = now;
                        if (seen.rows && seen.filled === seen.rows) {
                            full = now;
                            rows = seen.rows;
                        }
                    }
                    if (full && now > full + 900) {
                        done({ content, full, rows });
                        return;
                    }
                    if (now > 25_000) {
                        fail(
                            new Error(
                                `${asked}: never there, ${JSON.stringify(guide())}`
                            )
                        );
                        return;
                    }
                    requestAnimationFrame(look);
                };
                requestAnimationFrame(look);
            };
            addEventListener('pointerdown', start, {
                capture: true,
                once: true,
            });
        });
        // Read once the gesture is over: no unhandled rejection before.
        probe.__played.catch(() => undefined);
    }, asked);
    await target.click();
    const times = await page.evaluate(
        () => (window as Window & { __played?: Promise<GuideTimes> }).__played
    );
    if (!times) throw new Error('nothing timed');
    return times;
}

/**
 * The longest the page stands still from 1.5 to 4.5 s after a click: what is
 * read ahead starts 2 s after it, in the page's first quiet moment.
 */
const stoodStill = (page: Page): Promise<number> =>
    page.evaluate(
        () =>
            new Promise<number>((done) => {
                const from = performance.now();
                let last = from;
                let longest = 0;
                const look = () => {
                    const now = performance.now();
                    if (now > from + 1500)
                        longest = Math.max(longest, now - last);
                    last = now;
                    if (now > from + 4500) done(longest);
                    else requestAnimationFrame(look);
                };
                requestAnimationFrame(look);
            })
    );

async function closeGuide(page: Page): Promise<void> {
    await expect(async () => {
        await page.keyboard.press('Escape');
        await expect(page.locator('app-epg-guide')).toHaveCount(0, {
            timeout: 400,
        });
    }).toPass({ timeout: 10_000 });
    await page.mouse.move(1, 1);
    await pause(1500);
}

/** The provider's guide asked by each launch: before the guide, then by its end. */
const asked: Record<string, string[]> = {};
export const askedOfTheProvider = (): string =>
    Object.entries(asked)
        .map(([tree, counts]) => `${tree} ${counts.join(' ')}`)
        .join('\n');
let pictured = false;

const median = (values: number[]): number =>
    [...values].sort((a, b) => a - b)[values.length >> 1];

/** Direct, a channel, the guide twice, another channel; « chaine »: channels only. */
export async function playGuide(
    page: Page,
    steps: GuideStep[],
    portal: GuidePortal,
    tree: string,
    suite: string
): Promise<void> {
    const from = portal.etat.emissions;
    const since: number[] = [];
    const said = (ecran: string, tour: number, contenu: number, complet: number) =>
        steps.push({
            complet: Math.round(complet),
            contenu: Math.round(contenu),
            ecran,
            tour,
        });
    let stage = ['guide-ouvrir', 1] as [string, number];
    try {
        await page.setViewportSize({ height: 1009, width: 1920 });
        await openLive(page);
        stage = ['chaine-lancer', 1];
        const first = await hoverThenClick(
            page,
            liveChannels(page).nth(2),
            'channel'
        );
        said('chaine-lancer', 1, first.content, first.full);
        await page.mouse.move(1, 1);
        // The two seconds of the reading ahead, its rest, and a margin.
        await pause(5000);
        if (suite === 'chaine') {
            for (const tour of [1, 2]) {
                stage = ['chaine-autre', tour];
                const times: number[] = [];
                for (const row of [1, 3, 5]) {
                    const { content } = await hoverThenClick(
                        page,
                        page.locator(IDLE_ROW).nth(row),
                        'channel'
                    );
                    times.push(content);
                    await page.mouse.move(1, 1);
                    await pause(2600);
                }
                said('chaine-autre', tour, median(times), median(times));
            }
            return;
        }
        for (const tour of [1, 2]) {
            since.push(portal.etat.emissions - from);
            stage = ['guide-ouvrir', tour];
            const { content, full } = await hoverThenClick(
                page,
                page.locator(GUIDE),
                'guide'
            );
            said('guide-ouvrir', tour, content, full);
            said('guide-plein', tour, full, full);
            if (tree === 'C' && !pictured) {
                pictured = true;
                await page.screenshot({
                    path: test.info().outputPath('ab-guide-plein.png'),
                });
            }
            await closeGuide(page);
        }
        since.push(portal.etat.emissions - from);
        stage = ['chaine-lancer', 2];
        const next = await hoverThenClick(
            page,
            page.locator(IDLE_ROW).nth(1),
            'channel'
        );
        said('chaine-lancer', 2, next.content, next.full);
        await page.mouse.move(1, 1);
        await pause(1500);
        // Two more channels of the category, then « Tout », then one of its channels.
        for (const tour of [1, 2]) {
            stage = ['repos-chaine', tour];
            await page
                .locator(IDLE_ROW)
                .nth(tour + 2)
                .click({ timeout: 10_000 });
            const still = await stoodStill(page);
            said('repos-chaine', tour, still, still);
        }
        for (const tour of [1, 2]) {
            stage = ['repos-tout', tour];
            await (tour === 1
                ? page.locator(CHOSEN).first()
                : page.locator(IDLE_ROW).nth(3)
            ).click({ timeout: 10_000 });
            const still = await stoodStill(page);
            said('repos-tout', tour, still, still);
            if (tour === 1) {
                await expect(page.locator(CHOSEN)).toHaveCount(0);
                if (tree === 'C')
                    await page.screenshot({
                        path: test.info().outputPath('ab-tout.png'),
                    });
            }
        }
    } catch (error) {
        steps.push({
            ecran: stage[0],
            erreur: (error as Error).message.split('\n')[0].slice(0, 200),
            tour: stage[1],
        });
        await page
            .screenshot({ path: test.info().outputPath('ab-panne.png') })
            .catch(() => undefined);
    }
    (asked[tree] ??= []).push(since.join('/') || 'x');
}
