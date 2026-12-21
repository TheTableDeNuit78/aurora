import type { Playlist, SourceDefinition } from '@iptvnator/shared/interfaces';
import {
    applySourceDefinition,
    sourceFingerprint,
    sourceFromPlaylist,
} from '@iptvnator/shared/interfaces/source-definition';
import {
    MIRROR_HEADER,
    mirrorAccounts,
    type MirrorLinks,
} from './hosted-server-mirror';

/** The server's sources routes, in memory, as `sources-router.ts` keeps them. */
function fakeServer(code: string) {
    const docs = new Map<string, Playlist>();
    const revisions = new Map<string, number>();
    const calls: string[] = [];
    const etag = (id: string) => `"${id}-${revisions.get(id) ?? 0}"`;
    const fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        const method = init.method ?? 'GET';
        const path = new URL(url).pathname.replace(/^\/api/, '');
        calls.push(`${method} ${path}`);
        if (headers[MIRROR_HEADER] !== '1')
            return new Response('{}', { status: 400 });
        if (headers['Authorization'] !== `Bearer ${code}`)
            return new Response('{}', { status: 401 });
        const id = decodeURIComponent(path.split('/')[3] ?? '');
        if (method === 'GET' && !id)
            return Response.json({
                entries: [...docs.values()].map((doc) => ({
                    source: sourceFromPlaylist(doc, false),
                    revision: etag(doc._id),
                })),
            });
        if (method === 'GET') {
            const doc = docs.get(id);
            return doc
                ? Response.json(sourceFromPlaylist(doc), {
                      headers: { ETag: etag(id) },
                  })
                : new Response('{}', { status: 404 });
        }
        if (method === 'PUT') {
            if (headers['If-None-Match'] !== '*' || docs.has(id))
                return new Response('{}', { status: 412 });
            const source = JSON.parse(String(init.body));
            const same = [...docs.values()].find(
                (doc) =>
                    sourceFingerprint(sourceFromPlaylist(doc)) ===
                    sourceFingerprint(source)
            );
            if (same)
                return Response.json(sourceFromPlaylist(same), {
                    headers: { ETag: etag(same._id) },
                });
            docs.set(id, applySourceDefinition(source));
            revisions.set(id, 1);
            return Response.json(source, { status: 201 });
        }
        if (!docs.has(id)) return new Response('{}', { status: 404 });
        if (headers['If-Match'] !== etag(id))
            return new Response('{}', { status: 412 });
        if (method === 'PATCH') {
            docs.set(
                id,
                applySourceDefinition(JSON.parse(String(init.body)), docs.get(id))
            );
            revisions.set(id, (revisions.get(id) ?? 0) + 1);
            return Response.json({});
        }
        docs.delete(id);
        return Response.json({ success: true });
    });
    /** What the phone's page does: its own writes, straight to the server. */
    const phone = {
        add: (playlist: Playlist) => {
            docs.set(playlist._id, applySourceDefinition(sourceFromPlaylist(playlist)));
            revisions.set(playlist._id, 1);
        },
        rename: (id: string, title: string) => {
            docs.set(id, { ...docs.get(id)!, title });
            revisions.set(id, (revisions.get(id) ?? 0) + 1);
        },
        remove: (id: string) => docs.delete(id),
    };
    return {
        docs,
        calls,
        phone,
        fetch: fetch as unknown as typeof globalThis.fetch,
    };
}

const xtream = (id: string, name: string, username = 'user'): Playlist =>
    ({
        _id: id,
        title: name,
        name,
        serverUrl: 'http://provider.example:8080',
        username,
        password: 'secret',
        importDate: '2026-11-01T00:00:00.000Z',
        lastUsage: '2026-11-01T00:00:00.000Z',
        count: 0,
        favorites: [],
        autoRefresh: false,
    }) as unknown as Playlist;

/** The PC side: its library, the links it keeps, how it takes the phone's accounts. */
function pcSide(server: ReturnType<typeof fakeServer>, start: Playlist[]) {
    let links: MirrorLinks = {};
    const local = [...start];
    const applied: SourceDefinition[][] = [];
    let refuse = false;
    return {
        local,
        applied,
        links: () => links,
        refuseNextApply: () => (refuse = true),
        run: () =>
            mirrorAccounts({
                apiUrl: 'http://127.0.0.1:4334/api',
                code: 'pc-code',
                playlists: async () => [...local],
                links: () => links,
                keepLinks: (next) => (links = next),
                applyToPc: async (sources) => {
                    applied.push(sources);
                    if (refuse) {
                        refuse = false;
                        return [];
                    }
                    for (const source of sources) {
                        const at = local.findIndex((p) => p._id === source.id);
                        const next = applySourceDefinition(
                            source,
                            at >= 0 ? local[at] : undefined
                        );
                        if (at >= 0) local[at] = next;
                        else local.push(next);
                    }
                    return sources.map((source) => source.id);
                },
                fetch: server.fetch,
            }),
    };
}

