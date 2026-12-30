import {
    FirebaseBackupError,
    FirebaseRestClient,
    firebaseKey,
    fromFirebaseKey,
    type FirebaseErrorCode,
    type FirebaseProjectConfig,
    type FirebaseSession,
} from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';

const EMAIL = 'hugo@example.test';
const PASSWORD = 'Tres-Secret-42';
const HOUR = 3_600_000;

const STUB_CONFIG: FirebaseProjectConfig = {
    apiKey: 'stub-api-key-0123',
    databaseUrl: 'https://stub-default-rtdb.europe-west1.firebasedatabase.app',
};
/** What a stubbed exchange must never let out. */
const STUB_SECRETS = [
    'stub-api-key-0123',
    'stub-id-token-0123',
    'stub-refresh-token-4567',
    'firebasedatabase.app',
    'googleapis',
];

let fake: FakeFirebase;
let client: FirebaseRestClient;

beforeEach(async () => {
    fake = await startFakeFirebase();
    client = new FirebaseRestClient(fake.config);
});

afterEach(async () => {
    await fake.close();
});

const mine = (session: FirebaseSession, ...rest: string[]): string[] => [
    'users',
    session.uid,
    ...rest,
];

/** How many `POST …/token` (renewals) the fake has seen. */
const renewals = (on: FakeFirebase = fake): number =>
    on.requests.filter(
        (request) =>
            request.method === 'POST' && request.path.endsWith('/token')
    ).length;

const calls = (method: string, on: FakeFirebase = fake): number =>
    on.requests.filter((request) => request.method === method).length;

function stubSession(): FirebaseSession {
    return {
        uid: 'u-stub',
        email: EMAIL,
        idToken: 'stub-id-token-0123',
        refreshToken: 'stub-refresh-token-4567',
        expiresAt: Date.now() + HOUR,
    };
}

/** A `fetch` that answers every call with `status` and `body`. */
function answering(
    status: number,
    body: unknown
): { readonly fetch: typeof fetch; readonly urls: string[] } {
    const urls: string[] = [];
    const stub = async (input: unknown): Promise<Response> => {
        urls.push(String(input));
        const text = typeof body === 'string' ? body : JSON.stringify(body);
        return new Response(text, { status });
    };
    return { fetch: stub, urls };
}

/** A `fetch` that keeps each request as it goes out, and answers `body`. */
function recording(body: unknown): {
    readonly fetch: typeof fetch;
    readonly sent: unknown[];
} {
    const sent: unknown[] = [];
    const stub = async (
        input: unknown,
        init: RequestInit = {}
    ): Promise<Response> => {
        const headers = new Headers(init.headers);
        sent.push({
            url: String(input),
            method: init.method,
            type: headers.get('content-type'),
            locale: headers.get('x-firebase-locale'),
            body: JSON.parse(String(init.body)),
        });
        return new Response(JSON.stringify(body), { status: 200 });
    };
    return { fetch: stub, sent };
}

/**
 * Waits for `promise` to fail with `code`, and checks that nothing the
 * caller could show or log carries the password, a token, the API key or
 * an address.
 */
async function failure(
    promise: Promise<unknown>,
    code: FirebaseErrorCode,
    secrets: readonly string[] = []
): Promise<FirebaseBackupError> {
    let caught: unknown = null;
    try {
        await promise;
    } catch (error) {
        caught = error;
    }
    expect(caught).toBeInstanceOf(FirebaseBackupError);
    const error = caught as FirebaseBackupError;
    expect(error.code).toBe(code);
    const told = [
        error.message,
        error.stack ?? '',
        JSON.stringify(error),
        String(error),
    ].join('\n');
    for (const secret of [PASSWORD, fake.config.apiKey, ...secrets])
        expect(told).not.toContain(secret);
    expect(told).not.toMatch(/[?&](?:auth|key)=/);
    expect(told).not.toContain('127.0.0.1');
    return error;
}

