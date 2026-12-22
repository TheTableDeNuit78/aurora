import { runInNewContext } from 'node:vm';
import { HOSTED_MIRROR_HEADER } from '@iptvnator/shared/interfaces';
import {
    auroraMutedRebase,
    type AuroraMutedRequest,
    type AuroraMutedState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import {
    mirrorMuted,
    mutedWriteScript,
    type MutedMirrorMemory,
} from './hosted-mirror-muted';

/** The PC page: its `localStorage`, and scripts run as Electron runs them. */
function fakePage(initial: Record<string, string> = {}) {
    const items = new Map(Object.entries(initial));
    const localStorage = {
        getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
        setItem: (key: string, value: string) => void items.set(key, value),
    };
    return {
        items,
        page: {
            executeJavaScript: async (code: string) =>
                runInNewContext(code, { localStorage }),
        },
    };
}

/** The server's contract, in memory: one entry per title, last wins. */
function fakeServer(known = ['srv-1']) {
    let revision = 0;
    const entries = new Map<string, [0 | 1, number, number]>();
    const requests: { url: string; init: RequestInit }[] = [];
    const answer = (since: number): AuroraMutedState => {
        const sources: AuroraMutedState['sources'] = {};
        for (const [key, entry] of entries) {
            if (entry[2] <= since) continue;
            const [source, kind, id] = key.split('/');
            ((sources[source] ??= {})[kind as 'live'] ??= {})[id] = entry;
        }
        return { revision, full: false, known, sources };
    };
    const set = (key: string, muted: boolean) => {
        if (entries.get(key)?.[0] === (muted ? 1 : 0)) return;
        entries.set(key, [muted ? 1 : 0, revision + 1, ++revision]);
    };
    const fetch = (async (url: string, init: RequestInit) => {
        requests.push({ url, init });
        const since = Number(new URL(url).searchParams.get('since') ?? 0);
        let state: AuroraMutedState;
        if (init.method === 'POST') {
            const body = JSON.parse(String(init.body)) as AuroraMutedRequest;
            for (const [source, kinds] of Object.entries(body.sources))
                for (const [kind, ids] of Object.entries(kinds))
                    for (const [id, muted] of Object.entries(ids ?? {}))
                        set(`${source}/${kind}/${id}`, muted);
            state = answer(body.since);
        } else state = answer(since);
        return new Response(JSON.stringify(state), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    return { fetch, requests, set };
}

const deps = (
    server: ReturnType<typeof fakeServer>,
    page: ReturnType<typeof fakePage>['page'] | null,
    store: { memory?: MutedMirrorMemory } = {}
) => ({
    apiUrl: 'http://127.0.0.1:4334/api',
    code: 'secret-code',
    instanceId: 'server-1',
    accounts: async () => [{ pcId: 'pc-1', remoteId: 'srv-1' }],
    page: () => page,
    memory: () => store.memory,
    keep: (memory: MutedMirrorMemory) => (store.memory = memory),
    fetch: server.fetch,
});

describe('C246 a — the PC’s ⚠ titles with its server', () => {
    it('writes in the page as `auroraMutedRebase` does (the same steps, 400 cases)', async () => {
        let seed = 7;
        const random = (n: number) => {
            seed = (seed * 1103515245 + 12345) % 2 ** 31;
            return seed % n;
        };
        const pick = () => [
            ...new Set(Array.from({ length: random(8) }, () => random(12) + 1)),
        ];
        for (let index = 0; index < 400; index++) {
            const [target, read, current] = [pick(), pick(), pick()];
            const cap = 1 + random(9);
            const stored = index % 7 === 0 ? null : JSON.stringify(current);
            const { items, page } = fakePage(
                stored === null ? {} : { key: stored }
            );
            await page.executeJavaScript(
                mutedWriteScript([{ key: 'key', read, target }], cap)
            );
            const expected = auroraMutedRebase(
                target,
                read,
                stored === null ? [] : current,
                cap
            );
            if (stored === null && !expected.length)
                expect(items.has('key')).toBe(false);
            else expect(JSON.parse(items.get('key')!)).toEqual(expected);
        }
    });

    it('sends the page’s ⚠ under the server’s account id, as the PC’s own write', async () => {
        const server = fakeServer();
        const { items, page } = fakePage({
            'aurora-muted-titles-pc-1-live': '[11,12]',
            'aurora-muted-titles-pc-1-vod': '[30]',
        });
        const store: { memory?: MutedMirrorMemory } = {};
        expect(await mirrorMuted(deps(server, page, store))).toEqual({
            sent: 3,
            written: 0,
        });
        const post = server.requests.find(
            ({ init }) => init.method === 'POST'
        )!;
        expect(post.url).toBe('http://127.0.0.1:4334/api/v1/aurora/muted');
        expect(JSON.parse(String(post.init.body))).toEqual({
            since: 0,
            sources: {
                'srv-1': { live: { 11: true, 12: true }, vod: { 30: true } },
            },
        });
        expect(post.init.headers).toMatchObject({
            Authorization: 'Bearer secret-code',
            'x-iptvnator-instance-id': 'server-1',
            [HOSTED_MIRROR_HEADER]: '1',
        });
        expect(store.memory?.instanceId).toBe('server-1');

        // The phone mutes 40 and 11 answers there: the PC page takes both.
        server.set('srv-1/live/40', true);
        server.set('srv-1/live/11', false);
        expect(await mirrorMuted(deps(server, page, store))).toEqual({
            sent: 0,
            written: 1,
        });
        expect(JSON.parse(items.get('aurora-muted-titles-pc-1-live')!)).toEqual(
            [12, 40]
        );
        expect(items.has('aurora-muted-titles-pc-1-series')).toBe(false);
    });

    it('starts over with another server, and does nothing without a page', async () => {
        const server = fakeServer();
        const { page } = fakePage({ 'aurora-muted-titles-pc-1-live': '[5]' });
        const store: { memory?: MutedMirrorMemory } = {
            memory: {
                instanceId: 'old-server',
                revision: 40,
                known: ['srv-1'],
                lists: { 'srv-1': { live: [5] } },
            },
        };
        await mirrorMuted(deps(server, page, store));
        // A first pass: everything asked, and 5 sent (the new server never
        // saw it) — not taken as agreed with the old one.
        expect(server.requests[0].url).toContain('since=0');
        expect(server.requests[1].init.method).toBe('POST');

        const quiet = fakeServer();
        expect(await mirrorMuted(deps(quiet, null))).toBeNull();
        expect(quiet.requests).toEqual([]);
    });
});
