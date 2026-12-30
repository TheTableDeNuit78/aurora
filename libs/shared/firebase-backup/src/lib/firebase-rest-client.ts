/**
 * Hugo's Firebase backup (3R-FIREBASE), spoken to without Google's library:
 * `fetch` only, from the PC's main process and from the app of the phone.
 * - Accounts by e-mail + password through the Identity Toolkit REST API
 *   (https://firebase.google.com/docs/reference/rest/auth).
 * - The one-hour id token renewed through the Secure Token API (same page).
 * - The Realtime Database over REST with `?auth=<id token>`
 *   (https://firebase.google.com/docs/database/rest/start, …/save-data,
 *   …/retrieve-data, …/auth). Its rules keep each user to `users/<uid>`;
 *   they are written at the top of `fake-firebase.ts` (electron-backend).
 *
 * Better than the old Aurora's sync (one public tree guarded by a secret
 * code, the whole bundle PUT at once, errors as free text): one account per
 * person, element-by-element multi-path PATCHes that land whole or not at
 * all, a bounded wait, and named errors. Every failure is a
 * `FirebaseBackupError`; its message is made of its code and HTTP status
 * only — never the password, a token, the API key or an address.
 */
import { boundedExchange } from './bounded-exchange';
import { BACKUP_HASH_PREFIX } from './backup-tree';
import { checkChangePaths, firebaseKey } from './firebase-key';

export interface FirebaseProjectConfig {
    /** The project's web API key. */
    readonly apiKey: string;
    /** e.g. https://<name>-default-rtdb.europe-west1.firebasedatabase.app */
    readonly databaseUrl: string;
    /** Default 'https://identitytoolkit.googleapis.com/v1'. */
    readonly identityUrl?: string;
    /** Default 'https://securetoken.googleapis.com/v1'. */
    readonly tokenUrl?: string;
}

export interface FirebaseSession {
    readonly uid: string;
    readonly email: string;
    readonly idToken: string;
    readonly refreshToken: string;
    /** Epoch ms. */
    readonly expiresAt: number;
}

export type FirebaseErrorCode =
    | 'offline'
    | 'timeout'
    | 'not-configured'
    | 'sign-in-disabled'
    | 'email-exists'
    | 'wrong-credentials'
    | 'weak-password'
    | 'too-many-attempts'
    | 'signed-out'
    | 'denied'
    | 'quota'
    | 'server'
    | 'bad-response';

/** Its message never holds an address, a token, a key or a password. */
export class FirebaseBackupError extends Error {
    constructor(
        readonly code: FirebaseErrorCode,
        readonly status?: number
    ) {
        super(
            status === undefined
                ? `Firebase backup: ${code}`
                : `Firebase backup: ${code} (HTTP ${status})`
        );
        this.name = 'FirebaseBackupError';
    }
}

export interface FirebaseClientOptions {
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
    /** Each exchange, body included; 15 000 ms by default. */
    readonly timeoutMs?: number;
}

interface Exchange {
    readonly status: number;
    readonly text: string;
    /** The body as it came, when asked for so (`readBytes`); else `text`. */
    readonly bytes?: Uint8Array;
}

type DatabaseMethod = 'GET' | 'PATCH' | 'DELETE';

const DEFAULT_IDENTITY_URL = 'https://identitytoolkit.googleapis.com/v1';
const DEFAULT_TOKEN_URL = 'https://securetoken.googleapis.com/v1';
const DEFAULT_TIMEOUT_MS = 15_000;
/** A session with less than this left to live is renewed before use. */
const FRESH_MARGIN_MS = 60_000;
/** Plain http is only for this PC (the fake Firebase of the essays). */
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

// The Identity Toolkit and Secure Token messages behind four error codes.
const NOT_CONFIGURED = ['API_KEY_INVALID', 'PROJECT_NOT_FOUND'];
// The key and the project are right, but e-mail sign-in is not on:
// CONFIGURATION_NOT_FOUND, Authentication never started in the console;
// OPERATION_NOT_ALLOWED, its e-mail/password provider is off;
// ADMIN_ONLY_OPERATION, its sign-up is switched off.
const SIGN_IN_DISABLED =
    'CONFIGURATION_NOT_FOUND OPERATION_NOT_ALLOWED ADMIN_ONLY_OPERATION'.split(
        ' '
    );
