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
        if (request.url?.startsWith('/movie/')) {
            const { port } = server.address() as AddressInfo;
            dire('SERVEUR renvoie ailleurs (302)');
            response.writeHead(302, { location: `http://localhost:${port}/parti/1.webm` });
            response.end();
            return;
        }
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
    await new Promise<void>((ok) => server.listen(0, ok));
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
                const bouts = Array.from({ length: buffered.length }, (_, i) =>
                    `${buffered.start(i).toFixed(1)}-${buffered.end(i).toFixed(1)}`
                ).join(' ');
                return `à ${currentTime.toFixed(1)} s, gardé [${bouts}]`;
            };
            const dire = (quoi: string) =>
                vu.push({ t: Date.now(), quoi: `page ${quoi}, ${etat()}` });
            const noms =
                'playing waiting stalled suspend error ended seeking seeked abort emptied';
            for (const nom of noms.split(' '))
                video.addEventListener(nom, () => dire(nom));
            new PerformanceObserver((liste) => {
                for (const entree of liste.getEntries()) {
                    const { responseEnd } = entree as PerformanceResourceTiming;
                    const retard = Math.round(performance.now() - responseEnd);
                    dire(`REQUÊTE FINIE (dite ${retard} ms après) ${new URL(entree.name).pathname} « ${(entree as PerformanceResourceTiming).initiatorType} »`);
                    for (const ms of [50, 150, 250]) setTimeout(() => dire(`${ms} ms après la fin`), ms);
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

test.describe('SONDE 2 : redirigé, un retour en arrière, une coupure après un saut', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium');

    for (const { nom, retour } of [
        { nom: 'retour', retour: true },
        { nom: 'saut-puis-coupe', retour: false },
    ])
        test(nom, async ({ page }, testInfo) => {
            test.setTimeout(120_000);
            const serveur = await fournisseur(clip());
            const aller = (seconde: number) => {
                serveur.lignes.push({ t: Date.now(), quoi: `--- un saut à ${seconde} s` });
                return page.evaluate(`document.querySelector("video").currentTime = ${seconde}`);
            };
            try {
                const film = await ouvrir(page, serveur.url, false);
                await expect.poll(film.seconde, { timeout: 30_000 }).toBeGreaterThan(4);
                await aller(40);
                await expect.poll(film.seconde, { timeout: 20_000 }).toBeGreaterThan(42);
                if (retour) {
                    // Le téléchargement repart de là où il s'était arrêté et rejoint 40 s.
                    await aller(5);
                    await page.waitForTimeout(20_000);
                } else {
                    serveur.couper('rst');
                    await page.waitForTimeout(4_000);
                }
                await montrer(page, nom, [...serveur.lignes, ...(await film.vu())], testInfo.outputPath(`sonde2-${nom}.png`));
            } finally {
                serveur.fermer();
            }
        });
});
