/**
 * A fake Firebase for the backup's essays (3R-FIREBASE): accounts, tokens,
 * the Realtime Database and its rules, as a real HTTP server on 127.0.0.1.
 * The client talks to it exactly as to Google — same routes, bodies, errors
 * and statuses, after the REST docs
 * (https://firebase.google.com/docs/reference/rest/auth,
 * https://firebase.google.com/docs/database/rest/start, …/save-data,
 * …/retrieve-data). Hugo's real project is never touched by an essay.
 *
 * The rules it applies are the ones to paste in the Firebase console
 * (Realtime Database → Rules): each user reads and writes his branch only.
 *
 *     {
 *         "rules": {
 *             "users": {
 *                 "$uid": {
 *                     ".read": "auth != null && auth.uid === $uid",
 *                     ".write": "auth != null && auth.uid === $uid"
 *                 }
 *             }
 *         }
 *     }
 *
 * Like the real database: an object without children does not exist (an
 * emptied branch disappears), `null` erases, a multi-path PATCH is written
 * whole or not at all, a path is at most 768 bytes counted as Google's
 * emulator counts it — `users/<uid>` and every key below included, never a
 * key alone (`fake-firebase-limits.ts`) —, a string is at most 10 MiB (the
 * same file), `{".sv":"timestamp"}` becomes
 * the server's time, and an object whose keys all look like array indexes
 * comes back as a JSON array with `null` holes.
 */
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
    createServer,
    STATUS_CODES,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { FirebaseProjectConfig } from '../firebase-rest-client';
import { fakePasswordReset, type FakeResetEmail } from './fake-firebase-reset';
import { fakeUpdateRoute, WEAK_PASSWORD_REPLY } from './fake-firebase-update';
import type {
    FakeAccount as Account,
    FakeReply as Reply,
} from './fake-firebase-update';
import {
    INVALID_DATA,
    lengthRefusal,
    sizeRefusal,
    type Stored,
    type Write,
} from './fake-firebase-limits';
import {
    getAt,
    isKey,
    normalize,
    parsePath,
    patchWrites,
    put,
    render,
} from './fake-firebase-tree';

export interface FakeFirebaseRequest {
    readonly method: string;
    /** The path only: never the query, where the tokens and key travel. */
    readonly path: string;
    /** The owner of the `auth` token of a database request. */
    readonly uid: string | null;
}

export interface FakeFirebase {
    /** apiKey 'fake-api-key'; every address is http://127.0.0.1:<port>/… */
    readonly config: FirebaseProjectConfig;
    readonly port: number;
    /** A deep copy of the whole tree (`null` when empty). */
    snapshot(): unknown;
    /** Writes as an admin, without rules. */
    seed(path: readonly string[], value: unknown): void;
    /** While on, every connection is destroyed at once (fetch rejects). */
    setOffline(offline: boolean): void;
    /** Every id token handed out so far now gets 401 « expired ». */
    expireTokens(): void;
    failNext(status: number, times?: number): void;
    delayNext(ms: number): void;
    readonly requests: readonly FakeFirebaseRequest[];
    /** The « Mot de passe oublié ? » e-mails asked for, oldest first. */
    readonly resetEmails: readonly FakeResetEmail[];
    /** The link of such an e-mail opened, and a new password chosen there. */
    choosePassword(email: string, password: string): void;
    close(): Promise<void>;
}

export interface FakeFirebaseOptions {
    readonly port?: number;
    readonly tokenLifetimeSeconds?: number;
}

const API_KEY = 'fake-api-key';
const IDENTITY_PATH = '/identitytoolkit/v1';
const TOKEN_PATH = '/securetoken/v1';
const JSON_SUFFIX = '.json';
const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DENIED: Reply = [401, { error: 'Permission denied' }];
const ROUTES =
    'token accounts:signUp accounts:signInWithPassword accounts:update accounts:sendOobCode'.split(
        ' '
    );