const WRONG_CREDENTIALS = (
    'EMAIL_NOT_FOUND INVALID_PASSWORD INVALID_LOGIN_CREDENTIALS ' +
    'INVALID_EMAIL MISSING_EMAIL MISSING_PASSWORD USER_NOT_FOUND'
).split(' ');
// CREDENTIAL_TOO_OLD_LOGIN_AGAIN (last below): a password change on a
// sign-in too old (3R-FIREBASE-CHANGER-MDP) — a clean refusal, nothing
// changed; never read as an unclear answer (`bad-response`).
const SIGNED_OUT = (
    'TOKEN_EXPIRED INVALID_REFRESH_TOKEN USER_NOT_FOUND USER_DISABLED ' +
    'INVALID_GRANT_TYPE MISSING_REFRESH_TOKEN INVALID_ID_TOKEN ' +
    'CREDENTIAL_TOO_OLD_LOGIN_AGAIN'
).split(' ');

export class FirebaseRestClient {
    private readonly config: FirebaseProjectConfig;
    private readonly send: typeof fetch;
    private readonly now: () => number;
    private readonly timeoutMs: number;

    constructor(
        config: FirebaseProjectConfig,
        options: FirebaseClientOptions = {}
    ) {
        this.config = config;
        this.send = options.fetch ?? fetch;
        this.now = options.now ?? Date.now;
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    }

    /** Creates the account (`email-exists` when it is taken). */
    signUp(email: string, password: string): Promise<FirebaseSession> {
        return this.passwordSession('signUp', { email, password }, email);
    }

    signIn(email: string, password: string): Promise<FirebaseSession> {
        const fields = { email, password };
        return this.passwordSession('signInWithPassword', fields, email);
    }

    /**
     * 3R-FIREBASE-CHANGER-MDP: the account's new password. Firebase revokes
     * every refresh token of the account, `session`'s own included: keep the
     * session this returns. `weak-password` under 6 characters or against the
     * project's password rules; `signed-out` when the token is refused or the
     * sign-in is too old; `wrong-credentials` when the account is gone
     * (USER_NOT_FOUND); `denied` when it is disabled.
     */
    changePassword(
        session: FirebaseSession,
        password: string
    ): Promise<FirebaseSession> {
        const fields = { idToken: session.idToken, password };
        return this.passwordSession('update', fields, session.email);
    }

    /**
     * « Mot de passe oublié ? »: Firebase e-mails the link to its own page, in
     * French, where a new password is chosen; that revokes every refresh token
     * of the account. `wrong-credentials`: no account at this address — said
     * only without Google's protection against guessed addresses (on for the
     * newer projects), which answers an unknown one as a known one.
     */
    async sendPasswordReset(email: string): Promise<void> {
        await this.accountsCall(
            'sendOobCode',
            { requestType: 'PASSWORD_RESET', email },
            { 'x-firebase-locale': 'fr' }
        );
    }

