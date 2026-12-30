import {
    FIREBASE_BACKUP_CHANGE_PASSWORD,
    FIREBASE_BACKUP_FORGOT_PASSWORD,
} from '@iptvnator/shared/interfaces/ipc-commands';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupPasswordChange,
} from '@iptvnator/shared/interfaces';
import { firebaseBackupPasswordPorts } from './firebase-backup-password.preload';

const mockInvoke = jest.fn();

jest.mock('electron', () => ({
    ipcRenderer: {
        invoke: (...args: unknown[]) => mockInvoke(...args),
    },
}));

/** A whole answer, the type the window gets. */
const answerOf = (ok: boolean): FirebaseBackupAnswer => ({
    ok,
    error: ok ? null : 'wrong-credentials',
    status: {
        configured: true,
        state: 'ready',
        lastSuccessAt: null,
        lastError: null,
        apiKey: null,
        databaseUrl: null,
        email: 'hugo@example.test',
    },
});

/**
 * 3R-FIREBASE-CHANGER-MDP: the window's « Changer le mot de passe » goes to
 * the main process as it is, on its one channel.
 */
describe('firebaseBackupPasswordPorts', () => {
    beforeEach(() => mockInvoke.mockReset());

    it('sends the demand as it is on FIREBASE_BACKUP_CHANGE_PASSWORD, and gives the answer back', async () => {
        const answer = answerOf(true);
        mockInvoke.mockResolvedValue(answer);
        const input: FirebaseBackupPasswordChange = {
            oldPassword: 'Ancien-Secret-41',
            newPassword: 'Nouveau-Secret-42',
        };

        await expect(
            firebaseBackupPasswordPorts.firebaseBackupChangePassword(input)
        ).resolves.toBe(answer);

        expect(FIREBASE_BACKUP_CHANGE_PASSWORD).toBe(
            'FIREBASE_BACKUP:CHANGE_PASSWORD'
        );
        expect(mockInvoke).toHaveBeenCalledTimes(1);
        expect(mockInvoke).toHaveBeenCalledWith(
            FIREBASE_BACKUP_CHANGE_PASSWORD,
            input
        );
        expect(mockInvoke.mock.calls[0][1]).toBe(input);
    });

    it('« Mot de passe oublié ? »: asked alone on FIREBASE_BACKUP_FORGOT_PASSWORD, its answer given back', async () => {
        const answer = answerOf(true);
        mockInvoke.mockResolvedValue(answer);
        await expect(
            firebaseBackupPasswordPorts.firebaseBackupForgotPassword()
        ).resolves.toBe(answer);
        expect(FIREBASE_BACKUP_FORGOT_PASSWORD).toBe(
            'FIREBASE_BACKUP:FORGOT_PASSWORD'
        );
        expect(mockInvoke.mock.calls).toEqual([
            [FIREBASE_BACKUP_FORGOT_PASSWORD],
        ]);
    });

    it('lets a refused invoke reach the window as it is', async () => {
        const failure = new Error(
            "No handler registered for 'FIREBASE_BACKUP:CHANGE_PASSWORD'"
        );
        mockInvoke.mockRejectedValue(failure);
        await expect(
            firebaseBackupPasswordPorts.firebaseBackupChangePassword({
                oldPassword: 'Ancien-Secret-41',
                newPassword: 'Nouveau-Secret-42',
            })
        ).rejects.toBe(failure);
        expect(mockInvoke).toHaveBeenCalledTimes(1);
        expect(mockInvoke).toHaveBeenCalledWith(
            FIREBASE_BACKUP_CHANGE_PASSWORD,
            {
                oldPassword: 'Ancien-Secret-41',
                newPassword: 'Nouveau-Secret-42',
            }
        );
    });

    it('sends each of two demands in a row, each with its own answer', async () => {
        const first = answerOf(true);
        const second = answerOf(false);
        mockInvoke.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
        const a: FirebaseBackupPasswordChange = {
            oldPassword: 'A-Secret-41',
            newPassword: 'B-Secret-42',
        };
        const b: FirebaseBackupPasswordChange = {
            oldPassword: 'B-Secret-42',
            newPassword: 'C-Secret-43',
        };
        await expect(
            firebaseBackupPasswordPorts.firebaseBackupChangePassword(a)
        ).resolves.toBe(first);
        await expect(
            firebaseBackupPasswordPorts.firebaseBackupChangePassword(b)
        ).resolves.toBe(second);
        expect(mockInvoke).toHaveBeenCalledTimes(2);
        expect(mockInvoke.mock.calls).toEqual([
            [FIREBASE_BACKUP_CHANGE_PASSWORD, a],
            [FIREBASE_BACKUP_CHANGE_PASSWORD, b],
        ]);
        expect(mockInvoke.mock.calls[0][1]).toBe(a);
        expect(mockInvoke.mock.calls[1][1]).toBe(b);
    });

    it('sends two demands at once, without waiting, each with its own answer', async () => {
        const first = answerOf(true);
        const second = answerOf(false);
        mockInvoke.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
        const a: FirebaseBackupPasswordChange = {
            oldPassword: 'A-Secret-41',
            newPassword: 'B-Secret-42',
        };
        const b: FirebaseBackupPasswordChange = {
            oldPassword: 'B-Secret-42',
            newPassword: 'C-Secret-43',
        };
        const pa = firebaseBackupPasswordPorts.firebaseBackupChangePassword(a);
        const pb = firebaseBackupPasswordPorts.firebaseBackupChangePassword(b);
        expect(mockInvoke).toHaveBeenCalledTimes(2);
        expect(mockInvoke.mock.calls[0][1]).toBe(a);
        expect(mockInvoke.mock.calls[1][1]).toBe(b);
        await expect(pa).resolves.toBe(first);
        await expect(pb).resolves.toBe(second);
    });
});
