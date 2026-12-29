import type {
    FirebaseBackupAnswer,
    FirebaseBackupPasswordChange,
    FirebaseBackupSignIn,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';

/** A status of the Firebase backup: signed out by default, `over` on top. */
export function status(
    over: Partial<FirebaseBackupStatus> = {}
): FirebaseBackupStatus {
    return {
        configured: false,
        state: 'off',
        lastSuccessAt: null,
        lastError: null,
        apiKey: null,
        databaseUrl: null,
        email: null,
        ...over,
    };
}

/** Signed in and up to date, last sent on 1 Dec 2026 at 19:39. */
export const SIGNED_IN = status({
    configured: true,
    state: 'ready',
    lastSuccessAt: new Date(2026, 11, 1, 19, 39).getTime(),
    apiKey: 'web-key',
    databaseUrl: 'https://aurora.firebasedatabase.app',
    email: 'hugo@example.test',
});

/** The main's answer to a command, already settled. */
export function answer(
    ok: boolean,
    error: string | null,
    state: FirebaseBackupStatus
): Promise<FirebaseBackupAnswer> {
    return Promise.resolve({ ok, error, status: state });
}

/**
 * The PC app's Firebase backup bridge, faked: each command answers « done »
 * with its status; `push` sends a status as the main would, to whoever
 * listens.
 */
export function makeBridge(initial: FirebaseBackupStatus) {
    const listeners = new Set<(next: FirebaseBackupStatus) => void>();
    const unsubscribe = jest.fn();
    const bridge = {
        firebaseBackupStatus: jest.fn(() => Promise.resolve(initial)),
        firebaseBackupConnect: jest.fn<
            Promise<FirebaseBackupAnswer>,
            [FirebaseBackupSignIn]
        >(() => answer(true, null, SIGNED_IN)),
        firebaseBackupDisconnect: jest.fn(() =>
            answer(true, null, status({ email: SIGNED_IN.email }))
        ),
        firebaseBackupSendNow: jest.fn(() => answer(true, null, SIGNED_IN)),
        firebaseBackupChangePassword: jest.fn<
            Promise<FirebaseBackupAnswer>,
            [FirebaseBackupPasswordChange]
        >(() => answer(true, null, SIGNED_IN)),
        firebaseBackupForgotPassword: jest.fn(() =>
            answer(true, null, SIGNED_IN)
        ),
        onFirebaseBackupStatus: jest.fn(
            (callback: (next: FirebaseBackupStatus) => void) => {
                listeners.add(callback);
                return () => {
                    listeners.delete(callback);
                    unsubscribe();
                };
            }
        ),
    };
    return {
        bridge,
        unsubscribe,
        push: (next: FirebaseBackupStatus) =>
            listeners.forEach((listener) => listener(next)),
    };
}
