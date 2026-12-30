/**
 * « Mot de passe oublié ? »: the fake Firebase's `accounts:sendOobCode` with
 * `{ requestType: 'PASSWORD_RESET', email }`, and what its e-mail leads to:
 * a new password chosen on Firebase's own page, never in Aurora (apart:
 * `fake-firebase.ts` holds 400 lines at most). As Firebase: the e-mail alone
 * changes nothing, the old password still signs in; the new one chosen, every
 * refresh token of the account is cut. An unknown address is refused, as a
 * project without the protection against guessed addresses does.
 */
import {
    setFakePassword,
    type FakeReply,
    type FakeUpdateState,
} from './fake-firebase-update';

/** An e-mail Firebase was asked to send, and its language. */
export interface FakeResetEmail {
    readonly email: string;
    readonly locale: string | undefined;
}

export interface FakePasswordReset {
    readonly route: (
        fields: Record<string, unknown>,
        locale: string | undefined
    ) => FakeReply;
    readonly emails: readonly FakeResetEmail[];
    /** The link of the e-mail opened, `password` chosen on Firebase's page. */
    readonly choose: (email: string, password: string) => void;
}

/** The route and the page, on the fake's maps. */
export function fakePasswordReset(
    state: Pick<FakeUpdateState, 'accounts' | 'refreshTokens' | 'authFailure'>
): FakePasswordReset {
    const emails: FakeResetEmail[] = [];
    return {
        emails,
        route: (fields, locale) => {
            if (fields.requestType !== 'PASSWORD_RESET')
                return state.authFailure('INVALID_REQ_TYPE');
            const email =
                typeof fields.email === 'string'
                    ? fields.email.toLowerCase()
                    : '';
            if (!email) return state.authFailure('MISSING_EMAIL');
            if (!state.accounts.has(email))
                return state.authFailure('EMAIL_NOT_FOUND');
            emails.push({ email, locale });
            return [200, { email }];
        },
        choose: (email, password) => {
            const account = state.accounts.get(email.toLowerCase());
            if (!emails.some((sent) => sent.email === account?.email))
                throw new Error('no e-mail was asked for this address');
            if (account === undefined || password.length < 6)
                throw new Error('Firebase would refuse it');
            setFakePassword(state, account, password);
        },
    };
}