describe('FirebaseRestClient — accounts', () => {
    it('creates an account, then signs in to the same uid', async () => {
        const created = await client.signUp(EMAIL, PASSWORD);
        const again = await client.signIn(EMAIL, PASSWORD);
        expect(again.uid).toBe(created.uid);
        expect(again.email).toBe(EMAIL);
        expect(again.idToken).not.toBe(created.idToken);
        expect(created.expiresAt).toBeGreaterThan(Date.now() + HOUR - 60_000);
        expect(fake.requests.map((request) => request.path)).toEqual([
            '/identitytoolkit/v1/accounts:signUp',
            '/identitytoolkit/v1/accounts:signInWithPassword',
        ]);
    });

    it('refuses a wrong password or an unknown e-mail as wrong-credentials', async () => {
        await client.signUp(EMAIL, PASSWORD);
        await failure(
            client.signIn(EMAIL, 'Not-The-Password-7'),
            'wrong-credentials',
            ['Not-The-Password-7']
        );
        await failure(
            client.signIn('nobody@example.test', PASSWORD),
            'wrong-credentials'
        );
    });

    it('refuses an e-mail already taken as email-exists', async () => {
        await client.signUp(EMAIL, PASSWORD);
        await failure(
            client.signUp(EMAIL, 'Another-Secret-8'),
            'email-exists',
            ['Another-Secret-8']
        );
    });

    it('refuses a password under 6 characters as weak-password', async () => {
        await failure(client.signUp(EMAIL, 'k9#Zq'), 'weak-password', [
            'k9#Zq',
        ]);
        // Nothing was created.
        await failure(client.signIn(EMAIL, PASSWORD), 'wrong-credentials');
    });

    it('changes the password (accounts:update): a new session that renews and changes again, the new password signs in, the old one no longer, every earlier session of the account cut, another account kept (3R-FIREBASE-CHANGER-MDP)', async () => {
        const NEW = 'Nouveau-Secret-43';
        const created = await client.signUp(EMAIL, PASSWORD);
        const other = await client.signIn(EMAIL, PASSWORD); // the other PC, before the change
        const stranger = await client.signUp('autre@example.test', PASSWORD);
        const changed = await client.changePassword(created, NEW);
        expect(changed.uid).toBe(created.uid);
        expect(changed.email).toBe(EMAIL);
        expect(changed.idToken).not.toBe(created.idToken);
        expect(changed.refreshToken).not.toBe(created.refreshToken);
        expect(changed.expiresAt).toBeGreaterThan(Date.now() + HOUR - 60_000);
        expect(fake.requests.map((request) => request.path)).toEqual([
            '/identitytoolkit/v1/accounts:signUp',
            '/identitytoolkit/v1/accounts:signInWithPassword',
            '/identitytoolkit/v1/accounts:signUp',
            '/identitytoolkit/v1/accounts:update',
        ]);
        await expect(client.signIn(EMAIL, NEW)).resolves.toMatchObject({
            uid: created.uid,
        });
        await failure(client.signIn(EMAIL, PASSWORD), 'wrong-credentials');
        // Firebase cuts every earlier session of the account, the other PC's too: their renewal is refused; the new one renews.
        await failure(client.refresh(created), 'signed-out', [
            created.idToken,
            created.refreshToken,
        ]);
        await failure(client.refresh(other), 'signed-out', [
            other.idToken,
            other.refreshToken,
        ]);
        // Another account keeps its sessions.
        await expect(client.refresh(stranger)).resolves.toMatchObject({
            uid: stranger.uid,
        });
        await expect(
            client.signIn('autre@example.test', PASSWORD)
        ).resolves.toMatchObject({ uid: stranger.uid });
        // The new session lives: it renews, and changes the password again
        // (the way back of a half change starts from it).
        await expect(client.refresh(changed)).resolves.toMatchObject({
            uid: created.uid,
        });
        const back = await client.changePassword(changed, PASSWORD);
        expect(back.uid).toBe(created.uid);
        await expect(client.signIn(EMAIL, PASSWORD)).resolves.toMatchObject({
            uid: created.uid,
        });
        await failure(client.signIn(EMAIL, NEW), 'wrong-credentials', [NEW]);
    });

    it('refuses a new password under 6 characters as weak-password, and gives offline without network', async () => {
        const created = await client.signUp(EMAIL, PASSWORD);
        await failure(
            client.changePassword(created, 'k9#Zq'),
            'weak-password',
            ['k9#Zq', created.idToken]
        );
        await expect(client.signIn(EMAIL, PASSWORD)).resolves.toMatchObject({
            uid: created.uid,
        });
        await expect(client.refresh(created)).resolves.toMatchObject({
            uid: created.uid,
        });
        fake.setOffline(true);
        await failure(
            client.changePassword(created, 'Nouveau-Secret-43'),
            'offline',
            ['Nouveau-Secret-43', created.idToken]
        );
        fake.setOffline(false);
        await expect(client.refresh(created)).resolves.toMatchObject({
            uid: created.uid,
        });
    });

    it('refuses accounts:update with an expired or unknown id token as signed-out, and changes nothing', async () => {
        const created = await client.signUp(EMAIL, PASSWORD);
        await failure(
            client.changePassword(
                { ...created, idToken: 'fake-id-unknown' },
                'Nouveau-Secret-43'
            ),
            'signed-out',
            ['Nouveau-Secret-43', 'fake-id-unknown']
        );
        fake.expireTokens();
        await failure(
            client.changePassword(created, 'Nouveau-Secret-43'),
            'signed-out',
            ['Nouveau-Secret-43', created.idToken]
        );
        await expect(client.refresh(created)).resolves.toMatchObject({
            uid: created.uid,
        });
        await expect(client.signIn(EMAIL, PASSWORD)).resolves.toMatchObject({
            uid: created.uid,
        });
        await failure(
            client.signIn(EMAIL, 'Nouveau-Secret-43'),
            'wrong-credentials'
        );
        expect(
            fake.requests.filter(
                (request) =>
                    request.path === '/identitytoolkit/v1/accounts:update'
            )
        ).toHaveLength(2);
    });

    it('refuses accounts:update with an id token past its lifetime as signed-out', async () => {
        const stale = await startFakeFirebase({ tokenLifetimeSeconds: 0 });
        try {
            const staleClient = new FirebaseRestClient(stale.config);
            const session = await staleClient.signUp(EMAIL, PASSWORD);
            await failure(
                staleClient.changePassword(session, 'Nouveau-Secret-43'),
                'signed-out',
                ['Nouveau-Secret-43', session.idToken, stale.config.apiKey]
            );
        } finally {
            await stale.close();
        }
    });

    it.each<[string, FirebaseErrorCode]>([
        ['CREDENTIAL_TOO_OLD_LOGIN_AGAIN', 'signed-out'],
        ['INVALID_ID_TOKEN', 'signed-out'],
        ['TOKEN_EXPIRED', 'signed-out'],
        [
            'WEAK_PASSWORD : Password should be at least 6 characters',
            'weak-password',
        ],
        [
            'PASSWORD_DOES_NOT_MEET_REQUIREMENTS : Missing password requirements: [Password must contain a numeric character]',
            'weak-password',
        ],
        ['USER_DISABLED', 'denied'],
        ['TOO_MANY_ATTEMPTS_TRY_LATER', 'too-many-attempts'],
        ['USER_NOT_FOUND', 'wrong-credentials'],
    ])(
        'names the password-change refusal « %s » %s, never bad-response',
        async (message, code) => {
            const stub = answering(400, { error: { code: 400, message } });
            const refused = new FirebaseRestClient(STUB_CONFIG, {
                fetch: stub.fetch,
            });
            const error = await failure(
                refused.changePassword(stubSession(), 'Nouveau-Secret-43'),
                code,
                [...STUB_SECRETS, 'Nouveau-Secret-43']
            );
            expect(error.status).toBe(400);
            expect(stub.urls).toHaveLength(1);
            expect(stub.urls[0]).toContain('/accounts:update?key=');
        }
    );

    it('speaks accounts:update as the REST docs say, and keeps the e-mail it had', async () => {
        const stub = recording({
            localId: 'u-stub',
            idToken: 'new-id-token-89',
            refreshToken: 'new-refresh-token-01',
            expiresIn: '7200',
        });
        const changing = new FirebaseRestClient(STUB_CONFIG, {
            fetch: stub.fetch,
            now: () => 1_000_000,
        });
        const changed = await changing.changePassword(
            stubSession(),
            'Nouveau-Secret-43'
        );
        // Exactly these fields: an `email` here would change the account's address.
        expect(stub.sent).toEqual([
            {
                url: 'https://identitytoolkit.googleapis.com/v1/accounts:update?key=stub-api-key-0123',
                method: 'POST',
                type: 'application/json',
                locale: null,
                body: {
                    idToken: 'stub-id-token-0123',
                    password: 'Nouveau-Secret-43',
                    returnSecureToken: true,
                },
            },
        ]);
        // The answer gives no e-mail: the session keeps the one it had.
        expect(changed).toMatchObject({
            uid: 'u-stub',
            email: EMAIL,
            idToken: 'new-id-token-89',
            refreshToken: 'new-refresh-token-01',
            expiresAt: 1_000_000 + 2 * HOUR,
        });
    });

    it('asks for the « Mot de passe oublié ? » e-mail as the REST docs say, in French; an unknown address, « wrong-credentials »', async () => {
        const stub = recording({ email: EMAIL });
        const asking = new FirebaseRestClient(STUB_CONFIG, {
            fetch: stub.fetch,
        });
        await asking.sendPasswordReset(EMAIL);
        expect(stub.sent).toEqual([
            {
                url: 'https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=stub-api-key-0123',
                method: 'POST',
                type: 'application/json',
                locale: 'fr',
                body: { requestType: 'PASSWORD_RESET', email: EMAIL },
            },
        ]);
        await failure(
            client.sendPasswordReset('personne@example.test'),
            'wrong-credentials',
            ['personne@example.test']
        );
        expect(fake.resetEmails).toEqual([]);
    });

    it('refuses a wrong API key as not-configured', async () => {
        const wrong = new FirebaseRestClient({
            ...fake.config,
            apiKey: 'AIza-not-this-one',
        });
        await failure(wrong.signUp(EMAIL, PASSWORD), 'not-configured', [
            'AIza-not-this-one',
        ]);
        await failure(wrong.signIn(EMAIL, PASSWORD), 'not-configured', [
            'AIza-not-this-one',
        ]);
    });

    it('refuses an empty key or an unsafe address before any request', async () => {
        const stub = answering(200, {});
        const session = stubSession();
        const noKey = new FirebaseRestClient(
            { ...STUB_CONFIG, apiKey: '  ' },
            { fetch: stub.fetch }
        );
        await failure(noKey.signIn(EMAIL, PASSWORD), 'not-configured');
        await failure(noKey.refresh(session), 'not-configured', STUB_SECRETS);
        for (const databaseUrl of [
            'http://example.test',
            'not an address',
            'https://user:pw@example.test',
            'https://example.test/?ns=x',
            'ftp://example.test',
        ]) {
            const unsafe = new FirebaseRestClient(
                { ...STUB_CONFIG, databaseUrl },
                { fetch: stub.fetch }
            );
            await failure(
                unsafe.read(session, ['users', session.uid]),
                'not-configured',
                STUB_SECRETS
            );
        }
        expect(stub.urls).toEqual([]);
    });

    it.each<[string, FirebaseErrorCode]>([
        ['EMAIL_EXISTS', 'email-exists'],
        ['EMAIL_NOT_FOUND', 'wrong-credentials'],
        ['INVALID_PASSWORD', 'wrong-credentials'],
        ['INVALID_LOGIN_CREDENTIALS', 'wrong-credentials'],
        ['INVALID_EMAIL', 'wrong-credentials'],
        [
            'WEAK_PASSWORD : Password should be at least 6 characters',
            'weak-password',
        ],
        [
            'PASSWORD_DOES_NOT_MEET_REQUIREMENTS : Missing password requirements: [Password must contain a numeric character]',
            'weak-password',
        ],
        [
            'TOO_MANY_ATTEMPTS_TRY_LATER : Access to this account has been temporarily disabled',
            'too-many-attempts',
        ],
        // « Mot de passe oublié ? »: too many e-mails asked for.
        ['RESET_PASSWORD_EXCEED_LIMIT', 'too-many-attempts'],
        ['API key not valid. Please pass a valid API key.', 'not-configured'],
        ['API_KEY_INVALID', 'not-configured'],
        ['PROJECT_NOT_FOUND', 'not-configured'],
        ['CONFIGURATION_NOT_FOUND', 'sign-in-disabled'],
        ['OPERATION_NOT_ALLOWED', 'sign-in-disabled'],
        ['ADMIN_ONLY_OPERATION', 'sign-in-disabled'],
        ['USER_DISABLED', 'denied'],
    ])('names the sign-in refusal « %s » %s', async (message, code) => {
        const stub = answering(400, { error: { code: 400, message } });
        const refused = new FirebaseRestClient(STUB_CONFIG, {
            fetch: stub.fetch,
        });
        const error = await failure(
            refused.signIn(EMAIL, PASSWORD),
            code,
            STUB_SECRETS
        );
        expect(error.status).toBe(400);
    });

    it.each<[number, string, FirebaseErrorCode]>([
        [400, 'TOKEN_EXPIRED', 'signed-out'],
        [400, 'INVALID_REFRESH_TOKEN', 'signed-out'],
        [400, 'USER_NOT_FOUND', 'signed-out'],
        [400, 'USER_DISABLED', 'signed-out'],
        [400, 'SOMETHING_NEW', 'signed-out'],
        [
            400,
            'API key not valid. Please pass a valid API key.',
            'not-configured',
        ],
        [400, 'TOO_MANY_ATTEMPTS_TRY_LATER', 'too-many-attempts'],
        [503, 'UNAVAILABLE', 'server'],
    ])(
        'names the renewal refusal %i « %s » %s',
        async (status, message, code) => {
            const stub = answering(status, {
                error: { code: status, message },
            });
            const refused = new FirebaseRestClient(STUB_CONFIG, {
                fetch: stub.fetch,
            });
            await failure(refused.refresh(stubSession()), code, STUB_SECRETS);
        }
    );

    it.each<[string, unknown]>([
        ['text that is not JSON', 'oops'],
        ['no token', { localId: 'u1', expiresIn: '3600' }],
        [
            'a lifetime that is not a number',
            { localId: 'u1', idToken: 'i', refreshToken: 'r', expiresIn: 'x' },
        ],
    ])(
        'refuses a sign-in answer with %s as bad-response',
        async (_what, body) => {
            const stub = answering(200, body);
            const odd = new FirebaseRestClient(STUB_CONFIG, {
                fetch: stub.fetch,
            });
            await failure(
                odd.signIn(EMAIL, PASSWORD),
                'bad-response',
                STUB_SECRETS
            );
        }
    );

    it('refuses a renewal that answers for another user as bad-response', async () => {
        const stub = answering(200, {
            id_token: 'i2',
            refresh_token: 'r2',
            expires_in: '3600',
            user_id: 'someone-else',
        });
        const odd = new FirebaseRestClient(STUB_CONFIG, { fetch: stub.fetch });
        await failure(odd.refresh(stubSession()), 'bad-response', STUB_SECRETS);
    });

    it('speaks the addresses and bodies of the REST docs', async () => {
        interface Seen {
            readonly url: string;
            readonly method: string;
            readonly body: string | null;
            readonly type: string | null;
        }
        const seen: Seen[] = [];
        const capture = async (
            input: unknown,
            init: RequestInit = {}
        ): Promise<Response> => {
            const url = String(input);
            const method = init.method ?? 'GET';
            seen.push({
                url,
                method,
                body: typeof init.body === 'string' ? init.body : null,
                type: new Headers(init.headers).get('content-type'),
            });
            if (url.includes('/accounts:'))
                return new Response(
                    JSON.stringify({
                        localId: 'u-1',
                        email: EMAIL,
                        idToken: 'id-1',
                        refreshToken: 'rt-1',
                        expiresIn: '3600',
                    }),
                    { status: 200 }
                );
            if (url.includes('/token?'))
                return new Response(
                    JSON.stringify({
                        id_token: 'id-2',
                        refresh_token: 'rt-2',
                        expires_in: '3600',
                        user_id: 'u-1',
                    }),
                    { status: 200 }
                );
            if (method === 'GET') return new Response('null', { status: 200 });
            return new Response(null, { status: 204 });
        };
        const db = STUB_CONFIG.databaseUrl;
        const spoken = new FirebaseRestClient(
            { ...STUB_CONFIG, databaseUrl: `${db}/` },
            { fetch: capture as unknown as typeof fetch }
        );
        const session = await spoken.signIn(EMAIL, PASSWORD);
        const renewed = await spoken.refresh(session);
        await spoken.read(renewed, ['users', 'u-1', 'a b']);
        await spoken.update(renewed, ['users', 'u-1'], { 'favorites/x': 1 });
        await spoken.remove(renewed, ['users', 'u-1', 'favorites']);
        expect(seen).toEqual([
            {
                url: 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=stub-api-key-0123',
                method: 'POST',
                body: JSON.stringify({
                    email: EMAIL,
                    password: PASSWORD,
                    returnSecureToken: true,
                }),
                type: 'application/json',
            },
            {
                url: 'https://securetoken.googleapis.com/v1/token?key=stub-api-key-0123',
                method: 'POST',
                body: 'grant_type=refresh_token&refresh_token=rt-1',
                type: 'application/x-www-form-urlencoded',
            },
            {
                url: `${db}/users/u-1/a%20b.json?auth=id-2`,
                method: 'GET',
                body: null,
                type: null,
            },
            {
                url: `${db}/users/u-1.json?auth=id-2&print=silent`,
                method: 'PATCH',
                body: '{"favorites/x":1}',
                type: 'application/json',
            },
            {
                url: `${db}/users/u-1/favorites.json?auth=id-2&print=silent`,
                method: 'DELETE',
                body: null,
                type: null,
            },
        ]);
        expect(renewed).toEqual({
            uid: 'u-1',
            email: EMAIL,
            idToken: 'id-2',
            refreshToken: 'rt-2',
            expiresAt: expect.any(Number),
        });
    });
});

