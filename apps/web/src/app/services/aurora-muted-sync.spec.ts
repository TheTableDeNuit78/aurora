import { sourceRequestRoute } from '@iptvnator/services/source-sync';
import type {
    SourceServerRequest,
    SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import type {
    AuroraMutedRequest,
    AuroraMutedState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import {
    AURORA_MUTED_SYNC_MS,
    auroraMutedMemoryKey,
    startAuroraMutedSync,
    syncAuroraMutedOnce,
} from './aurora-muted-sync';

/** The PC's server as the phone reaches it (`requestSourceServer`). */
function fakeServer(status = 200) {
    let revision = 0;
    const entries = new Map<string, [0 | 1, number, number]>();
    const requests: SourceServerRequest[] = [];
    const answer = (since: number): AuroraMutedState => {
        const sources: AuroraMutedState['sources'] = {};
        for (const [key, entry] of entries) {
            if (entry[2] <= since) continue;
            const [source, kind, id] = key.split('/');
            ((sources[source] ??= {})[kind as 'live'] ??= {})[id] = entry;
        }
        return { revision, full: false, known: ['pc-acc'], sources };
    };
    const set = (key: string, muted: boolean) => {
        if (entries.get(key)?.[0] === (muted ? 1 : 0)) return;
        entries.set(key, [muted ? 1 : 0, revision + 1, ++revision]);
    };
    const request = async (
        sent: SourceServerRequest
    ): Promise<SourceServerResponse> => {
        requests.push(sent);
        if (status !== 200) return { status, body: { code: 'not_found' } };
        if (sent.operation === 'muted-apply') {
            const body = sent.muted as AuroraMutedRequest;
            for (const [source, kinds] of Object.entries(body.sources))
                for (const [kind, ids] of Object.entries(kinds))
                    for (const [id, muted] of Object.entries(ids ?? {}))
                        set(`${source}/${kind}/${id}`, muted);
            return { status: 200, body: answer(body.since) };
        }
        return { status: 200, body: answer(Number(sent.cursor)) };
    };
    return { request, requests, set };
}

function memoryStorage(initial: Record<string, string> = {}): Storage {
    const items = new Map(Object.entries(initial));
    return {
        get length() {
            return items.size;
        },
        clear: () => items.clear(),
        getItem: (key) => (items.has(key) ? items.get(key)! : null),
        key: (index) => [...items.keys()][index] ?? null,
        removeItem: (key) => void items.delete(key),
        setItem: (key, value) => void items.set(key, value),
    };
}

describe('C246 a — the phone takes the PC’s ⚠ titles and gives its own', () => {
    it('reaches the server through the joined connection’s routes', () => {
        expect(
            sourceRequestRoute({ operation: 'muted-read', cursor: '12' })
        ).toEqual({ path: '/v1/aurora/muted?since=12', method: 'GET' });
        expect(sourceRequestRoute({ operation: 'muted-apply' })).toEqual({
            path: '/v1/aurora/muted',
            method: 'POST',
        });
    });

    it('writes the PC’s ⚠ under the keys its screens read, and sends its own back', async () => {
        const server = fakeServer();
        server.set('pc-acc/live/11', true);
        server.set('pc-acc/vod/30', true);
        const storage = memoryStorage({
            // The phone's « Masquer » switch is its own: never touched.
            'aurora-catalog-hide-muted-live': '1',
        });
        const deps = {
            storage,
            request: server.request,
            instanceId: () => 'server-1',
        };
        expect(await syncAuroraMutedOnce(deps)).toBe('done');
        expect(storage.getItem('aurora-muted-titles-pc-acc-live')).toBe('[11]');
        expect(storage.getItem('aurora-muted-titles-pc-acc-vod')).toBe('[30]');
        expect(storage.getItem('aurora-muted-titles-pc-acc-series')).toBeNull();
        expect(storage.getItem('aurora-catalog-hide-muted-live')).toBe('1');
        expect(server.requests[0]).toEqual({
            operation: 'muted-read',
            cursor: '0',
        });
        expect(
            JSON.parse(storage.getItem(auroraMutedMemoryKey('server-1'))!)
                .revision
        ).toBe(2);

        // 11 answers on the phone: it leaves the PC's list too.
        storage.setItem('aurora-muted-titles-pc-acc-live', '[]');
        await syncAuroraMutedOnce(deps);
        expect(server.requests.at(-1)).toEqual({
            operation: 'muted-apply',
            muted: { since: 2, sources: { 'pc-acc': { live: { 11: false } } } },
        });
    });

    it('waits for a server, and stops for good on one without the route', async () => {
        const offline = fakeServer();
        expect(
            await syncAuroraMutedOnce({
                storage: memoryStorage(),
                request: offline.request,
                instanceId: () => null,
            })
        ).toBe('offline');
        expect(offline.requests).toEqual([]);

        const server = fakeServer(404);
        const listeners = new Set<() => void>();
        let tick: (() => void) | undefined;
        const win = {
            setInterval: ((handler: () => void, ms: number) => {
                expect(ms).toBe(AURORA_MUTED_SYNC_MS);
                tick = handler;
                return 1;
            }) as unknown as Window['setInterval'],
            clearInterval: jest.fn(),
            document: {
                visibilityState: 'visible' as DocumentVisibilityState,
                addEventListener: (_: string, listener: () => void) =>
                    listeners.add(listener),
                removeEventListener: (_: string, listener: () => void) =>
                    listeners.delete(listener),
            } as unknown as Document,
        };
        startAuroraMutedSync(win, {
            storage: memoryStorage(),
            request: server.request,
            instanceId: () => 'server-1',
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(server.requests).toHaveLength(1);
        expect(win.clearInterval).toHaveBeenCalledWith(1);
        expect(listeners.size).toBe(0);
        tick?.();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(server.requests).toHaveLength(1);
    });

    it('asks nothing while the page is hidden', async () => {
        const server = fakeServer();
        const win = {
            setInterval: (() => 1) as unknown as Window['setInterval'],
            clearInterval: () => undefined,
            document: {
                visibilityState: 'hidden' as DocumentVisibilityState,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            } as unknown as Document,
        };
        const stop = startAuroraMutedSync(win, {
            storage: memoryStorage(),
            request: server.request,
            instanceId: () => 'server-1',
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(server.requests).toEqual([]);
        stop();
    });
});
