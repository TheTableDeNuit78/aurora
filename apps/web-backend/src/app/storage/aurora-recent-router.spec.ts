import {
    AURORA_RECENT_PATH,
    HOSTED_MIRROR_HEADER,
    parseAuroraRecent,
} from '@iptvnator/shared/interfaces';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { AURORA_RECENT_STATE_KEY } from './aurora-recent-router';
import { deletePlaylistWithState, type ServerStorage } from './server-storage';
import { withTempStorage } from './server-storage.spec-helpers';

const account = (id: string) => ({
    _id: id,
    title: 'Provider',
    type: 'xtream',
    serverUrl: 'https://provider.test',
    username: 'user',
    password: 'private',
});
const app = (storage: ServerStorage) =>
    createWebBackendApp({
        clientOrigins: ['http://localhost:4200'],
        httpClient: new StubHttpClient(),
        resolveHostname: resolvePublicHost,
        storage,
        accessToken: 'test-token',
    });
const phone = (storage: ServerStorage, instanceId?: string) => ({
    authorization: 'Bearer test-token',
    'x-iptvnator-instance-id': instanceId ?? storage.database.instanceId,
});
const pc = (storage: ServerStorage, extra: Record<string, string> = {}) => ({
    ...phone(storage),
    [HOSTED_MIRROR_HEADER]: '1',
    'content-type': 'application/json',
    ...extra,
});
const title = (account: string, id: number, type: 'movie' | 'series') => ({
    id,
    playlist_id: account,
    playlist_name: 'Provider',
    xtream_id: id,
    title: `FR - Titre ${id}`,
    type,
    added_at: String(1_765_000_000 - id),
    backdrop_url: `http://b/${id}.jpg`,
});
const recent = (version: string) => ({
    version,
    french: { movies: [title('acc-1', 1, 'movie')], series: [] },
    all: {
        movies: [title('acc-1', 1, 'movie'), title('acc-2', 2, 'movie')],
        series: [title('acc-2', 3, 'series')],
    },
});

async function put(
    url: string,
    headers: Record<string, string>,
    body: unknown
) {
    return fetch(`${url}${AURORA_RECENT_PATH}`, {
        method: 'PUT',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
}
const get = (url: string, headers: Record<string, string>) =>
    fetch(`${url}${AURORA_RECENT_PATH}`, { headers });
/** An answer's body, its fields read by the checks. */
const answerBody = async (answer: Response) =>
    (await answer.json()) as { code?: string; version?: string };

describe('the PC puts its Home newest for its phone (3R-TEL-ACCUEIL-NOUVEAUTES-F5)', () => {
    it('serves what the PC put, kept in the base across a restart', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc-1'), { keepPayload: false });
            storage.playlists.upsert(account('acc-2'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const none = await get(url, phone(storage));
                expect(none.status).toBe(404);
                expect((await answerBody(none)).code).toBe('no_recent');

                expect((await put(url, pc(storage), recent('v1'))).status).toBe(
                    204
                );
                const read = await get(url, phone(storage));
                expect(read.status).toBe(200);
                expect(read.headers.get('cache-control')).toBe('no-store');
                expect(parseAuroraRecent(await read.json())).toEqual(
                    recent('v1')
                );

                expect((await put(url, pc(storage), recent('v2'))).status).toBe(
                    204
                );
                expect(
                    (await answerBody(await get(url, phone(storage)))).version
                ).toBe('v2');
            });
            // The server restarted: read back from its base.
            await withServer(app(storage), async (url) => {
                expect(await (await get(url, phone(storage))).json()).toEqual(
                    recent('v2')
                );
                // Without the instance, the phone may read too.
                const bare = await get(url, {
                    authorization: 'Bearer test-token',
                });
                expect(bare.status).toBe(200);
            });
        }));

    it('never serves a title of an account gone from the server', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc-1'), { keepPayload: false });
            storage.playlists.upsert(account('acc-2'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                await put(url, pc(storage), recent('v1'));
                deletePlaylistWithState(storage, 'acc-2');
                expect(await (await get(url, phone(storage))).json()).toEqual({
                    version: 'v1',
                    french: {
                        movies: [title('acc-1', 1, 'movie')],
                        series: [],
                    },
                    all: { movies: [title('acc-1', 1, 'movie')], series: [] },
                });
            });
        }));

    it('takes a put from the PC of this server only, of the right shape', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc-1'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const refused = async (
                    headers: Record<string, string>,
                    body: unknown,
                    status: number,
                    error: string
                ) => {
                    const answer = await put(url, headers, body);
                    expect(answer.status).toBe(status);
                    expect((await answerBody(answer)).code).toBe(error);
                };
                // The phone (no mirror header) never puts.
                await refused(
                    { ...phone(storage), 'content-type': 'application/json' },
                    recent('v1'),
                    403,
                    'pc_only'
                );
                await refused(
                    pc(storage, { 'x-iptvnator-instance-id': 'another' }),
                    recent('v1'),
                    409,
                    'instance_changed'
                );
                await refused(
                    pc(storage),
                    { version: 'v1' },
                    400,
                    'invalid_recent'
                );
                await refused(pc(storage), [], 400, 'invalid_recent');
                expect(
                    (await put(url, pc(storage), 'x'.repeat(1_100_000))).status
                ).toBe(413);
                // Nothing kept from any of them.
                expect((await get(url, phone(storage))).status).toBe(404);
                expect(
                    storage.playlists.getAppState(AURORA_RECENT_STATE_KEY)
                ).toBeNull();
                // Another server's phone reads nothing here.
                expect((await get(url, phone(storage, 'another'))).status).toBe(
                    409
                );
            });
        }));

    it('answers 404 for a damaged value kept in the base', () =>
        withTempStorage(async (storage) => {
            storage.playlists.setAppState(AURORA_RECENT_STATE_KEY, '{oops');
            await withServer(app(storage), async (url) => {
                expect((await get(url, phone(storage))).status).toBe(404);
            });
        }));
});