export async function startFakeFirebase(
    options: FakeFirebaseOptions = {}
): Promise<FakeFirebase> {
    const lifetime = options.tokenLifetimeSeconds ?? 3600;
    const accounts = new Map<string, Account>();
    const refreshTokens = new Map<string, string>();
    const idTokens = new Map<string, { uid: string; expiresAt: number }>();
    const expired = new Set<string>();
    const sockets = new Set<Socket>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const log: FakeFirebaseRequest[] = [];
    let root: Stored | null = null;
    let offline = false;
    let closed = false;
    let failure: { status: number; times: number } | null = null;
    let delayMs = 0;

    const issueIdToken = (uid: string): string => {
        const token = `fake-id-${randomBytes(18).toString('hex')}`;
        idTokens.set(token, { uid, expiresAt: Date.now() + lifetime * 1000 });
        return token;
    };

    const newSession = (account: Account) => {
        const refreshToken = `fake-refresh-${randomBytes(18).toString('hex')}`;
        refreshTokens.set(refreshToken, account.uid);
        return {
            localId: account.uid,
            email: account.email,
            idToken: issueIdToken(account.uid),
            refreshToken,
            expiresIn: String(lifetime),
        };
    };

    const accountRoute = (
        endpoint: string,
        fields: Record<string, unknown>
    ): Reply => {
        const email =
            typeof fields.email === 'string' ? fields.email.toLowerCase() : '';
        const password =
            typeof fields.password === 'string' ? fields.password : '';
        if (!email) return authFailure('MISSING_EMAIL');
        if (!EMAIL_SHAPE.test(email)) return authFailure('INVALID_EMAIL');
        if (!password) return authFailure('MISSING_PASSWORD');
        const known = accounts.get(email);
        if (endpoint === 'accounts:signUp') {
            if (known) return authFailure('EMAIL_EXISTS');
            if (password.length < 6) return authFailure(WEAK_PASSWORD_REPLY);
            // 28 characters, as Firebase Auth gives: a path's 768 bytes
            // count them (3R-FIREBASE-FAUX-UN-OCTET-F2).
            const uid = `u${randomBytes(14).toString('hex').slice(1)}`;
            const account: Account = { uid, email, password };
            accounts.set(email, account);
            return [200, newSession(account)];
        }
        if (!known || known.password !== password)
            return authFailure('INVALID_LOGIN_CREDENTIALS');
        return [200, newSession(known)];
    };

    // 3R-FIREBASE-CHANGER-MDP: `accounts:update` (`fake-firebase-update.ts`).
    const updateRoute = fakeUpdateRoute({
        accounts,
        refreshTokens,
        idTokens,
        expired,
        newSession,
        authFailure,
    });
    const reset = fakePasswordReset({ accounts, refreshTokens, authFailure });

    const tokenRoute = (fields: Record<string, unknown>): Reply => {
        if (fields.grant_type !== 'refresh_token')
            return authFailure('INVALID_GRANT_TYPE');
        const refreshToken = String(fields.refresh_token ?? '');
        if (!refreshToken) return authFailure('MISSING_REFRESH_TOKEN');
        const uid = refreshTokens.get(refreshToken);
        if (uid === undefined) return authFailure('INVALID_REFRESH_TOKEN');
        const idToken = issueIdToken(uid);
        const seconds = String(lifetime);
        const body = { id_token: idToken, expires_in: seconds, user_id: uid };
        return [200, { ...body, refresh_token: refreshToken }];
    };

    const serviceRoute = (
        method: string,
        url: URL,
        text: string,
        locale: string | undefined
    ): Reply => {
        const endpoint =
            url.pathname === `${TOKEN_PATH}/token`
                ? 'token'
                : url.pathname.startsWith(`${IDENTITY_PATH}/`)
                  ? url.pathname.slice(IDENTITY_PATH.length + 1)
                  : '';
        if (method !== 'POST' || !ROUTES.includes(endpoint))
            return [404, { error: { code: 404, message: 'Not Found' } }];
        if (url.searchParams.get('key') !== API_KEY)
            return authFailure(
                'API key not valid. Please pass a valid API key.'
            );
        const fields = formFields(text);
        if (endpoint === 'accounts:update') return updateRoute(fields);
        if (endpoint === 'accounts:sendOobCode')
            return reset.route(fields, locale);
        return endpoint === 'token'
            ? tokenRoute(fields)
            : accountRoute(endpoint, fields);
    };

    const databaseRoute = (method: string, url: URL, text: string): Reply => {
        const path = parsePath(url.pathname.slice(0, -JSON_SUFFIX.length));
        if (path === null)
            return [400, { error: 'Invalid path: Invalid token in path' }];
        const token = url.searchParams.get('auth') ?? '';
        const owner = idTokens.get(token);
        if (owner && (expired.has(token) || Date.now() >= owner.expiresAt))
            return [401, { error: 'Auth token is expired' }];
        // The rules: `users/<uid>` and below, for that uid only.
        const may = (t: readonly string[]): boolean =>
            t.length >= 2 && t[0] === 'users' && t[1] === owner?.uid;
        const silent = url.searchParams.get('print') === 'silent';
        if (method === 'GET') {
            if (!may(path)) return DENIED;
            if (silent) return [204, undefined];
            return [200, render(getAt(root, path))];
        }
        if (!['PUT', 'PATCH', 'DELETE'].includes(method))
            return [405, { error: 'Method not allowed' }];
        let writes: Write[];
        let body: unknown = null;
        try {
            if (method !== 'DELETE') body = JSON.parse(text) as unknown;
            if (method === 'PATCH') writes = patchWrites(path, body);
            else writes = [[path, normalize(body)]];
        } catch {
            return INVALID_DATA;
        }
        const tooLong =
            lengthRefusal(method, path, writes) ?? sizeRefusal(method, writes);
        if (tooLong !== null) return tooLong;
        // All or nothing: one refused place and nothing is written.
        if (!writes.every(([target]) => may(target))) return DENIED;
        for (const [target, value] of writes) root = put(root, target, value);
        return silent ? [204, undefined] : [200, body];
    };

    const answer = (
        request: IncomingMessage,
        response: ServerResponse,
        text: string
    ): void => {
        if (offline || closed) {
            request.socket.destroy();
            return;
        }
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        const method = request.method ?? 'GET';
        const database = url.pathname.endsWith(JSON_SUFFIX);
        const token = database ? (url.searchParams.get('auth') ?? '') : '';
        const uid = idTokens.get(token)?.uid ?? null;
        log.push({ method, path: url.pathname, uid });
        if (failure !== null) {
            const { status, times } = failure;
            failure = times > 1 ? { status, times: times - 1 } : null;
            return send(response, [status, { error: STATUS_CODES[status] }]);
        }
        const locale = request.headers['x-firebase-locale']?.toString();
        send(
            response,
            database
                ? databaseRoute(method, url, text)
                : serviceRoute(method, url, text, locale)
        );
    };

    const server = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('error', () => undefined);
        request.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const wait = delayMs;
            delayMs = 0;
            if (wait <= 0) return answer(request, response, text);
            // Handled late even if the client gave up meanwhile: a write
            // that timed out may still land, as on the real database.
            const timer = setTimeout(() => {
                timers.delete(timer);
                answer(request, response, text);
            }, wait);
            timers.add(timer);
        });
    });
    server.on('connection', (socket: Socket) => {
        if (offline || closed) return socket.destroy();
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
    });

    server.listen(options.port ?? 0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;

    return {
        config: {
            apiKey: API_KEY,
            databaseUrl: origin,
            identityUrl: `${origin}${IDENTITY_PATH}`,
            tokenUrl: `${origin}${TOKEN_PATH}`,
        },
        port,
        requests: log,
        resetEmails: reset.emails,
        choosePassword: reset.choose,
        snapshot: () => JSON.parse(JSON.stringify(root)) as unknown,
        seed: (path, value) => {
            const stored = normalize(value);
            // Counted as a PUT there would be.
            if (
                !path.every(isKey) ||
                lengthRefusal('PUT', path, [[path, stored]]) !== null
            )
                throw new Error('invalid path');
            root = put(root, path, stored);
        },
        setOffline: (on) => {
            offline = on;
            if (on) for (const socket of sockets) socket.destroy();
        },
        expireTokens: () => {
            for (const token of idTokens.keys()) expired.add(token);
        },
        failNext: (status, times = 1) => {
            failure = { status, times };
        },
        delayNext: (ms) => {
            delayMs = ms;
        },
        close: () =>
            new Promise<void>((resolve) => {
                closed = true;
                for (const timer of timers) clearTimeout(timer);
                timers.clear();
                for (const socket of sockets) socket.destroy();
                server.close(() => resolve());
            }),
    };
}

function authFailure(message: string): Reply {
    const errors = [{ message, domain: 'global', reason: 'invalid' }];
    return [400, { error: { code: 400, message, errors } }];
}

/** A JSON body, or a form (the token endpoint takes both). */
function formFields(text: string): Record<string, unknown> {
    try {
        const value = JSON.parse(text) as unknown;
        if (typeof value === 'object' && value !== null)
            return value as Record<string, unknown>;
    } catch {
        // Not JSON: a form.
    }
    return Object.fromEntries(new URLSearchParams(text));
}

function send(response: ServerResponse, [status, body]: Reply): void {
    if (response.writableEnded || response.destroyed) return;
    const json = body === undefined ? undefined : JSON.stringify(body);
    const type = { 'content-type': 'application/json; charset=utf-8' };
    response.writeHead(status, json === undefined ? {} : type).end(json);
}
