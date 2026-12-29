/**
 * 3R-FIREBASE-CHANGER-MDP: the fake Firebase's `accounts:update` with
 * `{ idToken, password }` (apart: `fake-firebase.ts` holds 400 lines at most).
 * As Firebase: every refresh token of the account handed out before — the
 * caller's too — is cut (their id tokens live on until they end); a new
 * session is given only with `returnSecureToken: true` (else the fake
 * answers just `localId` and `email`). A refused change cuts nothing. A cut refresh token then gets
 * INVALID_REFRESH_TOKEN from the fake's token route (`fake-firebase.ts`),
 * TOKEN_EXPIRED at Firebase: the client reads both as `signed-out`.
 */

export interface FakeAccount {
    readonly uid: string;
    readonly email: string;
    readonly password: string;
}

export type FakeReply = readonly [status: number, body: unknown];

export const WEAK_PASSWORD_REPLY =
    'WEAK_PASSWORD : Password should be at least 6 characters';

/** The fake's own maps, shared with this route. */
export interface FakeUpdateState {
    readonly accounts: Map<string, FakeAccount>;
    readonly refreshTokens: Map<string, string>;
    readonly idTokens: ReadonlyMap<string, { uid: string; expiresAt: number }>;
    readonly expired: ReadonlySet<string>;
    readonly newSession: (account: FakeAccount) => unknown;
    readonly authFailure: (message: string) => FakeReply;
}

/** The account's new password; every refresh token it had is cut. */
export function setFakePassword(
    {
        accounts,
        refreshTokens,
    }: Pick<FakeUpdateState, 'accounts' | 'refreshTokens'>,
    account: FakeAccount,
    password: string
): FakeAccount {
    for (const [refreshToken, uid] of refreshTokens)
        if (uid === account.uid) refreshTokens.delete(refreshToken);
    const changed: FakeAccount = { ...account, password };
    accounts.set(changed.email, changed);
    return changed;
}

/** The route, on the fake's maps. */
export function fakeUpdateRoute(
    state: FakeUpdateState
): (fields: Record<string, unknown>) => FakeReply {
    const { accounts, idTokens, expired, authFailure, newSession } = state;
    return (fields) => {
        const token = typeof fields.idToken === 'string' ? fields.idToken : '';
        const owner = idTokens.get(token);
        if (!owner || expired.has(token) || Date.now() >= owner.expiresAt)
            return authFailure('INVALID_ID_TOKEN');
        let account: FakeAccount | undefined;
        for (const each of accounts.values()) {
            if (each.uid === owner.uid) {
                account = each;
                break;
            }
        }
        // Never here: the fake deletes no account (kept: Firebase answers it
        // for a deleted one).
        if (account === undefined) return authFailure('USER_NOT_FOUND');
        const password =
            typeof fields.password === 'string' ? fields.password : '';
        if (password.length < 6) return authFailure(WEAK_PASSWORD_REPLY);
        const changed = setFakePassword(state, account, password);
        if (fields.returnSecureToken !== true)
            return [200, { localId: changed.uid, email: changed.email }];
        return [200, newSession(changed)];
    };
}
