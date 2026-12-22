import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * SONDE, jamais commitée (3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1, 22 déc. 2026) :
 * quand un fournisseur ferme la connexion d'un film en pleine lecture, la
 * balise <video> redemande-t-elle la suite toute seule, et quand ? La page
 * peut-elle le voir avant (« resource timing »), et l'en empêcher ?
 * Aucun compte : un serveur local, un clip fabriqué. Les chiffres sortent dans
 * une image par cas.
 */

/** 60 s, assez lourd pour que Chromium ne le lise pas d'un coup. */
function clip(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-sonde-'));
    const file = join(dir, 'film.webm');
    try {
        execFileSync(
            ffmpeg,
            [
                ...['-hide_banner', '-loglevel', 'error'],
                ...['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15'],
                ...['-f', 'lavfi', '-i', 'sine=frequency=440'],
                ...['-t', '60', '-c:v', 'libvpx', '-b:v', '500k'],
                ...['-deadline', 'realtime', '-g', '30'],
                ...['-c:a', 'libopus', '-b:a', '32k'],
                ...['-cues_to_front', '1', file],
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

interface Ligne {
    readonly t: number;
    readonly quoi: string;
}

/** Un vrai serveur : le film à trois fois sa vitesse, qu'on coupe net. */
async function fournisseur(film: Buffer) {
    const lignes: Ligne[] = [];
    const dire = (quoi: string) => lignes.push({ t: Date.now(), quoi });
    let demandes = 0;
    let courante: ServerResponse | null = null;
    const pas = Math.ceil((film.length / 60) * 0.3);
    const server = createServer((request, response) => {
        const numero = ++demandes;
        const debut = Number(
            /^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0
        );
        dire(`SERVEUR demande ${numero} depuis l'octet ${debut}`);
        response.writeHead(206, {
            'accept-ranges': 'bytes',
            'content-type': 'video/webm',
            'content-length': film.length - debut,
            'content-range': `bytes ${debut}-${film.length - 1}/${film.length}`,
        });
        courante = response;
        let lu = debut;
        const envoi = setInterval(() => {
            // La page ne lit plus : on attend, comme un vrai serveur.
            if (response.writableNeedDrain) return;
            if (lu >= film.length) {
                clearInterval(envoi);
                response.end();
                return;
            }
            response.write(film.subarray(lu, lu + pas));
            lu += pas;
        }, 100);
        response.on('close', () => {
            clearInterval(envoi);
            dire(
                `SERVEUR demande ${numero} finie à l'octet ${Math.min(lu, film.length)}` +
                    (response.writableFinished ? ' (entière)' : ' (coupée)')
            );
        });
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const { port } = server.address() as AddressInfo;
    return {
        url: `http://127.0.0.1:${port}/movie/u/p/1.webm`,
        lignes,
        demandes: () => demandes,
        /** `fin` : fermée proprement (FIN) ; `rst` : d'un coup (RST). */
        couper: (facon: 'fin' | 'rst') => {
            const socket = courante?.socket as Socket | null;
            dire(`SERVEUR coupe (${facon})`);
            if (facon === 'rst') socket?.resetAndDestroy();
            else socket?.end();
        },
        fermer: () => {
            server.closeAllConnections();
            server.close();
        },
    };
}

/** Le film dans une page nue, ce qu'elle voit noté avec l'heure. */
async function ouvrir(page: Page, url: string, parade: boolean) {
    await page.setContent('<video muted autoplay width="320"></video>');
    await page.evaluate(
        ({ url, parade }) => {
            const video = document.querySelector('video') as HTMLVideoElement;
            const vu: { t: number; quoi: string }[] = [];
            (window as unknown as { vu: typeof vu }).vu = vu;
            const etat = () => {
                const { buffered, currentTime } = video;
                const bout = buffered.length
                    ? buffered.end(buffered.length - 1).toFixed(1)
                    : '-';
                return `à ${currentTime.toFixed(1)} s, gardé jusqu'à ${bout} s`;
            };
            const dire = (quoi: string) =>
                vu.push({ t: Date.now(), quoi: `page ${quoi}, ${etat()}` });
            const noms =
                'playing waiting stalled suspend error ended seeking seeked abort emptied';
            for (const nom of noms.split(' '))
                video.addEventListener(nom, () => dire(nom));
            new PerformanceObserver((liste) => {
                for (const entree of liste.getEntries()) {
                    if (!entree.name.includes('/movie/')) continue;
                    const { responseEnd } = entree as PerformanceResourceTiming;
                    const retard = Math.round(performance.now() - responseEnd);
                    dire(`REQUÊTE FINIE (dite ${retard} ms après)`);
                    if (!parade || !video.currentSrc) continue;
                    video.removeAttribute('src');
                    video.load();
                    dire('PARADE : le film lâché');
                }
            }).observe({ type: 'resource', buffered: true });
            video.src = url;
        },
        { url, parade }
    );
    const seconde = () =>
        page.evaluate(() => document.querySelector('video')?.currentTime ?? 0);
    return {
        seconde,
        vu: () =>
            page.evaluate(() => (window as unknown as { vu: Ligne[] }).vu),
    };
}

/** Les deux journaux dans l'ordre, dans une image (tout ce qui revient). */
async function montrer(
    page: Page,
    titre: string,
    lignes: readonly Ligne[],
    chemin: string
) {
    const suite = [...lignes].sort((a, b) => a.t - b.t);
    const zero =
        suite.find(({ quoi }) => quoi.includes('coupe (')) ?? suite[0];
    const texte = suite
        .map(({ t, quoi }) => `${String(t - zero.t).padStart(7)} ms  ${quoi}`)
        .join('\n');
    await page.setContent('<h3></h3><pre style="font:13px monospace"></pre>');
    await page.evaluate(
        ({ titre, texte }) => {
            (document.querySelector('h3') as HTMLElement).textContent = titre;
            (document.querySelector('pre') as HTMLElement).textContent = texte;
        },
        { titre, texte }
    );
    await page.screenshot({ path: chemin, fullPage: true });
}

test.describe('SONDE : un film coupé en pleine lecture', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium');

    /**
     * `redemande` : ce que l'app ferait au PC de la suite redemandée par le
     * lecteur (`webRequest`), joué ici par la route de Playwright : la retenir
     * 2,5 s puis la laisser partir (la place est libre), ou l'annuler chaque
     * fois (elle est prise).
     */
    const cas = [
        { nom: 'fin', facon: 'fin', parade: false, redemande: '' },
        { nom: 'rst', facon: 'rst', parade: false, redemande: '' },
        { nom: 'parade-fin', facon: 'fin', parade: true, redemande: '' },
        { nom: 'parade-rst', facon: 'rst', parade: true, redemande: '' },
        { nom: 'retenue', facon: 'rst', parade: false, redemande: 'retenir' },
        { nom: 'annulee', facon: 'rst', parade: false, redemande: 'annuler' },
    ] as const;
    for (const { nom, facon, parade, redemande } of cas) {
        test(`coupé : ${nom}`, async ({ page }, testInfo) => {
            test.setTimeout(120_000);
            const serveur = await fournisseur(clip());
            try {
                const film = await ouvrir(page, serveur.url, parade);
                await expect
                    .poll(film.seconde, { timeout: 30_000 })
                    .toBeGreaterThan(5);
                if (redemande)
                    await page.route('**/movie/**', async (route) => {
                        const dire = (quoi: string) =>
                            serveur.lignes.push({ t: Date.now(), quoi });
                        dire(`APP redemande vue, ${redemande}`);
                        if (redemande === 'annuler')
                            return route.abort('blockedbyclient');
                        await new Promise((ok) => setTimeout(ok, 2_500));
                        dire('APP redemande lâchée');
                        return route.continue();
                    });
                const avant = serveur.demandes();
                serveur.couper(facon);
                // Annulée, le lecteur en refait 30 avant sa panne : ~31 s.
                const attente = redemande === 'annuler' ? 45_000 : 8_000;
                await page.waitForTimeout(attente);
                const lignes = [...serveur.lignes, ...(await film.vu())];
                await montrer(
                    page,
                    `${nom} : ${serveur.demandes() - avant} demande(s) de plus en ${attente / 1000} s`,
                    lignes,
                    testInfo.outputPath(`sonde-${nom}.png`)
                );
            } finally {
                serveur.fermer();
            }
        });
    }

    test('sans coupure : un saut, une pause de 20 s, la fin', async ({
        page,
    }, testInfo) => {
        test.setTimeout(120_000);
        const serveur = await fournisseur(clip());
        try {
            const film = await ouvrir(page, serveur.url, false);
            const faire = (quoi: string, code: string) => {
                serveur.lignes.push({ t: Date.now(), quoi: `--- ${quoi}` });
                return page.evaluate(code);
            };
            await expect
                .poll(film.seconde, { timeout: 30_000 })
                .toBeGreaterThan(4);
            await faire(
                'un saut à 40 s',
                'document.querySelector("video").currentTime = 40'
            );
            await expect
                .poll(film.seconde, { timeout: 20_000 })
                .toBeGreaterThan(42);
            await faire(
                'en pause',
                'document.querySelector("video").pause()'
            );
            await page.waitForTimeout(20_000);
            await faire(
                'relancé',
                'void document.querySelector("video").play()'
            );
            await page.waitForTimeout(22_000);
            await montrer(
                page,
                'sans coupure',
                [...serveur.lignes, ...(await film.vu())],
                testInfo.outputPath('sonde-sans-coupure.png')
            );
        } finally {
            serveur.fermer();
        }
    });
});
