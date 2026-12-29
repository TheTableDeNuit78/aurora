import {
    mirrorActivity,
    positionFromServer,
    positionPrint,
    sqliteStamp,
    sqliteTime,
    type ActivityMirrorState,
    type PcActivityDb,
    type PcFavoriteRow,
    type PcPositionRow,
    type PcRecentRow,
} from './hosted-server-activity-mirror';

/**
 * T3 step 3: a fake server that keeps the rules of the PC's own (revisions,
 * conflicts, removals, clears — `apps/web-backend/src/app/storage`), and a
 * fake PC database. The real server is played in the exe's case.
 */
const INSTANCE = 'instance-1';
const API = 'http://127.0.0.1:4334/api';

type Fav = { revision: number; member: boolean };
type Act = {
    revision: number;
    resume: { positionSeconds: number; durationSeconds?: number } | null;
    watched: boolean;
    updatedAt: string;
    positionMetadata?: Record<string, number | string>;
};
type Hist = {
    reference: { provider: string; kind: string; id: string };
    revision: number;
    removed: boolean;
    removedAt: number;
    viewedAt: number;
    snapshot?: { title?: string };
};

function fakeServer() {
    const incarnation = { value: 'inc-1' };
    const favorites = new Map<string, Fav>();
    const activity = new Map<string, Act>();
    const history = {
        revision: 0,
        cleared: 0,
        clearedAt: undefined as number | undefined,
        items: [] as Hist[],
    };
    const writes: { path: string; body: any }[] = [];
    const headers: Record<string, string>[] = [];
    let clock = Date.parse('2026-11-30T20:00:00Z');
    const now = () => new Date((clock += 1000)).toISOString();

    const fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
        headers.push(init.headers as Record<string, string>);
        // As the real server: the PC's own mirror keeps its real times,
        // any other write takes the server's clock.
        const mirror = !!(init.headers as Record<string, string> | undefined)?.[
            'x-aurora-mirror'
        ];
        const path = url.slice(`${API}/v1`.length);
        const body = init.body ? JSON.parse(String(init.body)) : undefined;
        if (body) writes.push({ path, body });
        if (/^\/(favorites|activity)\/sources\/[^/]+$/.test(path))
            return Response.json({
                sourceId: 'remote',
                sourceIncarnation: incarnation.value,
                provider: 'xtream',
            });
        if (path === '/favorites/sources/remote/items')
            return Response.json({
                entries: [...favorites].map(([key, state]) => {
                    const [kind, id] = key.split(':');
                    return {
                        address: { content: { provider: 'xtream', kind, id } },
                        state,
                    };
                }),
            });
        if (path === '/activity/sources/remote/items')
            return Response.json({
                entries: [...activity].map(([key, state]) => {
                    const [kind, first, second] = key.split(':');
                    return {
                        address: {
                            content:
                                kind === 'episode'
                                    ? {
                                          provider: 'xtream',
                                          kind,
                                          seriesId: first,
                                          id: second,
                                      }
                                    : { provider: 'xtream', kind, id: first },
                        },
                        state,
                    };
                }),
            });
        if (path === '/history/sources/remote')
            return Response.json({
                scope: {
                    sourceIncarnation: incarnation.value,
                    provider: 'xtream',
                },
                state: structuredClone(history),
            });
        if (path === '/favorites/operations') {
            const c = body.address.content;
            const key = `${c.kind}:${c.id}`;
            const current = favorites.get(key) ?? {
                revision: 0,
                member: false,
            };
            if (body.operation.expectedRevision !== current.revision)
                return Response.json({ status: 'conflict', state: current });
            const next = {
                revision: current.revision + 1,
                member: body.operation.member,
            };
            favorites.set(key, next);
            return Response.json({ status: 'applied', state: next });
        }
        if (path === '/activity/operations') {
            const c = body.address.content;
            const key =
                c.kind === 'episode'
                    ? `episode:${c.seriesId}:${c.id}`
                    : `vod:${c.id}`;
            const current = activity.get(key);
            const op = body.operation;
            if (op.expectedRevision !== (current?.revision ?? 0))
                return Response.json({ status: 'conflict', state: current });
            const next: Act =
                op.kind === 'reset'
                    ? {
                          revision: (current?.revision ?? 0) + 1,
                          resume: null,
                          watched: false,
                          updatedAt: now(),
                      }
                    : {
                          revision: (current?.revision ?? 0) + 1,
                          resume: op.resume,
                          watched: op.watched,
                          updatedAt:
                              mirror && body.writtenAt ? body.writtenAt : now(),
                          positionMetadata: op.positionMetadata,
                      };
            activity.set(key, next);
            return Response.json({ status: 'applied', state: next });
        }
        if (path === '/history/operations') {
            const op = body.operation;
            const key =
                op.reference && `${op.reference.kind}:${op.reference.id}`;
            const item = history.items.find(
                (entry) =>
                    `${entry.reference.kind}:${entry.reference.id}` === key
            );
            if (op.kind === 'touch') {
                if (
                    op.baseRevision <
                    Math.max(history.cleared, item?.removedAt ?? 0)
                )
                    return Response.json({
                        applied: false,
                        state: structuredClone(history),
                    });
                history.revision++;
                const next: Hist = {
                    reference: op.reference,
                    revision: history.revision,
                    removed: false,
                    removedAt: item?.removedAt ?? 0,
                    viewedAt: mirror ? op.viewedAt : Date.parse(now()),
                    ...(op.snapshot ? { snapshot: op.snapshot } : {}),
                };
                history.items = history.items.filter((entry) => entry !== item);
                history.items.push(next);
            } else if (op.kind === 'remove' && item) {
                history.revision++;
                item.removed = true;
                item.removedAt = history.revision;
                item.revision = history.revision;
                item.viewedAt = Date.parse(now());
            }
            return Response.json({
                applied: true,
                state: structuredClone(history),
            });
        }
        return new Response('not found', { status: 404 });
    });

    /** Played as the phone: its own writes, as its page makes them. */
    const phone = {
        favorite(kind: string, id: string, member: boolean) {
            const key = `${kind}:${id}`;
            const current = favorites.get(key) ?? {
                revision: 0,
                member: false,
            };
            favorites.set(key, { revision: current.revision + 1, member });
        },
        position(key: string, state: Omit<Act, 'revision' | 'updatedAt'>) {
            const current = activity.get(key);
            activity.set(key, {
                ...state,
                revision: (current?.revision ?? 0) + 1,
                updatedAt: now(),
            });
        },
        view(kind: string, id: string, viewedAt: number) {
            history.revision++;
            history.items = history.items.filter(
                (entry) =>
                    `${entry.reference.kind}:${entry.reference.id}` !==
                    `${kind}:${id}`
            );
            history.items.push({
                reference: { provider: 'xtream', kind, id },
                revision: history.revision,
                removed: false,
                removedAt: 0,
                viewedAt,
            });
        },
        /** As the real reducer: a removal is stamped with the server's clock. */
        unview(kind: string, id: string, at?: number) {
            const item = history.items.find(
                (entry) =>
                    `${entry.reference.kind}:${entry.reference.id}` ===
                    `${kind}:${id}`
            )!;
            history.revision++;
            item.removed = true;
            item.removedAt = history.revision;
            item.revision = history.revision;
            item.viewedAt = at ?? Date.parse(now());
        },
        /**
         * "Clear all", as the real reducer: stamped with the server's clock
         * (`clearedAt`); `null` plays a server older than that time.
         */
        clear(at?: number | null) {
            history.revision++;
            history.cleared = history.revision;
            history.clearedAt =
                at === null ? undefined : (at ?? Date.parse(now()));
        },
    };
    return {
        fetch,
        favorites,
        activity,
        history,
        writes,
        headers,
        incarnation,
        phone,
        tick: () => now(),
    };
}

