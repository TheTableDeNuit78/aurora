import type { FirebaseBackupAnswer } from '@iptvnator/shared/interfaces';
import {
    FIREBASE_BACKUP_CANCEL_SEND,
    FIREBASE_BACKUP_SEND_NOW,
} from '@iptvnator/shared/interfaces/ipc-commands';
import { firebaseBackupCancelPorts } from './firebase-backup-cancel.preload';

const mockInvoke = jest.fn();

jest.mock('electron', () => ({
    ipcRenderer: {
        invoke: (...args: unknown[]) => mockInvoke(...args),
    },
}));

/** 3R-FIREBASE-ANNULER-ENVOI-F5: « Annuler » on its own command. */
describe('firebaseBackupCancelPorts', () => {
    beforeEach(() => mockInvoke.mockReset());

    it('asks FIREBASE_BACKUP_CANCEL_SEND once, with nothing else, and gives the answer back', async () => {
        const answer = { ok: true, error: null } as FirebaseBackupAnswer;
        mockInvoke.mockResolvedValue(answer);

        await expect(
            firebaseBackupCancelPorts.firebaseBackupCancelSend()
        ).resolves.toBe(answer);

        expect(mockInvoke).toHaveBeenCalledTimes(1);
        expect(mockInvoke.mock.calls[0]).toEqual([FIREBASE_BACKUP_CANCEL_SEND]);
    });

    it("never the send's own command: « Annuler » can never start a send", () => {
        expect(FIREBASE_BACKUP_CANCEL_SEND).not.toBe(FIREBASE_BACKUP_SEND_NOW);
    });
});
