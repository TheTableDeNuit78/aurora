import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
    createServer as createHttpServer,
    type RequestListener,
    type Server,
} from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { buildAudioRelayArgs } from './audio-relay-args';

/*
 * 3R-FFMPEG-6-1-1-AUTRE-SOURCE-F5: the real ffmpeg with the relay's own
 * command, against a provider whose https certificate no authority signed
 * (the test certificate of web-backend, made for provider.example). The
 * 6.1.1 took it; the 9.1 refuses it, as the app does for the playlists.
 */
const FFMPEG = ffmpegPath && existsSync(ffmpegPath) ? ffmpegPath : null;
const CERTIFICATE = join(
    __dirname,
    '../../../../../web-backend/src/app/testing/provider-test'
);
const SLOW = 30_000;

let dir = '';
let film = Buffer.alloc(0);
const servers: Server[] = [];
const bases: Record<'http' | 'https', string> = { http: '', https: '' };
const before = process.env.IPTVNATOR_ALLOW_INSECURE_TLS;

/** The relay's MP4 of the film at `url`: its size, and what ffmpeg said. */
function relay(url: string): Promise<{ bytes: number; said: string }> {
    return new Promise((resolve, reject) => {
        const child = spawn(FFMPEG ?? '', buildAudioRelayArgs({ url }), {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let bytes = 0;
        let said = '';
        child.stdout.on('data', (chunk: Buffer) => (bytes += chunk.length));
        child.stderr.on('data', (chunk: Buffer) => (said += chunk));
        child.once('error', reject);
        child.once('close', () => resolve({ bytes, said }));
    });
}

async function listen(server: Server): Promise<string> {
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    return `127.0.0.1:${(server.address() as AddressInfo).port}/film.mkv`;
}

beforeAll(async () => {
    if (!FFMPEG) throw new Error('ffmpeg-static is missing: pnpm install');
    dir = mkdtempSync(join(tmpdir(), 'aurora-relay-certificate-'));
    const file = join(dir, 'film.mkv');
    const inputs = [
        ['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10'],
        ['-f', 'lavfi', '-i', 'sine=frequency=440'],
    ].flat();
    const codecs = ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'ac3'];
    const made = spawnSync(
        FFMPEG,
        ['-loglevel', 'error', ...inputs, '-t', '1', ...codecs, file],
        { encoding: 'utf8', windowsHide: true }
    );
    if (made.status !== 0) throw new Error(`no film: ${made.stderr}`);
    film = readFileSync(file);
    const answer: RequestListener = (_, response) => {
        response.writeHead(200, {
            'Content-Type': 'video/x-matroska',
            'Content-Length': film.length,
        });
        response.end(film);
    };
    bases.http = `http://${await listen(createHttpServer(answer))}`;
    const pair = {
        cert: readFileSync(`${CERTIFICATE}.pem`),
        key: readFileSync(`${CERTIFICATE}.key`),
    };
    bases.https = `https://${await listen(createHttpsServer(pair, answer))}`;
}, SLOW);

afterEach(() => {
    if (before === undefined) delete process.env.IPTVNATOR_ALLOW_INSECURE_TLS;
    else process.env.IPTVNATOR_ALLOW_INSECURE_TLS = before;
});

afterAll(async () => {
    for (const server of servers) {
        server.closeAllConnections();
        await new Promise((closed) => server.close(closed));
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('the relay against a provider whose certificate is not valid', () => {
    it(
        'refuses it, and says why',
        async () => {
            delete process.env.IPTVNATOR_ALLOW_INSECURE_TLS;
            const { bytes, said } = await relay(bases.https);
            expect(said).toMatch(/certificate/i);
            expect(bytes).toBe(0);
        },
        SLOW
    );

    it(
        'reads it once IPTVNATOR_ALLOW_INSECURE_TLS allows it',
        async () => {
            process.env.IPTVNATOR_ALLOW_INSECURE_TLS = '1';
            const { bytes, said } = await relay(bases.https);
            expect(said).toBe('');
            expect(bytes).toBeGreaterThan(1000);
        },
        SLOW
    );

    it(
        'still reads an http provider with that same setting',
        async () => {
            process.env.IPTVNATOR_ALLOW_INSECURE_TLS = '1';
            const { bytes, said } = await relay(bases.http);
            expect(said).toBe('');
            expect(bytes).toBeGreaterThan(1000);
        },
        SLOW
    );
});