function fakePc() {
    let nextFavorite = 100;
    const favorites: PcFavoriteRow[] = [];
    const recents: PcRecentRow[] = [];
    const positions: PcPositionRow[] = [];
    /** xtream id → the PC catalog's content id (absent: not loaded yet). */
    const catalog = new Map<string, number>();
    const calls: string[] = [];
    const db: PcActivityDb = {
        favorites: async () => structuredClone(favorites),
        recents: async () => structuredClone(recents),
        positions: async () => structuredClone(positions),
        contentId: async (_pc, xtreamId, kind) =>
            catalog.get(`${kind}:${xtreamId}`) ?? null,
        addFavorite: async (_pc, contentId) => {
            calls.push(`addFavorite ${contentId}`);
            const [key] = [...catalog].find(([, id]) => id === contentId)!;
            const [type, xtream] = key.split(':');
            favorites.push({
                favorite_id: nextFavorite++,
                xtream_id: Number(xtream),
                type: type as PcFavoriteRow['type'],
                title: `Titre ${xtream}`,
            });
            return true;
        },
        removeFavorite: async (_pc, favoriteId) => {
            calls.push(`removeFavorite ${favoriteId}`);
            favorites.splice(
                favorites.findIndex((row) => row.favorite_id === favoriteId),
                1
            );
        },
        addRecent: async (_pc, contentId, viewedAt) => {
            calls.push(`addRecent ${contentId} ${viewedAt}`);
            const [key] = [...catalog].find(([, id]) => id === contentId)!;
            const [type, xtream] = key.split(':');
            const row = recents.find((r) => r.id === contentId);
            if (row) row.viewed_at = viewedAt;
            else
                recents.push({
                    id: contentId,
                    xtream_id: Number(xtream),
                    type: type as PcRecentRow['type'],
                    viewed_at: viewedAt,
                });
        },
        removeRecent: async (_pc, contentId) => {
            calls.push(`removeRecent ${contentId}`);
            recents.splice(
                recents.findIndex((row) => row.id === contentId),
                1
            );
        },
        savePosition: async (_pc, row) => {
            calls.push(
                `savePosition ${row.contentType}:${row.contentXtreamId} ${row.positionSeconds}/${row.durationSeconds ?? '-'}`
            );
            const index = positions.findIndex(
                (p) =>
                    p.contentType === row.contentType &&
                    p.contentXtreamId === row.contentXtreamId
            );
            const saved = { ...row, updatedAt: '2026-11-30 20:00:00' };
            if (index >= 0) positions[index] = saved;
            else positions.push(saved);
        },
        clearPosition: async (_pc, xtreamId, type) => {
            calls.push(`clearPosition ${type}:${xtreamId}`);
            const index = positions.findIndex(
                (p) => p.contentType === type && p.contentXtreamId === xtreamId
            );
            if (index >= 0) positions.splice(index, 1);
        },
    };
    return { db, favorites, recents, positions, catalog, calls };
}

