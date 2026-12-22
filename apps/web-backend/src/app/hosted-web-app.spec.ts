import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { runInNewContext } from 'node:vm';
import { Router } from 'express';
import { closeGracefully } from './graceful-shutdown';
import { listenHosted } from './hosted-listener';
import { createHostedWebApp } from './hosted-web-app';
import { createWebBackendApp } from './web-backend-app';

it("C329 a: the phone's sound relay answers before the API, and opening a film tells the PC mirror nothing", async () => {
    const worktree = await mkdtemp(join(tmpdir(), '.iptvnator-hosted-web-'));
    const assets = join(worktree, 'pwa');
    await mkdir(assets);
    await writeFile(join(assets, 'index.html'), '<title>Synthetic PWA</title>');
    const changed: string[] = [];
    const relay = Router();
    relay.post('/v1/aurora/audio-relay', (_req, res) => {
        res.json({ ok: false, reason: 'no-audio' });
    });
    const app = createHostedWebApp(
        createWebBackendApp({ accessToken: 'synthetic-access-code' }),
        assets,
        (path) => changed.push(path),
        relay
    );
    const server = await listenHosted(app, '127.0.0.1', 0);
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
        const response = await fetch(origin + '/api/v1/aurora/audio-relay', {
            method: 'POST',
        });
        expect(await response.json()).toEqual({
            ok: false,
            reason: 'no-audio',
        });
        expect(changed).toEqual([]);
        // The rest of the API keeps its code.
        expect((await fetch(origin + '/api/unknown')).status).toBe(401);
    } finally {
        await closeGracefully(server);
        await rm(worktree, { recursive: true, force: true });
    }
});

it("C510 B: the phone's probe answers beside the sound relay, before the API, and tells the PC mirror nothing", async () => {
    const worktree = await mkdtemp(join(tmpdir(), '.iptvnator-hosted-web-'));
    const assets = join(worktree, 'pwa');
    await mkdir(assets);
    await writeFile(join(assets, 'index.html'), '<title>Synthetic PWA</title>');
    const changed: string[] = [];
    const relay = Router();
    relay.post('/v1/aurora/audio-relay', (_req, res) => {
        res.json({ ok: false, reason: 'no-audio' });
    });
    const probe = Router();
    probe.post('/v1/aurora/stream-probe', (_req, res) => {
        res.json({ status: 0, unreachable: true });
    });
    const app = createHostedWebApp(
        createWebBackendApp({ accessToken: 'synthetic-access-code' }),
        assets,
        (path) => changed.push(path),
        [relay, probe]
    );
    const server = await listenHosted(app, '127.0.0.1', 0);
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
        const asked = await fetch(origin + '/api/v1/aurora/stream-probe', {
            method: 'POST',
        });
        expect(await asked.json()).toEqual({ status: 0, unreachable: true });
        const opened = await fetch(origin + '/api/v1/aurora/audio-relay', {
            method: 'POST',
        });
        expect(await opened.json()).toEqual({ ok: false, reason: 'no-audio' });
        expect(changed).toEqual([]);
        expect((await fetch(origin + '/api/unknown')).status).toBe(401);
    } finally {
        await closeGracefully(server);
        await rm(worktree, { recursive: true, force: true });
    }
});

it('serves browser routes and authenticated API at one origin and rejects foreign hosts', async () => {
    const worktree = await mkdtemp(join(tmpdir(), '.iptvnator-hosted-web-'));
    const assets = join(worktree, 'pwa');
    await mkdir(assets);
    const token = 'synthetic-access-code';
    await writeFile(join(assets, 'index.html'), '<title>Synthetic PWA</title>');
    const app = createHostedWebApp(
        createWebBackendApp({ accessToken: token }),
        assets
    );
    const server = await listenHosted(app, '127.0.0.1', 0);
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
        await rm(join(assets, 'index.html'));
        for (const path of ['/', '/index.html', '/workspace/dashboard']) {
            const response = await fetch(origin + path);
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('text/html');
            expect(await response.text()).toContain('Synthetic PWA');
            // 3R-ENLEVER-NOUVELLE-VERSION-TEL-F5: no notice says a new
            // version is ready; the phone asks the PC for the page each time
            // it opens, so it has it already.
            expect(response.headers.get('cache-control')).toBe('no-cache');
        }
        const config = await fetch(origin + '/assets/app-config.js');
        expect(config.headers.get('cache-control')).toBe('no-store');
        // 3R-TEL-AVIS-HAUT-SERVEUR-MOT-F5: the page the PC serves knows it.
        const page: { window: { __IPTVNATOR_CONFIG__?: unknown } } = {
            window: {},
        };
        runInNewContext(await config.text(), page);
        expect(page.window.__IPTVNATOR_CONFIG__).toEqual({
            BACKEND_URL: '/api',
            SERVED_BY_PC: true,
        });
        expect((await fetch(origin + '/missing.js')).status).toBe(404);
        // A service worker an older version left in a browser reads this file
        // at each opening: the 404 is what makes it leave, never the page.
        expect(
            (await fetch(origin + '/ngsw.json?ngsw-cache-bust=0.5')).status
        ).toBe(404);
        expect((await fetch(origin + '/api/health')).status).toBe(200);
        expect((await fetch(origin + '/api/unknown')).status).toBe(401);
        expect(
            (
                await fetch(origin + '/api/unknown', {
                    headers: { Authorization: `Bearer ${token}` },
                })
            ).status
        ).toBe(404);
        expect(
            (
                await fetch(origin + '/api/health', {
                    headers: { Origin: 'https://foreign.example.test' },
                })
            ).status
        ).toBe(403);
        const rebinding = await new Promise<number | undefined>(
            (resolve, reject) => {
                request(
                    origin + '/api/health',
                    {
                        headers: { Host: 'foreign.example.test' },
                    },
                    (response) => {
                        response.resume();
                        resolve(response.statusCode);
                    }
                )
                    .on('error', reject)
                    .end();
            }
        );
        expect(rebinding).toBe(403);
    } finally {
        await closeGracefully(server);
        await rm(worktree, { recursive: true, force: true });
    }
});
