import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import type { ServerStorage } from './server-storage';
import { withTempStorage } from './server-storage.spec-helpers';
import { serverUserState } from './server-user-state.table';

const start = (storage: ServerStorage) =>
    createWebBackendApp({
        clientOrigins: ['http://localhost:4200'],
        httpClient: new StubHttpClient(),
        resolveHostname: resolvePublicHost,
        storage,
        accessToken: 'test-token',
    });
const rows = (storage: ServerStorage) =>
    storage.database.db
        .select({
            namespace: serverUserState.namespace,
            playlistId: serverUserState.playlistId,
        })
        .from(serverUserState)
        .all()
        .map(({ namespace, playlistId }) => `${namespace}/${playlistId}`)
        .sort();

// 3R-ENLEVER-NE-REPONDENT-PAS-F4: a server an Aurora of before filled.
describe('the titles that did not answer, kept by the server of before', () => {
    it('leave when it starts, of every account, with their two counters — nothing else', () =>
        withTempStorage((storage) => {
            for (const [namespace, playlistId] of [
                ['aurora-muted-titles', 'a'],
                ['aurora-muted-titles', 'b'],
                ['aurora-home-hidden', 'a'],
                ['xtream-hidden', 'b'],
            ])
                storage.database.db
                    .insert(serverUserState)
                    .values({
                        namespace,
                        playlistId,
                        value: '{}',
                        updatedAt: '2026-12-18T00:00:00.000Z',
                    })
                    .run();
            const { playlists } = storage;
            playlists.setAppState('aurora:muted-revision', '12');
            playlists.setAppState('aurora:muted-pruned', '3');
            playlists.setAppState('aurora:home-hidden-revision', '7');

            start(storage);

            expect(rows(storage)).toEqual([
                'aurora-home-hidden/a',
                'xtream-hidden/b',
            ]);
            expect(playlists.getAppState('aurora:muted-revision')).toBeNull();
            expect(playlists.getAppState('aurora:muted-pruned')).toBeNull();
            expect(playlists.getAppState('aurora:home-hidden-revision')).toBe(
                '7'
            );
            // A second start finds nothing, and breaks nothing.
            expect(() => start(storage)).not.toThrow();
        }));

    it('a phone still on the app of before is told the route is gone (404: it stops asking)', () =>
        withTempStorage((storage) =>
            withServer(start(storage), async (url) => {
                const headers = {
                    authorization: 'Bearer test-token',
                    'content-type': 'application/json',
                    'x-iptvnator-instance-id': storage.database.instanceId,
                };
                const read = await fetch(`${url}/v1/aurora/muted?since=0`, {
                    headers,
                });
                expect(read.status).toBe(404);
                const given = await fetch(`${url}/v1/aurora/muted`, {
                    method: 'POST',
                    headers,
                    body: '{}',
                });
                expect(given.status).toBe(404);
                // The same phone, the same key: its other lists still answer.
                const home = await fetch(
                    `${url}/v1/aurora/home-hidden?since=0`,
                    { headers }
                );
                expect(home.status).toBe(200);
            })
        ));
});