describe('FirebaseRestClient — sessions', () => {
    it('fresh keeps a session that lives more than 60 s more', async () => {
        let clock = 1_000_000;
        const timed = new FirebaseRestClient(fake.config, { now: () => clock });
        const session = await timed.signUp(EMAIL, PASSWORD);
        expect(session.expiresAt).toBe(1_000_000 + HOUR);
        clock += HOUR - 61_000;
        await expect(timed.fresh(session)).resolves.toBe(session);
        expect(renewals()).toBe(0);
    });

    it('fresh renews a session that has less than 60 s left', async () => {
        let clock = 1_000_000;
        const timed = new FirebaseRestClient(fake.config, { now: () => clock });
        const session = await timed.signUp(EMAIL, PASSWORD);
        clock += HOUR - 59_000;
        const renewed = await timed.fresh(session);
        expect(renewed.idToken).not.toBe(session.idToken);
        expect(renewed.uid).toBe(session.uid);
        expect(renewed.email).toBe(session.email);
        expect(renewed.expiresAt).toBe(clock + HOUR);
        expect(renewals()).toBe(1);
        // The new token opens the database, without another renewal.
        await timed.update(renewed, mine(renewed), { a: 1 });
        expect(fake.snapshot()).toEqual({ users: { [session.uid]: { a: 1 } } });
        expect(renewals()).toBe(1);
    });

    it('refresh with a refused renewal token gives signed-out', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const revoked = { ...session, refreshToken: 'revoked-refresh-token' };
        await failure(client.refresh(revoked), 'signed-out', [
            session.idToken,
            'revoked-refresh-token',
        ]);
    });
});