    /** A new id token for the same user; `signed-out` when refused. */
    async refresh(session: FirebaseSession): Promise<FirebaseSession> {
        const url = `${serviceUrl(
            this.config.tokenUrl ?? DEFAULT_TOKEN_URL
        )}/token?key=${this.apiKey()}`;
        if (!nonEmpty(session.refreshToken))
            throw new FirebaseBackupError('signed-out');
        const asked = this.now();
        const reply = await this.exchange(url, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: session.refreshToken,
            }).toString(),
        });
        if (!isOk(reply.status)) throw authError(reply, true);
        const body = asRecord(parseJson(reply.text));
        const idToken = nonEmpty(body['id_token']);
        const refreshToken = nonEmpty(body['refresh_token']);
        const lifetime = seconds(body['expires_in']);
        if (
            idToken === null ||
            refreshToken === null ||
            lifetime === null ||
            (body['user_id'] !== undefined && body['user_id'] !== session.uid)
        )
            throw new FirebaseBackupError('bad-response', reply.status);
        return {
            uid: session.uid,
            email: session.email,
            idToken,
            refreshToken,
            expiresAt: asked + lifetime * 1000,
        };
    }

    /** The same session if it lives 60 s more, else a renewed one. */
    async fresh(session: FirebaseSession): Promise<FirebaseSession> {
        return session.expiresAt - this.now() > FRESH_MARGIN_MS
            ? session
            : this.refresh(session);
    }

    /** `value` is `null` where nothing is written. */
    async read<T = unknown>(
        session: FirebaseSession,
        path: readonly string[]
    ): Promise<{ value: T | null; session: FirebaseSession }> {
        const reply = await this.database(session, 'GET', path);
        const value = parseJson(reply.text);
        if (value === undefined)
            throw new FirebaseBackupError('bad-response', reply.status);
        return { value: value as T | null, session: reply.session };
    }

    /**
     * `read`, its JSON left as the bytes that came: a big branch is decoded
     * where it does not keep the window waiting (`backup-heard-apart.ts`).
     */
    async readBytes(
        session: FirebaseSession,
        path: readonly string[]
    ): Promise<{ bytes: Uint8Array; session: FirebaseSession }> {
        const reply = await this.database(session, 'GET', path, { raw: true });
        // An object, an array or `null`: never the page of a hotel's Wi-Fi.
        if (
            reply.bytes === undefined ||
            !'{[n'.includes(firstChar(reply.bytes))
        )
            throw new FirebaseBackupError('bad-response', reply.status);
        return { bytes: reply.bytes, session: reply.session };
    }

    /**
     * Writes several places under `base` in one request, all or nothing.
     * Each key of `changes` is a path relative to `base` whose segments
     * already went through `firebaseKey`, joined by `/`; a `null` value
     * erases that place.
     */
    async update(
        session: FirebaseSession,
        base: readonly string[],
        changes: Readonly<Record<string, unknown>>
    ): Promise<FirebaseSession> {
        const paths = Object.keys(changes);
        checkChangePaths(paths);
        for (const path of paths)
            if (changes[path] === undefined) throw new Error('invalid value');
        if (paths.length === 0) return session;
        const body = JSON.stringify(changes);
        return (await this.database(session, 'PATCH', base, { body })).session;
    }

    async remove(
        session: FirebaseSession,
        path: readonly string[]
    ): Promise<FirebaseSession> {
        return (await this.database(session, 'DELETE', path)).session;
    }

    /** `fields`: the e-mail and password, or the token and new password. */
    private async passwordSession(
        action: 'signUp' | 'signInWithPassword' | 'update',
        fields: Readonly<Record<string, string>>,
        email: string
    ): Promise<FirebaseSession> {
        const asked = this.now();
        const reply = await this.accountsCall(action, {
            ...fields,
            returnSecureToken: true,
        });
        const body = asRecord(parseJson(reply.text));
        const uid = nonEmpty(body['localId']);
        const idToken = nonEmpty(body['idToken']);
        const refreshToken = nonEmpty(body['refreshToken']);
        const lifetime = seconds(body['expiresIn']);
        if (
            uid === null ||
            idToken === null ||
            refreshToken === null ||
            lifetime === null
        )
            throw new FirebaseBackupError('bad-response', reply.status);
        return {
            uid,
            email: nonEmpty(body['email']) ?? email,
            idToken,
            refreshToken,
            expiresAt: asked + lifetime * 1000,
        };
    }

    /** One Identity Toolkit call; its refusal, thrown. */
    private async accountsCall(
        action: string,
        body: Readonly<Record<string, unknown>>,
        headers: Readonly<Record<string, string>> = {}
    ): Promise<Exchange> {
        const url = `${serviceUrl(
            this.config.identityUrl ?? DEFAULT_IDENTITY_URL
        )}/accounts:${action}?key=${this.apiKey()}`;
        const reply = await this.exchange(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
        });
        if (!isOk(reply.status)) throw authError(reply, false);
        return reply;
    }

    /**
     * One database call. A token the database calls expired is renewed once
     * and the call tried once more — the renewal `fresh` made counts as that
     * one. The session to keep using comes back with the answer.
     */
    private async database(
        session: FirebaseSession,
        method: DatabaseMethod,
        path: readonly string[],
        { body, raw }: { readonly body?: string; readonly raw?: boolean } = {}
    ): Promise<Exchange & { readonly session: FirebaseSession }> {
        const where = path
            .map((segment) => encodeURIComponent(pathKey(segment)))
            .join('/');
        const location = `${serviceUrl(this.config.databaseUrl)}/${where}.json`;
        const silent = method === 'GET' ? '' : '&print=silent';
        let current = await this.fresh(session);
        let renewed = current !== session;
        for (;;) {
            const auth = encodeURIComponent(current.idToken);
            const reply = await this.exchange(
                `${location}?auth=${auth}${silent}`,
                {
                    method,
                    headers:
                        body === undefined
                            ? undefined
                            : { 'content-type': 'application/json' },
                    body,
                },
                raw
            );
            if (isOk(reply.status)) return { ...reply, session: current };
            if (reply.status !== 401 || renewed || !isExpiredToken(reply.text))
                throw new FirebaseBackupError(
                    statusCode(reply.status),
                    reply.status
                );
            current = await this.refresh(current);
            renewed = true;
        }
    }

    /** The request and its whole body within `timeoutMs`, signal or not. */
    private async exchange(
        url: string,
        init: RequestInit,
        raw = false
    ): Promise<Exchange> {
        try {
            return await boundedExchange(
                this.send,
                url,
                init,
                this.timeoutMs,
                raw
            );
        } catch (error) {
            // The original error is dropped on purpose: undici's may quote
            // the address, and with it `?auth=` or `?key=`.
            throw new FirebaseBackupError(
                isTimeout(error) ? 'timeout' : 'offline'
            );
        }
    }

    private apiKey(): string {
        const key = nonEmpty(this.config.apiKey)?.trim();
        if (!key) throw new FirebaseBackupError('not-configured');
        return encodeURIComponent(key);
    }
}