function setup() {
    const server = fakeServer();
    const pc = fakePc();
    let state: ActivityMirrorState = {};
    const keepState = jest.fn((next: ActivityMirrorState) => {
        state = next;
    });
    const pass = () =>
        mirrorActivity({
            apiUrl: API,
            code: 'code-1',
            instanceId: INSTANCE,
            deviceId: 'pc-device',
            accounts: async () => [{ pcId: 'pc-1', remoteId: 'remote' }],
            db: pc.db,
            state: () => state,
            keepState,
            fetch: server.fetch as unknown as typeof fetch,
        });
    return { server, pc, pass, keepState, state: () => state };
}

describe('hosted server activity mirror (T3 step 3)', () => {
    it('sends its own headers: the code, the instance and the mirror mark', async () => {
        const { server, pass } = setup();
        await pass();
        expect(server.headers.length).toBeGreaterThan(0);
        for (const sent of server.headers)
            expect(sent).toMatchObject({
                Authorization: 'Bearer code-1',
                'x-iptvnator-instance-id': INSTANCE,
                'x-aurora-mirror': '1',
            });
    });

    describe('favourites', () => {
        it('first pass: the union of both sides, nothing lost', async () => {
            const { server, pc, pass } = setup();
            pc.favorites.push({
                favorite_id: 1,
                xtream_id: 10,
                type: 'movie',
                title: 'Film du PC',
                tmdb_id: 603,
                release_year: 1999,
            });
            server.phone.favorite('series', '20', true);
            pc.catalog.set('series:20', 2020);

            const result = await pass();

            expect(server.favorites.get('movie:10')).toEqual({
                revision: 1,
                member: true,
            });
            const sent = server.writes.find(
                (w) => w.path === '/favorites/operations'
            )!;
            expect(sent.body.operation.snapshot).toEqual({
                title: 'Film du PC',
                tmdbId: '603',
                releaseYear: '1999',
            });
            expect(sent.body.address).toMatchObject({
                instanceId: INSTANCE,
                scope: 'shared',
                sourceId: 'remote',
                sourceIncarnation: 'inc-1',
                content: { provider: 'xtream', kind: 'movie', id: '10' },
            });
            expect(pc.calls).toEqual(['addFavorite 2020']);
            expect(result.toPc.favorites).toBe(1);
            expect(result.toServer.favorites).toBe(1);
        });

        it('a quiet second pass sends nothing and writes nothing (no loop)', async () => {
            const { server, pc, pass, keepState } = setup();
            pc.favorites.push({ favorite_id: 1, xtream_id: 10, type: 'movie' });
            server.phone.favorite('series', '20', true);
            pc.catalog.set('series:20', 2020);
            await pass();
            const writes = server.writes.length;
            const kept = keepState.mock.calls.length;
            pc.calls.length = 0;

            const result = await pass();

            expect(server.writes.length).toBe(writes);
            expect(pc.calls).toEqual([]);
            expect(keepState.mock.calls.length).toBe(kept);
            expect(result.toPc).toEqual({
                favorites: 0,
                history: 0,
                positions: 0,
            });
            expect(result.toServer).toEqual({
                favorites: 0,
                history: 0,
                positions: 0,
            });
        });

        it('removed on the phone → removed on the PC; removed on the PC → removed on the server', async () => {
            const { server, pc, pass } = setup();
            pc.favorites.push(
                { favorite_id: 1, xtream_id: 10, type: 'movie' },
                { favorite_id: 2, xtream_id: 11, type: 'live' }
            );
            await pass();
            server.phone.favorite('movie', '10', false);
            pc.favorites.splice(1, 1);

            await pass();

            expect(pc.calls).toEqual(['removeFavorite 1']);
            expect(server.favorites.get('live:11')).toEqual({
                revision: 2,
                member: false,
            });
            expect(pc.favorites).toEqual([]);
        });

        it('a title the PC catalog lacks waits, then comes once loaded', async () => {
            const { server, pc, pass } = setup();
            server.phone.favorite('movie', '99', true);

            await pass();
            expect(pc.calls).toEqual([]);

            pc.catalog.set('movie:99', 990);
            await pass();
            expect(pc.calls).toEqual(['addFavorite 990']);
        });

        it('moved apart on both sides: the favourite stays', async () => {
            const { server, pc, pass } = setup();
            pc.favorites.push({ favorite_id: 1, xtream_id: 10, type: 'movie' });
            pc.catalog.set('movie:10', 1010);
            await pass();
            // The phone removes it while the PC removes then adds it again — or
            // the PC removes it while the phone adds it back.
            pc.favorites.splice(0, 1);
            server.phone.favorite('movie', '10', false);
            server.phone.favorite('movie', '10', true);

            await pass();

            expect(pc.calls).toEqual(['addFavorite 1010']);
            expect(server.favorites.get('movie:10')?.member).toBe(true);
        });

        it('a new incarnation of the account starts again from the union', async () => {
            const { server, pc, pass } = setup();
            pc.favorites.push({ favorite_id: 1, xtream_id: 10, type: 'movie' });
            await pass();
            server.incarnation.value = 'inc-2';
            server.favorites.clear();

            await pass();

            expect(server.favorites.get('movie:10')).toEqual({
                revision: 1,
                member: true,
            });
            expect(pc.calls).toEqual([]);
        });
    });

    describe('resume points', () => {
        it('the PC’s position goes to the server, exact to the second', async () => {
            const { server, pc, pass } = setup();
            pc.positions.push({
                contentXtreamId: 7,
                contentType: 'vod',
                positionSeconds: 1234.8,
                durationSeconds: 5400.2,
                audioCodec: 'ac3',
                updatedAt: '2026-11-30 19:00:00',
            });
            pc.positions.push({
                contentXtreamId: 70,
                contentType: 'episode',
                seriesXtreamId: 5,
                seasonNumber: 2,
                episodeNumber: 3,
                positionSeconds: 600,
                durationSeconds: 2400,
                updatedAt: '2026-11-30 19:00:00',
            });

            await pass();

            expect(server.activity.get('vod:7')).toMatchObject({
                resume: { positionSeconds: 1234, durationSeconds: 5400 },
                watched: false,
                // 5-TEL-FILM-SON-RETENU: the phone starts it by the relay.
                positionMetadata: { contentXtreamId: 7, audioCodec: 'ac3' },
            });
            expect(server.activity.get('episode:5:70')).toMatchObject({
                resume: { positionSeconds: 600, durationSeconds: 2400 },
                positionMetadata: {
                    contentXtreamId: 70,
                    seriesXtreamId: 5,
                    seasonNumber: 2,
                    episodeNumber: 3,
                },
            });
            const sent = server.writes.find(
                (w) => w.path === '/activity/operations'
            )!;
            expect(sent.body.operation).toMatchObject({
                kind: 'import',
                deviceId: 'pc-device',
                expectedRevision: 0,
            });
        });

        it('the PC’s resume points go oldest first, with their real time (« Reprendre » keeps its order on the phone)', async () => {
            const { server, pc, pass } = setup();
            // As the PC database may give them; one without a time.
            pc.positions.push(
                {
                    contentXtreamId: 3,
                    contentType: 'vod',
                    positionSeconds: 100,
                    durationSeconds: 5400,
                    updatedAt: '2026-11-29 21:00:07',
                },
                {
                    contentXtreamId: 1,
                    contentType: 'vod',
                    positionSeconds: 200,
                    durationSeconds: 5400,
                    updatedAt: '2026-11-27 18:30:00',
                },
                {
                    contentXtreamId: 2,
                    contentType: 'episode',
                    seriesXtreamId: 9,
                    positionSeconds: 300,
                    durationSeconds: 2400,
                    updatedAt: '2026-11-28 09:15:00',
                },
                {
                    contentXtreamId: 4,
                    contentType: 'vod',
                    positionSeconds: 50,
                    durationSeconds: 5400,
                }
            );

            await pass();

            const sent = server.writes.filter(
                (w) => w.path === '/activity/operations'
            );
            expect(
                sent.map((w) => [w.body.address.content.id, w.body.writtenAt])
            ).toEqual([
                ['4', undefined],
                ['1', '2026-11-27T18:30:00.000Z'],
                ['2', '2026-11-28T09:15:00.000Z'],
                ['3', '2026-11-29T21:00:07.000Z'],
            ]);
            expect(server.activity.get('vod:3')?.updatedAt).toBe(
                '2026-11-29T21:00:07.000Z'
            );
            expect(server.activity.get('episode:9:2')?.updatedAt).toBe(
                '2026-11-28T09:15:00.000Z'
            );
        });

        it('watched on the PC (90 %) is sent as watched, without a resume point', async () => {
            const { server, pc, pass } = setup();
            pc.positions.push({
                contentXtreamId: 8,
                contentType: 'vod',
                positionSeconds: 4900,
                durationSeconds: 5400,
            });
            await pass();
            expect(server.activity.get('vod:8')).toMatchObject({
                resume: null,
                watched: true,
            });
        });

        it('the phone’s last position comes to the PC; watched without a runtime is 1 s / 1 s, as the PC writes it', async () => {
            const { server, pc, pass } = setup();
            server.phone.position('vod:7', {
                resume: { positionSeconds: 2000, durationSeconds: 5400 },
                watched: false,
                positionMetadata: { contentXtreamId: 7, audioCodec: 'ac3' },
            });
            server.phone.position('episode:5:70', {
                resume: null,
                watched: true,
                positionMetadata: {
                    contentXtreamId: 70,
                    seriesXtreamId: 5,
                    seasonNumber: 1,
                    episodeNumber: 4,
                },
            });

            const result = await pass();

            expect(pc.calls).toEqual([
                'savePosition vod:7 2000/5400',
                'savePosition episode:70 1/1',
            ]);
            // 5-TEL-FILM-SON-RETENU: the sound the phone's viewing learnt.
            expect(pc.positions[0]).toMatchObject({ audioCodec: 'ac3' });
            expect(pc.positions[1]).toMatchObject({
                seriesXtreamId: 5,
                seasonNumber: 1,
                episodeNumber: 4,
            });
            expect(result.toPc.positions).toBe(2);
        });

        it('watched on the phone keeps the PC’s runtime', async () => {
            const { server, pc, pass } = setup();
            pc.positions.push({
                contentXtreamId: 7,
                contentType: 'vod',
                positionSeconds: 100,
                durationSeconds: 5400,
            });
            await pass();
            pc.calls.length = 0;
            server.phone.position('vod:7', { resume: null, watched: true });

            await pass();

            expect(pc.calls).toEqual(['savePosition vod:7 5400/5400']);
        });

        it('cleared on the PC → reset on the server; reset on the phone → cleared on the PC', async () => {
            const { server, pc, pass } = setup();
            pc.positions.push(
                {
                    contentXtreamId: 7,
                    contentType: 'vod',
                    positionSeconds: 100,
                    durationSeconds: 5400,
                },
                {
                    contentXtreamId: 9,
                    contentType: 'vod',
                    positionSeconds: 300,
                    durationSeconds: 5400,
                }
            );
            await pass();
            pc.calls.length = 0;
            pc.positions.splice(0, 1);
            server.phone.position('vod:9', { resume: null, watched: false });

            await pass();

            expect(server.activity.get('vod:7')).toMatchObject({
                resume: null,
                watched: false,
            });
            expect(pc.calls).toEqual(['clearPosition vod:9']);
            expect(pc.positions).toEqual([]);
        });

        it('moved on both sides: the later write wins', async () => {
            const { server, pc, pass } = setup();
            pc.positions.push({
                contentXtreamId: 7,
                contentType: 'vod',
                positionSeconds: 100,
                durationSeconds: 5400,
                updatedAt: '2026-11-30 19:00:00',
            });
            await pass();
            pc.calls.length = 0;
            // The phone at 20:00:xx; the PC wrote later, at 21:00.
            server.phone.position('vod:7', {
                resume: { positionSeconds: 2000, durationSeconds: 5400 },
                watched: false,
            });
            pc.positions[0] = {
                ...pc.positions[0],
                positionSeconds: 3000,
                updatedAt: '2026-11-30 21:00:00',
            };

            await pass();

            expect(pc.calls).toEqual([]);
            expect(server.activity.get('vod:7')?.resume).toEqual({
                positionSeconds: 3000,
                durationSeconds: 5400,
            });

            // Now the phone writes after the PC (its clock: 20:00:xx UTC is
            // before 21:00, so it is made later by the PC's older time).
            pc.positions[0] = {
                ...pc.positions[0],
                positionSeconds: 3100,
                updatedAt: '2026-11-30 18:00:00',
            };
            server.phone.position('vod:7', {
                resume: { positionSeconds: 4000, durationSeconds: 5400 },
                watched: false,
            });
            await pass();
            expect(pc.calls).toEqual(['savePosition vod:7 4000/5400']);
        });
    });

    describe('history', () => {
        it('a PC view goes to the server at its exact time, with its title', async () => {
            const { server, pc, pass } = setup();
            pc.recents.push({
                id: 1,
                xtream_id: 10,
                type: 'movie',
                title: 'Film vu',
                viewed_at: '2026-11-30 19:30:05',
            });

            await pass();

            const sent = server.writes.find(
                (w) => w.path === '/history/operations'
            )!;
            expect(sent.body.scope).toEqual({
                instanceId: INSTANCE,
                sourceId: 'remote',
                sourceIncarnation: 'inc-1',
                provider: 'xtream',
            });
            expect(sent.body.operation).toMatchObject({
                kind: 'touch',
                baseRevision: 0,
                viewedAt: Date.parse('2026-11-30T19:30:05Z'),
                reference: { provider: 'xtream', kind: 'movie', id: '10' },
                snapshot: { title: 'Film vu' },
            });
        });

        it('the PC’s views go oldest first with their own time: the phone shows the PC’s order and dates', async () => {
            const { server, pc, pass } = setup();
            // As the PC database gives them: the latest first.
            pc.recents.push(
                {
                    id: 3,
                    xtream_id: 30,
                    type: 'movie',
                    viewed_at: '2026-11-29 21:00:07',
                },
                {
                    id: 2,
                    xtream_id: 20,
                    type: 'movie',
                    viewed_at: '2026-11-28 09:15:00',
                },
                {
                    id: 1,
                    xtream_id: 10,
                    type: 'series',
                    viewed_at: '2026-11-27 18:30:00',
                }
            );

            await pass();

            const sent = server.writes
                .filter((w) => w.path === '/history/operations')
                .map((w) => w.body.operation.reference.id);
            expect(sent).toEqual(['10', '20', '30']);
            expect(
                server.history.items.map((item) => [
                    item.reference.id,
                    new Date(item.viewedAt).toISOString(),
                ])
            ).toEqual([
                ['10', '2026-11-27T18:30:00.000Z'],
                ['20', '2026-11-28T09:15:00.000Z'],
                ['30', '2026-11-29T21:00:07.000Z'],
            ]);
            // Nothing comes back to the PC, and a quiet pass sends nothing.
            expect(pc.calls).toEqual([]);
            const writes = server.writes.length;
            await pass();
            expect(server.writes.length).toBe(writes);
        });

        it('a phone view comes to the PC at the phone’s time; a quiet pass then does nothing', async () => {
            const { server, pc, pass } = setup();
            pc.catalog.set('series:20', 2020);
            server.phone.view(
                'series',
                '20',
                Date.parse('2026-11-30T19:45:12.345Z')
            );

            await pass();
            expect(pc.calls).toEqual(['addRecent 2020 2026-11-30 19:45:12']);

            pc.calls.length = 0;
            const writes = server.writes.length;
            await pass();
            expect(pc.calls).toEqual([]);
            expect(server.writes.length).toBe(writes);
        });

        it('removed on the phone → removed on the PC; removed on the PC → removed on the server', async () => {
            const { server, pc, pass } = setup();
            pc.catalog.set('movie:10', 1);
            pc.catalog.set('movie:11', 2);
            pc.recents.push(
                {
                    id: 1,
                    xtream_id: 10,
                    type: 'movie',
                    viewed_at: '2026-11-30 19:00:00',
                },
                {
                    id: 2,
                    xtream_id: 11,
                    type: 'movie',
                    viewed_at: '2026-11-30 19:00:01',
                }
            );
            await pass();
            pc.calls.length = 0;
            server.phone.unview('movie', '10');
            pc.recents.splice(1, 1);

            await pass();

            expect(pc.calls).toEqual(['removeRecent 1']);
            const item = server.history.items.find(
                (i) => i.reference.id === '11'
            )!;
            expect(item.removed).toBe(true);
        });

        it('removed on one side and viewed again on the other: kept', async () => {
            const { server, pc, pass } = setup();
            pc.catalog.set('movie:10', 1);
            pc.recents.push({
                id: 1,
                xtream_id: 10,
                type: 'movie',
                viewed_at: '2026-11-30 19:00:00',
            });
            await pass();
            pc.calls.length = 0;
            // The PC removes it; the phone watches it again.
            pc.recents.splice(0, 1);
            server.phone.view(
                'movie',
                '10',
                Date.parse('2026-11-30T20:10:00Z')
            );

            await pass();

            expect(pc.calls).toEqual(['addRecent 1 2026-11-30 20:10:00']);
            const item = server.history.items.find(
                (i) => i.reference.id === '10'
            )!;
            expect(item.removed).toBe(false);
        });

        /** The touches sent for one title, from the `from`-th write on. */
        const touches = (
            server: ReturnType<typeof fakeServer>,
            id: string,
            from = 0
        ) =>
            server.writes
                .slice(from)
                .filter(
                    (w) =>
                        w.path === '/history/operations' &&
                        w.body.operation.kind === 'touch' &&
                        w.body.operation.reference.id === id
                );
        const removed = (server: ReturnType<typeof fakeServer>, id: string) =>
            server.history.items.find((i) => i.reference.id === id)?.removed;

        it('removed on the phone after the PC’s last view (the PC row moved since the last pass): removed on the PC too, no touch sent', async () => {
            const { server, pc, pass } = setup();
            pc.recents.push({
                id: 1,
                xtream_id: 20,
                type: 'series',
                title: 'La Comtesse de Monte-Cristo',
                viewed_at: '2026-11-30 19:00:00',
            });
            await pass();
            pc.calls.length = 0;
            // An episode on the PC at 19:30 rewrites its series' row; the
            // phone removes the series after it, at the server's 20:00:01.
            pc.recents[0].viewed_at = '2026-11-30 19:30:00';
            server.phone.unview('series', '20');
            const from = server.writes.length;

            const result = await pass();

            expect(pc.calls).toEqual(['removeRecent 1']);
            expect(pc.recents).toEqual([]);
            expect(touches(server, '20', from)).toEqual([]);
            expect(removed(server, '20')).toBe(true);
            expect(result.toPc.history).toBe(1);
            expect(result.toServer.history).toBe(0);
            // Agreed: a quiet pass sends nothing and changes nothing.
            pc.calls.length = 0;
            const writes = server.writes.length;
            await pass();
            expect(pc.calls).toEqual([]);
            expect(server.writes.length).toBe(writes);
        });

        it('viewed again on the PC after the phone’s removal: kept', async () => {
            const { server, pc, pass } = setup();
            pc.recents.push({
                id: 1,
                xtream_id: 20,
                type: 'series',
                viewed_at: '2026-11-30 19:00:00',
            });
            await pass();
            pc.calls.length = 0;
            // The phone removes it at the server's 20:00:01; an episode on
            // the PC at 21:00 rewrites its row after that.
            server.phone.unview('series', '20');
            pc.recents[0].viewed_at = '2026-11-30 21:00:00';
            const from = server.writes.length;

            const result = await pass();

            expect(pc.calls).toEqual([]);
            expect(
                touches(server, '20', from).map(
                    (w) => w.body.operation.viewedAt
                )
            ).toEqual([Date.parse('2026-11-30T21:00:00Z')]);
            expect(removed(server, '20')).toBe(false);
            expect(result.toPc.history).toBe(0);
            expect(result.toServer.history).toBe(1);
        });

        it('same second: the PC keeps whole seconds, so a removal within the second of its last view wins', async () => {
            const { server, pc, pass } = setup();
            // PC ids 1, 2, 3: movies 10, 11, 12.
            for (const id of [1, 2, 3])
                pc.recents.push({
                    id,
                    xtream_id: 9 + id,
                    type: 'movie',
                    viewed_at: '2026-11-30 19:00:00',
                });
            await pass();
            pc.calls.length = 0;
            // Viewed again on the PC; removed on the phone at the start or
            // the end of the same second, or in the second before.
            pc.recents[0].viewed_at = '2026-11-30 20:30:05';
            pc.recents[1].viewed_at = '2026-11-30 20:30:05';
            pc.recents[2].viewed_at = '2026-11-30 20:30:06';
            const at = (time: string) => Date.parse(`2026-11-30T${time}Z`);
            server.phone.unview('movie', '10', at('20:30:05.000'));
            server.phone.unview('movie', '11', at('20:30:05.999'));
            server.phone.unview('movie', '12', at('20:30:05.999'));
            const from = server.writes.length;

            await pass();

            expect([...pc.calls].sort()).toEqual([
                'removeRecent 1',
                'removeRecent 2',
            ]);
            expect(touches(server, '10', from)).toEqual([]);
            expect(touches(server, '11', from)).toEqual([]);
            expect(touches(server, '12', from)).toHaveLength(1);
            expect(removed(server, '12')).toBe(false);
        });

        it('first pass (empty agreement): a newer removal wins, an older one keeps the row', async () => {
            const { server, pc, pass } = setup();
            // Before the PC's first pass, the phone viewed and removed movie
            // 10 at 20:30 (after the PC's 20:15 view) and movie 11 at 20:00
            // (before it).
            const at = (time: string) => Date.parse(`2026-11-30T${time}Z`);
            server.phone.view('movie', '10', at('18:00:00'));
            server.phone.unview('movie', '10', at('20:30:00'));
            server.phone.view('movie', '11', at('18:00:00'));
            server.phone.unview('movie', '11', at('20:00:00'));
            pc.recents.push(
                {
                    id: 1,
                    xtream_id: 10,
                    type: 'movie',
                    viewed_at: '2026-11-30 20:15:00',
                },
                {
                    id: 2,
                    xtream_id: 11,
                    type: 'movie',
                    viewed_at: '2026-11-30 20:15:00',
                }
            );

            const result = await pass();

            expect(pc.calls).toEqual(['removeRecent 1']);
            expect(touches(server, '10')).toEqual([]);
            expect(touches(server, '11')).toHaveLength(1);
            expect(removed(server, '10')).toBe(true);
            expect(removed(server, '11')).toBe(false);
            expect(result.toPc.history).toBe(1);
            expect(result.toServer.history).toBe(1);
        });

        it('a removal that fails on the PC is not agreed: the next pass makes it, still without a touch', async () => {
            const { server, pc, pass } = setup();
            pc.recents.push({
                id: 1,
                xtream_id: 20,
                type: 'series',
                viewed_at: '2026-11-30 19:00:00',
            });
            await pass();
            pc.recents[0].viewed_at = '2026-11-30 19:30:00';
            server.phone.unview('series', '20');
            const removeRecent = pc.db.removeRecent;
            pc.db.removeRecent = async () => {
                throw new Error('disk busy');
            };
            const from = server.writes.length;

            const failed = await pass();

            expect(failed.errors).toEqual([
                expect.stringContaining('disk busy'),
            ]);
            expect(pc.recents).toHaveLength(1);
            pc.db.removeRecent = removeRecent;
            pc.calls.length = 0;
            await pass();
            expect(pc.calls).toEqual(['removeRecent 1']);
            expect(pc.recents).toEqual([]);
            expect(touches(server, '20', from)).toEqual([]);
            expect(removed(server, '20')).toBe(true);
        });

        // "Clear all" on the phone (Hugo, 1 Dec 2026 14:43: the films left,
        // but a series viewed on the PC stayed in « Reprendre »).
        const onPhone = (server: ReturnType<typeof fakeServer>, id: string) => {
            const item = server.history.items.find(
                (i) => i.reference.id === id
            );
            return (
                !!item &&
                !item.removed &&
                item.revision > server.history.cleared
            );
        };

        it('cleared on the phone after the PC’s last view (the PC row moved since the last pass): removed on the PC too, no touch sent', async () => {
            const { server, pc, pass } = setup();
            pc.recents.push({
                id: 1,
                xtream_id: 20,
                type: 'series',
                title: 'La Comtesse de Monte-Cristo',
                viewed_at: '2026-11-30 19:00:00',
            });
            await pass();
            pc.calls.length = 0;
            // An episode on the PC at 19:30 rewrites its series' row; the
            // phone clears its history after it, at the server's 20:00:01.
            pc.recents[0].viewed_at = '2026-11-30 19:30:00';
            server.phone.clear();
            const from = server.writes.length;

            const result = await pass();

            expect(pc.calls).toEqual(['removeRecent 1']);
            expect(pc.recents).toEqual([]);
            expect(touches(server, '20', from)).toEqual([]);
            expect(onPhone(server, '20')).toBe(false);
            expect(result.toPc.history).toBe(1);
            expect(result.toServer.history).toBe(0);
            // Agreed: a quiet pass sends nothing and changes nothing.
            pc.calls.length = 0;
            const writes = server.writes.length;
            await pass();
            expect(pc.calls).toEqual([]);
            expect(server.writes.length).toBe(writes);
        });

        it('viewed again on the PC after the phone’s clear: kept', async () => {
            const { server, pc, pass } = setup();
            pc.recents.push({
                id: 1,
                xtream_id: 20,
                type: 'series',
                viewed_at: '2026-11-30 19:00:00',
            });
            await pass();
            pc.calls.length = 0;
            // The phone clears at the server's 20:00:01; an episode on the
            // PC at 21:00 rewrites its row after that.
            server.phone.clear();
            pc.recents[0].viewed_at = '2026-11-30 21:00:00';
            const from = server.writes.length;

            const result = await pass();

            expect(pc.calls).toEqual([]);
            expect(
                touches(server, '20', from).map(
                    (w) => w.body.operation.viewedAt
                )
            ).toEqual([Date.parse('2026-11-30T21:00:00Z')]);
            expect(onPhone(server, '20')).toBe(true);
            expect(result.toPc.history).toBe(0);
            expect(result.toServer.history).toBe(1);
        });

        it('a clear from an older server (no time): the PC row moved since the last pass stays, as before', async () => {
            const { server, pc, pass } = setup();
            pc.recents.push({
                id: 1,
                xtream_id: 20,
                type: 'series',
                viewed_at: '2026-11-30 19:00:00',
            });
            await pass();
            pc.calls.length = 0;
            pc.recents[0].viewed_at = '2026-11-30 19:30:00';
            server.phone.clear(null);
            const from = server.writes.length;

            const result = await pass();

            expect(pc.calls).toEqual([]);
            expect(touches(server, '20', from)).toHaveLength(1);
            expect(onPhone(server, '20')).toBe(true);
            expect(result.toServer.history).toBe(1);
        });

        // C279 a (Hugo, 1 Dec 2026 18:53).
        it('a PC view not on the server yet: kept on the first pass after an old clear, removed by a clear before the next pass', async () => {
            const { server, pc, pass } = setup();
            const at = (time: string) => Date.parse(`2026-11-30T${time}Z`);
            const row = (id: number, time: string) =>
                pc.recents.push({
                    id,
                    xtream_id: id,
                    type: 'movie',
                    viewed_at: `2026-11-30 ${time}`,
                });
            // Cleared on the phone at 20:00, before the PC was linked.
            server.phone.clear(at('20:00:00'));
            row(30, '19:00:00');
            await pass();
            expect(pc.calls).toEqual([]);
            expect(touches(server, '30')).toHaveLength(1);
            // Linked: 31 viewed on the PC at 21:00, "Clear all" at 21:00:30,
            // before the mirror's next pass (once a minute).
            row(31, '21:00:00');
            server.phone.clear(at('21:00:30'));
            const from = server.writes.length;
            await pass();
            expect(pc.calls).toContain('removeRecent 31');
            expect(pc.recents).toEqual([]);
            expect(touches(server, '31', from)).toEqual([]);
            expect(onPhone(server, '31')).toBe(false);
        });

        it('first pass: the later of a clear and a removal, at or after the PC’s last view (within its second too), removes the row', async () => {
            const { server, pc, pass } = setup();
            const at = (time: string) => Date.parse(`2026-11-30T${time}Z`);
            // Before the PC's first pass, on the phone: movies 10 to 12
            // viewed at 18:00, 12 removed at 19:00, "Clear all" at
            // 20:00:00.500, then 13 viewed at 20:10 and removed at 20:30.
            for (const id of ['10', '11', '12'])
                server.phone.view('movie', id, at('18:00:00'));
            server.phone.unview('movie', '12', at('19:00:00'));
            server.phone.clear(at('20:00:00.500'));
            server.phone.view('movie', '13', at('20:10:00'));
            server.phone.unview('movie', '13', at('20:30:00'));
            // The PC's last views (PC id = movie id): 10 within the clear's
            // second, 11 the second after it, 12 after its removal but
            // before the clear, 13 after the clear but before its removal.
            const views: [number, string][] = [
                [10, '20:00:00'],
                [11, '20:00:01'],
                [12, '19:30:00'],
                [13, '20:20:00'],
            ];
            for (const [id, time] of views)
                pc.recents.push({
                    id,
                    xtream_id: id,
                    type: 'movie',
                    viewed_at: `2026-11-30 ${time}`,
                });

            const result = await pass();

            // Oldest PC view first: 12, 10, (11 sent), 13.
            expect(pc.calls).toEqual([
                'removeRecent 12',
                'removeRecent 10',
                'removeRecent 13',
            ]);
            expect(pc.recents.map((row) => row.xtream_id)).toEqual([11]);
            for (const id of ['10', '12', '13'])
                expect(touches(server, id)).toEqual([]);
            expect(touches(server, '11')).toHaveLength(1);
            expect(onPhone(server, '11')).toBe(true);
            expect(result.toPc.history).toBe(3);
            expect(result.toServer.history).toBe(1);
        });
    });

    it('one account failing leaves the others to go through', async () => {
        const server = fakeServer();
        const pc = fakePc();
        pc.favorites.push({ favorite_id: 1, xtream_id: 10, type: 'movie' });
        const result = await mirrorActivity({
            apiUrl: API,
            code: 'code-1',
            instanceId: INSTANCE,
            deviceId: 'pc-device',
            accounts: async () => [
                { pcId: 'gone', remoteId: 'missing' },
                { pcId: 'pc-1', remoteId: 'remote' },
            ],
            db: pc.db,
            state: () => ({}),
            keepState: () => undefined,
            fetch: (async (url: string, init?: RequestInit) =>
                url.includes('/missing')
                    ? new Response('', { status: 404 })
                    : server.fetch(url, init)) as unknown as typeof fetch,
        });
        expect(result.errors).toEqual([
            expect.stringContaining(
                'gone: Hosted server /favorites/sources/missing: 404'
            ),
        ]);
        expect(server.favorites.get('movie:10')?.member).toBe(true);
    });
});

describe('activity mirror helpers', () => {
    it('reads and writes the PC database time (UTC, to the second)', () => {
        expect(sqliteTime('2026-11-30 19:30:05')).toBe(
            Date.parse('2026-11-30T19:30:05Z')
        );
        expect(sqliteStamp(Date.parse('2026-11-30T19:30:05.999Z'))).toBe(
            '2026-11-30 19:30:05'
        );
        expect(Number.isNaN(sqliteTime(''))).toBe(true);
    });

    it('prints a position as the PC compares it', () => {
        expect(positionPrint(undefined)).toBeNull();
        expect(
            positionPrint({
                contentXtreamId: 1,
                contentType: 'vod',
                positionSeconds: 89.6,
                durationSeconds: 100,
            })
        ).toBe('w');
        expect(
            positionPrint({
                contentXtreamId: 1,
                contentType: 'vod',
                positionSeconds: 12.9,
                durationSeconds: null,
            })
        ).toBe('12/0');
    });

    it('a server reset without a position is no position on the PC', () => {
        expect(
            positionFromServer(
                'vod:1',
                { revision: 2, resume: null, watched: false },
                undefined
            )
        ).toBeNull();
    });
});
