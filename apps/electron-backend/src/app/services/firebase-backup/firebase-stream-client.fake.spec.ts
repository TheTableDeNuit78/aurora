/**
 * 3R-FIREBASE-ECOUTE-DIRECT: the stream client against the fake Firebase
 * and its stream relay (`testing/fake-firebase-stream.ts`), on this PC only —
 * real HTTP, never a request to Firebase.
 */
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { FirebaseStreamClient } from './firebase-stream-client';
import type { FirebaseStreamEnd } from './firebase-stream-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import {
    startFakeFirebaseStream,
    type FakeFirebaseStream,
} from './testing/fake-firebase-stream';

async function waitFor(done: () => boolean, ms = 3_000): Promise<void> {
    const until = Date.now() + ms;
    while (!done()) {
        if (Date.now() > until) throw new Error('waited too long');
        await new Promise((r) => setTimeout(r, 10));
    }
}

const place = (at: number, by: string, v: unknown) => ({ at, by, v });

describe('FirebaseStreamClient against the fake Firebase relay', () => {
    let fake: FakeFirebase;
    let relay: FakeFirebaseStream;
    let rest: FirebaseRestClient;
    let session: FirebaseSession;
    const closers: (() => void)[] = [];

    beforeEach(async () => {
        fake = await startFakeFirebase();
        relay = await startFakeFirebaseStream(fake, { keepAliveMs: 50 });
        rest = new FirebaseRestClient(relay.config);
        session = await rest.signUp('hugo@example.test', 'mot-de-passe-1');
    });

    afterEach(async () => {
        for (const close of closers.splice(0)) close();
        await relay.close();
        await fake.close();
    });

    const open = (path: string[]) => {
        const events: [string, unknown][] = [];
        const ends: FirebaseStreamEnd[] = [];
        const stream = new FirebaseStreamClient(relay.config).open(
            session,
            ['users', session.uid, ...path],
            {
                onEvent: (event, data) =>
                    events.push([event, JSON.parse(data) as unknown]),
                onEnd: (end) => ends.push(end),
            }
        );
        closers.push(() => stream.close());
        return { events, ends, stream };
    };
    const named = (events: [string, unknown][], name: string) =>
        events.filter(([event]) => event === name);

    it('the whole place first, then each write under it (a multi-path patch), keep-alive between', async () => {
        await rest.update(session, ['users', session.uid], {
            'favorites/acc/movie/1': place(1, 'pc-a', 1),
        });
        const t = open(['favorites']);
        await waitFor(() => t.events.length >= 1);
        expect(t.events[0]).toEqual([
            'put',
            {
                path: '/',
                data: { acc: { movie: { '1': place(1, 'pc-a', 1) } } },
            },
        ]);
        expect(relay.openStreams).toBe(1);
        expect(relay.streamPaths).toEqual([`users/${session.uid}/favorites`]);

        await rest.update(session, ['users', session.uid], {
            'favorites/acc/movie/2': place(2, 'pc-a', 2),
            'positions/acc/movie/2': place(2, 'pc-a', 30),
        });
        await waitFor(() => named(t.events, 'patch').length === 1);
        expect(named(t.events, 'patch')).toEqual([
            [
                'patch',
                { path: '/', data: { 'acc/movie/2': place(2, 'pc-a', 2) } },
            ],
        ]);
        await waitFor(() => named(t.events, 'keep-alive').length > 0);

        t.stream.close();
        await waitFor(() => relay.openStreams === 0);
        expect(t.ends).toEqual([]);
    });

    it('one relay per PC: a write through one is heard on the other; each its own reads', async () => {
        const other = await startFakeFirebaseStream(fake);
        closers.push(() => void other.close());
        const events: string[] = [];
        const stream = new FirebaseStreamClient(other.config).open(
            session,
            ['users', session.uid, 'categories'],
            { onEvent: (event) => events.push(event), onEnd: () => undefined }
        );
        closers.push(() => stream.close());
        await waitFor(() => other.openStreams === 1);

        await rest.update(session, ['users', session.uid], {
            'categories/acc/movie/41': place(5, 'pc-a', 'sealed'),
        });
        await rest.read(session, ['users', session.uid, 'pins']);
        await waitFor(() => events.indexOf('patch') >= 0);
        expect(events.slice(0, 2)).toEqual(['put', 'patch']);

        expect(relay.openStreams).toBe(0);
        expect(relay.plainReads).toEqual([`users/${session.uid}/pins`]);
        expect(other.plainReads).toEqual([]);
        expect(other.streamPaths).toEqual([`users/${session.uid}/categories`]);
    });

    it('a token expired before opening: ended « expired » (renewed, then opened)', async () => {
        fake.expireTokens();
        const t = open(['pins']);
        await waitFor(() => t.ends.length === 1);
        expect(t.ends).toEqual(['expired']);
        expect(relay.openStreams).toBe(0);
    });

    it('revoked while open: auth_revoked, then the end of the stream', async () => {
        const t = open(['settings']);
        await waitFor(() => relay.openStreams === 1);
        relay.revokeStreams();
        await waitFor(() => t.ends.length === 1);
        expect(named(t.events, 'auth_revoked')).toHaveLength(1);
        expect(t.ends).toEqual([null]);
    });

    it('cut by the server: ended (null), to be opened again', async () => {
        const t = open(['recent']);
        await waitFor(() => relay.openStreams === 1);
        relay.dropStreams();
        await waitFor(() => t.ends.length === 1);
        expect(t.ends).toEqual([null]);
    });

    it('another user: denied, nothing heard', async () => {
        const other = await rest.signUp('autre@example.test', 'mot-de-passe-2');
        const events: string[] = [];
        const ends: FirebaseStreamEnd[] = [];
        const stream = new FirebaseStreamClient(relay.config).open(
            other,
            ['users', session.uid, 'favorites'],
            {
                onEvent: (event) => events.push(event),
                onEnd: (end) => ends.push(end),
            }
        );
        closers.push(() => stream.close());
        await waitFor(() => ends.length === 1);
        expect(ends).toEqual(['denied']);
        expect(events).toEqual([]);
    });
});
