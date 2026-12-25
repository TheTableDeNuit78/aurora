import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, request as forwardRequest } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { xtreamMockServer } from './electron-test-fixtures';

// THROWAWAY (window 4, Dec 25): never on master. Window 5's portal, as it is:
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
    const etat = { muet: false, rythme: 'vrai' as Rythme, traces: [] as Trace[] };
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
    const amont = new URL(xtreamMockServer);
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
        const suite = forwardRequest(
            {
                headers: { ...demande.headers, host: amont.host },
                hostname: amont.hostname,
                method: demande.method,
                path: demande.url,
                port: amont.port,
            },
            (r) => {
                reponse.writeHead(r.statusCode ?? 502, r.headers);
                r.pipe(reponse);
            }
        );
        suite.on('error', () => reponse.destroy());
        demande.pipe(suite);
    });
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    return {
        etat,
        origine: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
}
