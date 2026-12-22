import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { probePlaylistUrl, startsLikeM3u } from './playlist-url-probe';

/**
 * 3B-BIENVENUE-MAQUETTE (essai 23): the welcome checks a list while its
 * address is typed. The probe reads the first bytes only, then cuts the
 * request: a 5 MiB list is never downloaded to say « it is a list ».
 */
describe('probePlaylistUrl', () => {
    const chunk = Buffer.alloc(64 * 1024, 'a');
    let server: Server;
    let base: string;
    let written: number;
    let socketClosed: Promise<void>;
    let sockets: Set<Socket>;
    let handler: (req: IncomingMessage, res: ServerResponse) => void;

    beforeEach(async () => {
        written = 0;
        sockets = new Set();
        let markClosed: () => void = () => undefined;
        socketClosed = new Promise((resolve) => (markClosed = resolve));
        server = createServer((req, res) => handler(req, res));
        server.on('connection', (socket) => {
            sockets.add(socket);
            socket.on('close', () => {
                sockets.delete(socket);
                markClosed();
            });
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterEach(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    /** 5 MiB starting with `#EXTM3U`, written 64 KiB at a time, as read. */
    const serveLongList = (req: IncomingMessage, res: ServerResponse) => {
        res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' });
        const total = 5 * 1024 * 1024;
        let closed = false;
        res.on('close', () => (closed = true));
        const writeNext = () => {
            while (!closed && written < total) {
                const head = written === 0;
                const body = head
                    ? Buffer.concat([Buffer.from('#EXTM3U\n'), chunk])
                    : chunk;
                written += body.length;
                if (!res.write(body)) {
                    res.once('drain', writeNext);
                    return;
                }
            }
            if (!closed) res.end();
        };
        writeNext();
    };

    it('says a long list is a list, and cuts the request early', async () => {
        handler = serveLongList;
        const r = await probePlaylistUrl(`${base}/tv.m3u`);
        expect(r.isM3u).toBe(true);
        expect(r.status).toBe(200);
        expect(r.ms).toBeGreaterThanOrEqual(0);
        await socketClosed;
        expect(written).toBeLessThan(1024 * 1024);
    });

    it('gives the status of a refused address', async () => {
        handler = (_req, res) => {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('not found');
        };
        const r = await probePlaylistUrl(`${base}/missing.m3u`);
        expect(r.status).toBe(404);
        expect(r.isM3u).toBe(false);
    });

    it('says a web page is not a list', async () => {
        handler = (_req, res) => {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end('<!doctype html><html><body>Bienvenue</body></html>');
        };
        const r = await probePlaylistUrl(`${base}/index.html`);
        expect(r.status).toBe(200);
        expect(r.isM3u).toBe(false);
    });

    it('gives up on a server that never answers', async () => {
        handler = () => undefined;
        const started = Date.now();
        await expect(
            probePlaylistUrl(`${base}/silent.m3u`, { timeoutMs: 200 })
        ).rejects.toBeDefined();
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it("follows IPTVnator's parser: BOM, blank lines, case; #EXTINF alone is refused", () => {
        expect(startsLikeM3u('﻿#EXTM3U url-tvg="x"\n')).toBe(true);
        expect(startsLikeM3u('\r\n  \n#extm3u\n#EXTINF:-1,A\n')).toBe(true);
        expect(startsLikeM3u('#EXTINF:-1,A\nhttp://a/1.ts\n')).toBe(false);
        expect(startsLikeM3u('<html>')).toBe(false);
        expect(startsLikeM3u('')).toBe(false);
    });
});