describe('FirebaseRestClient — database', () => {
    it('reads null where nothing is written', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const result = await client.read(session, mine(session, 'favorites'));
        expect(result.value).toBeNull();
        expect(result.session).toBe(session);
    });

    it('writes several places in one request, and reads them back', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const after = await client.update(session, mine(session), {
            'favorites/alien': { title: 'Alien', at: 1700000000000 },
            'positions/ep-s1e2': { seconds: 1234.5, at: 1700000000001 },
            settings: { language: 'fr', subtitles: true },
        });
        expect(after).toBe(session);
        expect(calls('PATCH')).toBe(1);
        expect((await client.read(session, mine(session))).value).toEqual({
            favorites: { alien: { title: 'Alien', at: 1700000000000 } },
            positions: { 'ep-s1e2': { seconds: 1234.5, at: 1700000000001 } },
            settings: { language: 'fr', subtitles: true },
        });
        const one = await client.read<{ seconds: number }>(
            session,
            mine(session, 'positions', 'ep-s1e2')
        );
        expect(one.value?.seconds).toBe(1234.5);
    });

    it('erases a place given null, and an emptied branch disappears', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        await client.update(session, mine(session), {
            'favorites/a': 1,
            'favorites/b': 2,
            'positions/c': 3,
        });
        await client.update(session, mine(session), {
            'favorites/a': null,
            'positions/c': null,
        });
        expect(fake.snapshot()).toEqual({
            users: { [session.uid]: { favorites: { b: 2 } } },
        });
        const positions = await client.read(
            session,
            mine(session, 'positions')
        );
        expect(positions.value).toBeNull();
    });

    it('remove erases a place, then the whole branch', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        await client.update(session, mine(session), {
            'favorites/a': 1,
            'favorites/b': 2,
        });
        await client.remove(session, mine(session, 'favorites', 'a'));
        expect(fake.snapshot()).toEqual({
            users: { [session.uid]: { favorites: { b: 2 } } },
        });
        await client.remove(session, mine(session));
        expect(fake.snapshot()).toBeNull();
        expect(calls('DELETE')).toBe(2);
    });

    it('sends nothing for an update without changes', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const before = fake.requests.length;
        await expect(client.update(session, mine(session), {})).resolves.toBe(
            session
        );
        expect(fake.requests.length).toBe(before);
    });

    it.each(['', 'a//b', '/a', 'a/', 'a.b', 'a/$x', 'x#', '[0]'])(
        'refuses the change path « %s » before any request',
        async (path) => {
            const session = await client.signUp(EMAIL, PASSWORD);
            const before = fake.requests.length;
            const attempt = client.update(session, mine(session), {
                [path]: 1,
            });
            await expect(attempt).rejects.toThrow('invalid path');
            await expect(attempt).rejects.not.toBeInstanceOf(
                FirebaseBackupError
            );
            expect(fake.requests.length).toBe(before);
        }
    );

    it('refuses change paths inside one another, and an undefined value', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const before = fake.requests.length;
        const base = mine(session);
        await expect(
            client.update(session, base, { a: 1, 'a/b': 2 })
        ).rejects.toThrow('invalid path');
        await expect(
            client.update(session, base, { 'x/y/z': 1, 'x/y': 2 })
        ).rejects.toThrow('invalid path');
        await expect(
            client.update(session, base, { a: undefined })
        ).rejects.toThrow('invalid value');
        expect(fake.requests.length).toBe(before);
    });

    it('passes every path segment through firebaseKey', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const nasty = ['a.b/c', '$#[]', '%2E', '42', ''];
        const path = mine(session, ...nasty);
        await client.update(session, path, { x: 1 });
        expect((await client.read(session, path)).value).toEqual({ x: 1 });
        let expected: unknown = { x: 1 };
        for (const segment of [...nasty].reverse())
            expected = { [firebaseKey(segment)]: expected };
        expect(fake.snapshot()).toEqual({
            users: { [session.uid]: expected },
        });
        await client.remove(session, path);
        expect(fake.snapshot()).toBeNull();
    });

    it('denies the branch of another uid, and writes nothing there', async () => {
        const other = await new FirebaseRestClient(fake.config).signUp(
            'other@example.test',
            'Other-Secret-9'
        );
        const session = await client.signUp(EMAIL, PASSWORD);
        fake.seed(['users', other.uid, 'favorites', 'x'], 1);
        const before = fake.snapshot();
        const secrets = [session.idToken, session.refreshToken];
        const theirs = ['users', other.uid];
        await failure(client.read(session, theirs), 'denied', secrets);
        await failure(
            client.update(session, theirs, { 'favorites/y': 2 }),
            'denied',
            secrets
        );
        await failure(
            client.remove(session, [...theirs, 'favorites', 'x']),
            'denied',
            secrets
        );
        await failure(client.read(session, ['users']), 'denied', secrets);
        // Half allowed, half refused: nothing at all is written.
        await failure(
            client.update(session, ['users'], {
                [`${session.uid}/favorites/mine`]: 1,
                [`${other.uid}/favorites/theirs`]: 2,
            }),
            'denied',
            secrets
        );
        expect(fake.snapshot()).toEqual(before);
        expect(renewals()).toBe(0);
    });

    it('renews an expired token once, tries once more, and hands back the new session', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        await client.update(session, mine(session), { 'favorites/a': 1 });
        fake.expireTokens();
        const result = await client.read(session, mine(session, 'favorites'));
        expect(result.value).toEqual({ a: 1 });
        expect(result.session.idToken).not.toBe(session.idToken);
        expect(result.session.uid).toBe(session.uid);
        expect(result.session.expiresAt).toBeGreaterThan(
            Date.now() + HOUR - 60_000
        );
        expect(renewals()).toBe(1);
        // The refused read, then the one that worked.
        expect(calls('GET')).toBe(2);
        // The new session goes on without renewing again.
        await client.update(result.session, mine(session), {
            'favorites/b': 2,
        });
        expect(renewals()).toBe(1);
    });

    // 5-RELECTURE-TITRES-ECOUTES-F3: a big branch is decoded elsewhere.
    it('readBytes gives a branch as its bytes, an expired token renewed once too', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const heard = { a: { n: 'Été à Nîmes', t: 1 } };
        await client.update(session, mine(session), { heard });
        fake.expireTokens();
        const result = await client.readBytes(session, mine(session, 'heard'));
        expect(result.bytes).toBeInstanceOf(Uint8Array);
        expect(JSON.parse(Buffer.from(result.bytes).toString('utf8'))).toEqual(
            heard
        );
        expect(result.session.idToken).not.toBe(session.idToken);
        expect(renewals()).toBe(1);
        const none = await client.readBytes(
            result.session,
            mine(session, 'nothing')
        );
        expect(Buffer.from(none.bytes).toString('utf8')).toBe('null');
    });

    it.each(['update', 'remove'] as const)(
        '%s renews an expired token once too, and hands back the new session',
        async (what) => {
            const session = await client.signUp(EMAIL, PASSWORD);
            await client.update(session, mine(session), { 'favorites/a': 1 });
            fake.expireTokens();
            const renewed =
                what === 'update'
                    ? await client.update(session, mine(session), {
                          'favorites/b': 2,
                      })
                    : await client.remove(session, mine(session, 'favorites'));
            expect(renewed.idToken).not.toBe(session.idToken);
            expect(renewed.uid).toBe(session.uid);
            expect(renewals()).toBe(1);
            expect(fake.snapshot()).toEqual(
                what === 'update'
                    ? {
                          users: {
                              [session.uid]: { favorites: { a: 1, b: 2 } },
                          },
                      }
                    : null
            );
        }
    );

    it('gives signed-out when the renewal of an expired token is refused, after one try', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        fake.expireTokens();
        const revoked = { ...session, refreshToken: 'revoked-refresh-token' };
        await failure(client.read(revoked, mine(session)), 'signed-out', [
            session.idToken,
            session.refreshToken,
            'revoked-refresh-token',
        ]);
        expect(renewals()).toBe(1);
        expect(calls('GET')).toBe(1);
    });

    it('renews a session the clock says is over before asking the database', async () => {
        let clock = Date.now();
        const timed = new FirebaseRestClient(fake.config, { now: () => clock });
        const session = await timed.signUp(EMAIL, PASSWORD);
        clock += HOUR;
        const result = await timed.read(session, mine(session));
        expect(result.session.idToken).not.toBe(session.idToken);
        expect(renewals()).toBe(1);
        // No refused call first: the dead token never left.
        expect(calls('GET')).toBe(1);
    });

    it('never renews twice in one call, even when the new token is refused as expired too', async () => {
        const stale = await startFakeFirebase({ tokenLifetimeSeconds: 0 });
        try {
            const staleClient = new FirebaseRestClient(stale.config);
            const session = await staleClient.signUp(EMAIL, PASSWORD);
            await failure(staleClient.read(session, mine(session)), 'denied', [
                session.idToken,
                session.refreshToken,
            ]);
            expect(renewals(stale)).toBe(1);
            expect(calls('GET', stale)).toBe(1);
        } finally {
            await stale.close();
        }
    });

    it('gives offline when the network is cut, writes nothing, and works again after', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const secrets = [session.idToken, session.refreshToken];
        fake.setOffline(true);
        await failure(
            client.update(session, mine(session), { 'favorites/a': 1 }),
            'offline',
            secrets
        );
        await failure(client.read(session, mine(session)), 'offline', secrets);
        await failure(client.signIn(EMAIL, PASSWORD), 'offline', secrets);
        await failure(client.refresh(session), 'offline', secrets);
        expect(fake.snapshot()).toBeNull();
        fake.setOffline(false);
        await client.update(session, mine(session), { 'favorites/a': 1 });
        expect(fake.snapshot()).toEqual({
            users: { [session.uid]: { favorites: { a: 1 } } },
        });
    });

    it('gives timeout when the answer comes later than timeoutMs', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const hasty = new FirebaseRestClient(fake.config, { timeoutMs: 200 });
        fake.delayNext(5_000);
        await failure(hasty.read(session, mine(session)), 'timeout', [
            session.idToken,
        ]);
        fake.delayNext(5_000);
        await failure(hasty.signIn(EMAIL, PASSWORD), 'timeout');
    });

    // 3R-FIREBASE-ENVOI-BLOQUE (Hugo, 3 Dec 2026 at 15:08: « quand je vais
    // dans l'app et je fais envoyer mtn il me dit un truc »): his engine sent
    // nothing for an hour, without a single connection. The bound must hold
    // even for a request that never honours its signal.
    it.each([
        ['a request that never answers', 'request'],
        ['an answer whose body never ends', 'body'],
    ])(
        'gives timeout for %s, even when it ignores its signal',
        async (_label, stuck) => {
            const never = new Promise<never>(() => undefined);
            const deaf = (async () =>
                stuck === 'request'
                    ? never
                    : ({
                          status: 200,
                          text: () => never,
                      } as unknown as Response)) as unknown as typeof fetch;
            const hasty = new FirebaseRestClient(fake.config, {
                fetch: deaf,
                timeoutMs: 200,
            });
            const session = await client.signUp(EMAIL, PASSWORD);
            const started = Date.now();
            await failure(hasty.read(session, mine(session)), 'timeout', [
                session.idToken,
            ]);
            await failure(
                hasty.update(session, mine(session), { 'favorites/a': 1 }),
                'timeout'
            );
            expect(Date.now() - started).toBeLessThan(2_000);
        }
    );

    it.each<[number, FirebaseErrorCode]>([
        [503, 'server'],
        [500, 'server'],
        [429, 'quota'],
        [402, 'quota'],
        [404, 'not-configured'],
        [423, 'not-configured'],
        [403, 'denied'],
        [401, 'denied'],
        [400, 'bad-response'],
    ])(
        'names a database answer %i %s, and the next call works',
        async (status, code) => {
            const session = await client.signUp(EMAIL, PASSWORD);
            fake.failNext(status);
            const error = await failure(
                client.read(session, mine(session)),
                code,
                [session.idToken, session.refreshToken]
            );
            expect(error.status).toBe(status);
            expect(renewals()).toBe(0);
            await expect(client.read(session, mine(session))).resolves.toEqual({
                value: null,
                session,
            });
        }
    );

    it('fails as many times as asked, then answers', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        fake.failNext(503, 2);
        await failure(client.read(session, mine(session)), 'server');
        await failure(client.read(session, mine(session)), 'server');
        await expect(client.read(session, mine(session))).resolves.toEqual({
            value: null,
            session,
        });
    });

    it('gives bad-response when the database answers something that is not JSON', async () => {
        const stub = answering(200, '<html>');
        const odd = new FirebaseRestClient(STUB_CONFIG, { fetch: stub.fetch });
        await failure(
            odd.read(stubSession(), ['users', 'u-stub']),
            'bad-response',
            STUB_SECRETS
        );
        await failure(
            odd.readBytes(stubSession(), ['users', 'u-stub']),
            'bad-response',
            STUB_SECRETS
        );
        expect(stub.urls).toHaveLength(2);
    });

    it('keeps the address out of the error even when the network error quotes it', async () => {
        const urls: string[] = [];
        const leaky = async (input: unknown): Promise<Response> => {
            urls.push(String(input));
            throw new TypeError(`fetch failed: ${String(input)}`);
        };
        const cut = new FirebaseRestClient(STUB_CONFIG, {
            fetch: leaky as unknown as typeof fetch,
        });
        await failure(
            cut.read(stubSession(), ['users', 'u-stub']),
            'offline',
            STUB_SECRETS
        );
        await failure(cut.signIn(EMAIL, PASSWORD), 'offline', STUB_SECRETS);
        // The secrets were there to leak.
        expect(urls[0]).toContain('auth=stub-id-token-0123');
        expect(urls[1]).toContain('key=stub-api-key-0123');
    });
});

