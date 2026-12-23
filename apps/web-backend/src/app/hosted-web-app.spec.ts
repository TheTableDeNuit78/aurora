import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { request, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { runInNewContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';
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

it('5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4: the page leaves compressed, and a file the phone has is not sent again', async () => {
    const worktree = await mkdtemp(join(tmpdir(), '.iptvnator-hosted-web-'));
    const assets = join(worktree, 'pwa');
    const main = 'const page = "Synthetic page";\n'.repeat(400);
    const font = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0, 1, 2, 3]);
    const files: Record<string, string | Buffer> = {
        'index.html': '<title>Synthetic PWA</title>',
        'main-SK33XVB2.js': main,
        'styles-6YLCKIUI.css': 'body { color: red; }\n'.repeat(50),
        'chunk-B-0lPhH4.js': main,
        'media/dm-sans-latin-400-normal-PK6QQEPM.woff2': font,
        'assets/i18n/fr.json': JSON.stringify({ HOME: 'Accueil' }),
        'assets/icons/apple-touch-icon.png': font,
    };
    const write = async (name: string, content: string | Buffer) => {
        await mkdir(dirname(join(assets, name)), { recursive: true });
        await writeFile(join(assets, name), content);
    };
    for (const [name, content] of Object.entries(files))
        await write(name, content);
    await writeFile(join(worktree, 'secret.js'), 'secret');
    const start = async () => {
        const server = await listenHosted(
            createHostedWebApp(createWebBackendApp(), assets),
            '127.0.0.1',
            0
        );
        const { port } = server.address() as AddressInfo;
        return {
            close: () => closeGracefully(server),
            /** As it travels: `fetch` would inflate it. */
            ask: (path: string, headers: Record<string, string> = {}) =>
                new Promise<{ head: IncomingMessage; body: Buffer }>(
                    (resolve, reject) => {
                        request(
                            { host: '127.0.0.1', port, path, headers },
                            (head) => {
                                const parts: Buffer[] = [];
                                head.on('data', (part) => parts.push(part));
                                head.on('end', () =>
                                    resolve({
                                        head,
                                        body: Buffer.concat(parts),
                                    })
                                );
                            }
                        )
                            .on('error', reject)
                            .end();
                    }
                ),
        };
    };
    const phone = { 'accept-encoding': 'gzip, deflate' };
    let pc = await start();
    try {
        const tags = new Map<string, string>();
        for (const [name, content] of Object.entries(files)) {
            if (name === 'index.html') continue;
            const { head, body } = await pc.ask(`/${name}`, phone);
            const text = /\.(?:js|css|json)$/.test(name);
            expect([name, head.statusCode]).toEqual([name, 200]);
            expect([name, head.headers['content-encoding']]).toEqual([
                name,
                text ? 'gzip' : undefined,
            ]);
            expect(text ? gunzipSync(body) : body).toEqual(
                Buffer.from(content)
            );
            // Kept without asking only when the name changes with the
            // content: Angular names `main-…` before its last step.
            expect([name, head.headers['cache-control']]).toEqual([
                name,
                /^(?:chunk-|media\/)/.test(name)
                    ? 'public, max-age=31536000, immutable'
                    : 'no-cache',
            ]);
            tags.set(name, head.headers.etag ?? '');
        }
        const sent = await pc.ask('/main-SK33XVB2.js', phone);
        expect(sent.head.headers['content-type']).toContain('text/javascript');
        expect(sent.head.headers['vary']).toContain('Accept-Encoding');
        expect(sent.body.length * 10).toBeLessThan(main.length);
        // Who does not say it reads gzip gets the text itself.
        const plain = await pc.ask('/main-SK33XVB2.js');
        expect(plain.head.headers['content-encoding']).toBeUndefined();
        expect(plain.body.toString()).toBe(main);
        // Outside the page, and what is not a file of it.
        for (const path of ['/..%2fsecret.js', '/../secret.js', '/assets.js'])
            expect((await pc.ask(path, phone)).head.statusCode).toBe(404);
        // Compressed once, then kept: no longer read from the disk.
        await rm(join(assets, 'main-SK33XVB2.js'));
        expect((await pc.ask('/main-SK33XVB2.js', phone)).body).toEqual(
            sent.body
        );

        // Aurora starts again: Electron gives every file of its archive the
        // time it started. The phone, which has them all, gets none again.
        await pc.close();
        await write('main-SK33XVB2.js', main);
        for (const name of Object.keys(files))
            await utimes(join(assets, name), new Date(), new Date(2e12));
        await write(
            'assets/i18n/fr.json',
            JSON.stringify({ HOME: 'Chez toi' })
        );
        pc = await start();
        for (const [name, tag] of tags) {
            const { head, body } = await pc.ask(`/${name}`, {
                ...phone,
                'if-none-match': tag,
            });
            const changed = name === 'assets/i18n/fr.json';
            expect([name, head.statusCode]).toEqual([
                name,
                changed ? 200 : 304,
            ]);
            expect(body.length > 0).toBe(changed);
        }
    } finally {
        await pc.close();
        await rm(worktree, { recursive: true, force: true });
    }
});