/** An address without its last `/`: https, or plain http to this PC. */
export function serviceUrl(raw: string | undefined): string {
    let url: URL;
    try {
        url = new URL(typeof raw === 'string' ? raw.trim() : '');
    } catch {
        throw new FirebaseBackupError('not-configured');
    }
    const safe =
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname));
    if (!safe || url.username || url.password || url.search || url.hash)
        throw new FirebaseBackupError('not-configured');
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

function authError(reply: Exchange, renewing: boolean): FirebaseBackupError {
    const error = asRecord(asRecord(parseJson(reply.text))['error'])['message'];
    const message = typeof error === 'string' ? error : '';
    const code = authErrorCode(message, reply.status, renewing);
    return new FirebaseBackupError(code, reply.status);
}

/** Identity and token errors: `{ error: { message: 'EMAIL_EXISTS' } }`. */
function authErrorCode(
    message: string,
    status: number,
    renewing: boolean
): FirebaseErrorCode {
    // « WEAK_PASSWORD : Password should be at least 6 characters »
    const word = message.split(/[\s:]/)[0];
    const keyRefused = /API key not valid|API_KEY_INVALID/.test(message);
    if (keyRefused || NOT_CONFIGURED.includes(word)) return 'not-configured';
    if (SIGN_IN_DISABLED.includes(word)) return 'sign-in-disabled';
    if (
        /^(TOO_MANY_ATTEMPTS_TRY_LATER|RESET_PASSWORD_EXCEED_LIMIT)$/.test(word)
    )
        return 'too-many-attempts';
    if (word === 'EMAIL_EXISTS') return 'email-exists';
    if (/^(WEAK_PASSWORD|PASSWORD_DOES_NOT_MEET_REQUIREMENTS)$/.test(word))
        return 'weak-password';
    if (renewing)
        // Any refused renewal means signing in again.
        return SIGNED_OUT.includes(word) || status === 400
            ? 'signed-out'
            : statusCode(status);
    if (word === 'USER_DISABLED') return 'denied';
    if (WRONG_CREDENTIALS.includes(word)) return 'wrong-credentials';
    if (SIGNED_OUT.includes(word)) return 'signed-out';
    return statusCode(status);
}

export function statusCode(status: number): FirebaseErrorCode {
    if (status === 401 || status === 403) return 'denied';
    // 404: no database at that address; 423: the database is disabled.
    if (status === 404 || status === 423) return 'not-configured';
    if (status === 402 || status === 429) return 'quota';
    return status >= 500 ? 'server' : 'bad-response';
}

/** The database's `{ "error": "Auth token is expired" }`. */
export function isExpiredToken(text: string): boolean {
    const error = asRecord(parseJson(text))['error'];
    return typeof error === 'string' && /expired/i.test(error);
}

function isTimeout(error: unknown): boolean {
    const name = asRecord(error)['name'];
    return name === 'TimeoutError' || name === 'AbortError';
}

function firstChar(bytes: Uint8Array): string {
    return String.fromCharCode(bytes[0] ?? 0);
}

function isOk(status: number): boolean {
    return status >= 200 && status < 300;
}

/** `undefined` when the text is not JSON (JSON itself never gives it). */
function parseJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return undefined;
    }
}

function asRecord(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : {};
}

function nonEmpty(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

/** `"3600"` (as Firebase sends it) or 3600; `null` otherwise. */
function seconds(value: unknown): number | null {
    const count =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : NaN;
    return Number.isFinite(count) && count >= 0 ? count : null;
}

const HASHED_SEGMENT = new RegExp(`^${BACKUP_HASH_PREFIX}[0-9a-f]{64}$`);

/**
 * One segment of a path: what the backup hashed (`hashedSegment`) is already a
 * key — escaped again, it would name a place where nothing is (4.7) —, any
 * other text goes through `firebaseKey`.
 */
export function pathKey(segment: string): string {
    return HASHED_SEGMENT.test(segment) ? segment : firebaseKey(segment);
}