describe('the fake Firebase', () => {
    it('answers array-like keys as an array, as the real database does', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        fake.seed(mine(session, 'list'), { 0: 'a', 1: 'b', 3: 'd' });
        const list = await client.read(session, mine(session, 'list'));
        expect(list.value).toEqual(['a', 'b', null, 'd']);
        // The same ids through firebaseKey stay an object.
        await client.update(session, mine(session, 'safe'), {
            [firebaseKey('0')]: 'a',
            [firebaseKey('1')]: 'b',
        });
        const safe = await client.read<Record<string, string>>(
            session,
            mine(session, 'safe')
        );
        expect(Array.isArray(safe.value)).toBe(false);
        expect(
            Object.keys(safe.value ?? {})
                .map(fromFirebaseKey)
                .sort()
        ).toEqual(['0', '1']);
    });

    it('refuses a value holding a forbidden key, and writes nothing', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        await failure(
            client.update(session, mine(session), {
                ok: 1,
                bad: { 'a.b': 1 },
            }),
            'bad-response',
            [session.idToken]
        );
        expect(fake.snapshot()).toBeNull();
    });

    // 3R-FIREBASE-CLE-768-F4: Google's emulator refuses a key of 766 bytes
    // under `users/<uid>` — its 768 bytes are the whole path's, never a key's
    // alone. 3R-FIREBASE-FAUX-UN-OCTET-F2: counted twice, each bound below
    // probed at the byte on the emulator (14 and 15 Dec. 2026) — a PATCH's
    // whole path without any « / », and its address then the path inside the
    // value with a « / » between keys, the PATCH's own keys left out.
    it('refuses a path past 768 bytes, users/<uid> included, and writes nothing', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        // Firebase Auth's uid: 28 characters, which every bound counts.
        expect(session.uid).toHaveLength(28);
        // « users<uid> » without « / », « users/<uid> » with.
        const bare = 'users'.length + session.uid.length;
        const slashed = 'users/'.length + session.uid.length;
        const key = (bytes: number): string => 'k'.repeat(bytes);
        type Shape = (bytes: number) => [string[], Record<string, unknown>];
        // Each shape at its last byte written, then one byte past.
        const shapes: [Shape, number][] = [
            // The key a PATCH names: the whole path, no « / ».
            [(b) => [mine(session), { [key(b)]: 1 }], 768 - bare],
            // A multi-path key: the same count, its « / » left out.
            [(b) => [mine(session), { [`a/${key(b)}`]: 1 }], 768 - bare - 1],
            // A key inside the value: the address and the value's path.
            [(b) => [mine(session), { e: { [key(b)]: 1 } }], 768 - slashed - 1],
            // A key in the address: the address alone.
            [(b) => [mine(session, key(b)), { x: 1 }], 768 - slashed - 1],
        ];
        for (const [shape, last] of shapes) {
            const [base, changes] = shape(last);
            await client.update(session, base, changes);
            const [longBase, longChanges] = shape(last + 1);
            await failure(
                client.update(session, longBase, longChanges),
                'bad-response',
                [session.idToken]
            );
        }
        const written = {
            [key(768 - bare)]: 1,
            a: { [key(768 - bare - 1)]: 1 },
            e: { [key(768 - slashed - 1)]: 1 },
            [key(768 - slashed - 1)]: { x: 1 },
        };
        const kept = await client.read(session, mine(session));
        expect(kept.value).toEqual(written);

        // A key the database takes alone (766 ≤ 768), not here.
        await failure(
            client.update(session, mine(session), { [key(766)]: 2 }),
            'bad-response',
            [session.idToken]
        );
        // All or nothing: a fitting place beside a long one is not written.
        await failure(
            client.update(session, mine(session), {
                ok: 3,
                [key(768 - bare + 1)]: 3,
            }),
            'bad-response',
            [session.idToken]
        );
        const after = await client.read(session, mine(session));
        expect(after.value).toEqual(written);
        // seed() counts as a PUT would: the address and the value's path.
        const seeded = 's'.repeat(768 - slashed - 1);
        expect(() => fake.seed(mine(session, `${seeded}s`), 1)).toThrow(
            'invalid path'
        );
        expect(() =>
            fake.seed(mine(session, 'v'), { [`${seeded.slice(2)}s`]: 1 })
        ).toThrow('invalid path');
        fake.seed(mine(session, seeded), 1);
        const seededBack = await client.read(session, mine(session, seeded));
        expect(seededBack.value).toBe(1);
    });

    // 3R-FIREBASE-FAUX-UN-OCTET-F2: the emulator's answers, probed at the
    // byte — a PATCH gets « valid key names? », a PUT « array, or value. »,
    // and an address of 771 bytes or more « Invalid path ».
    it("answers a write past 768 bytes as Google's emulator does, word for word", async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const bare = 'users'.length + session.uid.length;
        const slashed = 'users/'.length + session.uid.length;
        const key = (bytes: number): string => 'k'.repeat(bytes);
        const raw = async (
            method: 'PUT' | 'PATCH' | 'DELETE',
            path: readonly string[],
            body?: unknown
        ): Promise<[number, string | null]> => {
            const address = path.map(encodeURIComponent).join('/');
            const token = encodeURIComponent(session.idToken);
            const response = await fetch(
                `${fake.config.databaseUrl}/${address}.json?auth=${token}`,
                {
                    method,
                    body: body === undefined ? undefined : JSON.stringify(body),
                }
            );
            const answer = (await response.json()) as { error?: unknown };
            const error =
                typeof answer === 'object' && answer !== null
                    ? answer.error
                    : undefined;
            return [response.status, typeof error === 'string' ? error : null];
        };
        const VALUE =
            "Invalid data; couldn't parse JSON object, array, or value.";
        const KEYS =
            "Invalid data; couldn't parse JSON object. Are you sending a JSON object with valid key names?";
        const PATH =
            'Invalid path: Path specified exceeds the maximum length that can be written (768 bytes).';
        const ok: [number, string | null] = [200, null];
        // A PUT: its address, then the path inside its value.
        const fits = 768 - slashed - 1;
        expect(await raw('PUT', mine(session, key(fits)), 1)).toEqual(ok);
        expect(await raw('PUT', mine(session, key(fits + 1)), 1)).toEqual([
            400,
            VALUE,
        ]);
        expect(await raw('PUT', mine(session, key(fits + 2)), 1)).toEqual([
            400,
            VALUE,
        ]);
        expect(await raw('PUT', mine(session, key(fits + 3)), 1)).toEqual([
            400,
            PATH,
        ]);
        expect(
            await raw('PUT', mine(session, 'p'), { [key(fits - 2)]: 1 })
        ).toEqual(ok);
        expect(
            await raw('PUT', mine(session, 'p'), { [key(fits - 1)]: 1 })
        ).toEqual([400, VALUE]);
        // A PATCH: either count past, the same answer.
        expect(
            await raw('PATCH', mine(session), { [key(768 - bare + 1)]: 1 })
        ).toEqual([400, KEYS]);
        expect(
            await raw('PATCH', mine(session), { e: { [key(fits + 1)]: 1 } })
        ).toEqual([400, KEYS]);
        expect(
            await raw('PATCH', mine(session, key(fits + 1)), { x: 1 })
        ).toEqual([400, KEYS]);
        expect(
            await raw('PATCH', mine(session, key(fits + 3)), { x: 1 })
        ).toEqual([400, PATH]);
        // A DELETE: refused by its address alone, at 771 bytes.
        expect(await raw('DELETE', mine(session, key(fits + 2)))).toEqual(ok);
        expect(await raw('DELETE', mine(session, key(fits + 3)))).toEqual([
            400,
            PATH,
        ]);
        // Nothing refused was written.
        const kept = await client.read(session, mine(session));
        expect(kept.value).toEqual({
            [key(fits)]: 1,
            p: { [key(fits - 2)]: 1 },
        });
    });

    it('turns {".sv":"timestamp"} into the server time', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        const before = Date.now();
        await client.update(session, mine(session), {
            at: { '.sv': 'timestamp' },
        });
        const at = await client.read<number>(session, mine(session, 'at'));
        expect(at.value).toBeGreaterThanOrEqual(before);
        expect(at.value).toBeLessThanOrEqual(Date.now());
    });

    it('never logs a token or the key, and logs the uid of the token', async () => {
        const session = await client.signUp(EMAIL, PASSWORD);
        await client.read(session, mine(session));
        const renewed = await client.refresh(session);
        const logged = JSON.stringify(fake.requests);
        for (const secret of [
            session.idToken,
            session.refreshToken,
            renewed.idToken,
            fake.config.apiKey,
        ])
            expect(logged).not.toContain(secret);
        const read = fake.requests.find((request) => request.method === 'GET');
        expect(read?.uid).toBe(session.uid);
    });
});