describe('mirrorAccounts (T3 step 2, C245 b)', () => {
    it('gives the server the PC accounts under the PC ids, once', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await expect(pc.run()).resolves.toEqual({
            created: ['pc-1'],
            updated: [],
            removed: [],
            toPc: [],
        });
        expect([...server.docs.keys()]).toEqual(['pc-1']);
        server.calls.length = 0;
        // Nothing changed: one read, no write.
        await expect(pc.run()).resolves.toEqual({
            created: [],
            updated: [],
            removed: [],
            toPc: [],
        });
        expect(server.calls).toEqual(['GET /v1/sources']);
    });

    it('sends an account changed on the PC, with its revision', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await pc.run();
        pc.local[0] = xtream('pc-1', 'Mon compte renommé');
        await expect(pc.run()).resolves.toMatchObject({ updated: ['pc-1'] });
        expect(server.docs.get('pc-1')?.title).toBe('Mon compte renommé');
        expect(pc.applied).toEqual([]);
    });

    it('brings to the PC an account changed on the phone (C245 b)', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await pc.run();
        server.phone.rename('pc-1', 'Renommé sur le téléphone');
        server.calls.length = 0;
        await expect(pc.run()).resolves.toMatchObject({
            updated: [],
            toPc: ['pc-1'],
        });
        expect(pc.local[0].title).toBe('Renommé sur le téléphone');
        // The PC never wrote its old name back over the phone's.
        expect(server.calls.some((call) => call.startsWith('PATCH'))).toBe(false);
        expect(server.docs.get('pc-1')?.title).toBe('Renommé sur le téléphone');
        server.calls.length = 0;
        await expect(pc.run()).resolves.toMatchObject({ toPc: [], updated: [] });
        expect(server.calls).toEqual(['GET /v1/sources']);
    });

    it('lets the PC win when both changed the same account', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await pc.run();
        server.phone.rename('pc-1', 'Du téléphone');
        pc.local[0] = xtream('pc-1', 'Du PC');
        await expect(pc.run()).resolves.toMatchObject({
            updated: ['pc-1'],
            toPc: [],
        });
        expect(server.docs.get('pc-1')?.title).toBe('Du PC');
        expect(pc.local[0].title).toBe('Du PC');
    });

    it('brings to the PC an account added on the phone, under its id (C245 b)', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await pc.run();
        server.phone.add(xtream('phone-1', 'Ajouté sur le téléphone', 'other'));
        await expect(pc.run()).resolves.toMatchObject({ toPc: ['phone-1'] });
        expect(pc.local.map((p) => p._id)).toEqual(['pc-1', 'phone-1']);
        expect(pc.local[1]).toMatchObject({
            title: 'Ajouté sur le téléphone',
            username: 'other',
            password: 'secret',
        });
        server.calls.length = 0;
        await expect(pc.run()).resolves.toMatchObject({ toPc: [], created: [] });
        expect(server.calls).toEqual(['GET /v1/sources']);
    });

    it('never removes from the PC an account removed on the phone: it goes back (C245 b)', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await pc.run();
        server.phone.remove('pc-1');
        await expect(pc.run()).resolves.toMatchObject({
            created: ['pc-1'],
            removed: [],
            toPc: [],
        });
        expect(pc.local.map((p) => p._id)).toEqual(['pc-1']);
        expect(server.docs.get('pc-1')?.title).toBe('Mon compte');
    });

    it('removes from the server an account the PC removed', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [
            xtream('pc-1', 'Mon compte'),
            xtream('pc-2', 'Autre', 'other'),
        ]);
        await pc.run();
        pc.local.splice(0, 1);
        await expect(pc.run()).resolves.toMatchObject({ removed: ['pc-1'] });
        expect([...server.docs.keys()]).toEqual(['pc-2']);
        expect(Object.keys(pc.links())).toEqual(['pc-2']);
    });

    it('pairs a PC account with the same account the server already had', async () => {
        const server = fakeServer('pc-code');
        server.phone.add(xtream('phone-1', 'Mon compte'));
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await expect(pc.run()).resolves.toEqual({
            created: [],
            updated: [],
            removed: [],
            toPc: [],
        });
        // No double on either side.
        expect([...server.docs.keys()]).toEqual(['phone-1']);
        expect(pc.local.map((p) => p._id)).toEqual(['pc-1']);
        expect(pc.links()['pc-1'].remoteId).toBe('phone-1');
        // The phone renames it: the PC's own account takes the name.
        server.phone.rename('phone-1', 'Renommé');
        await expect(pc.run()).resolves.toMatchObject({ toPc: ['pc-1'] });
        expect(pc.local.map((p) => [p._id, p.title])).toEqual([
            ['pc-1', 'Renommé'],
        ]);
        // The PC removes it: the server's pair goes too.
        pc.local.length = 0;
        await expect(pc.run()).resolves.toMatchObject({ removed: ['phone-1'] });
        expect(server.docs.size).toBe(0);
    });

    it('tries again later when the PC could not take the phone change', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await pc.run();
        server.phone.rename('pc-1', 'Renommé sur le téléphone');
        pc.refuseNextApply();
        await expect(pc.run()).resolves.toMatchObject({ toPc: [], updated: [] });
        expect(server.docs.get('pc-1')?.title).toBe('Renommé sur le téléphone');
        await expect(pc.run()).resolves.toMatchObject({ toPc: ['pc-1'] });
        expect(pc.local[0].title).toBe('Renommé sur le téléphone');
    });

    it('keeps no password in clear in its links', async () => {
        const server = fakeServer('pc-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await pc.run();
        expect(JSON.stringify(pc.links())).not.toContain('secret');
        expect(pc.links()['pc-1'].digest).toMatch(/^[a-f0-9]{64}$/);
    });

    it('stops on a refused code without writing anything', async () => {
        const server = fakeServer('other-code');
        const pc = pcSide(server, [xtream('pc-1', 'Mon compte')]);
        await expect(pc.run()).rejects.toThrow('401');
        expect(server.docs.size).toBe(0);
        expect(pc.links()).toEqual({});
    });
});
