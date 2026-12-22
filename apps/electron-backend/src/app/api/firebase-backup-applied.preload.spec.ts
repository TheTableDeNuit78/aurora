import { FIREBASE_BACKUP_APPLIED } from '@iptvnator/shared/interfaces/ipc-commands';
import { firebaseBackupAppliedPorts } from './firebase-backup-applied.preload';

const mockOn = jest.fn();
const mockRemoveListener = jest.fn();

jest.mock('electron', () => ({
    ipcRenderer: {
        on: (...args: unknown[]) => mockOn(...args),
        removeListener: (...args: unknown[]) => mockRemoveListener(...args),
    },
}));

const removeListener = mockRemoveListener;

/**
 * 3R-FIREBASE-PAGE-PREVENUE: the kinds the backup wrote reach the page on
 * their one channel, as they are; the page's stop takes its listener off.
 */
describe('firebaseBackupAppliedPorts', () => {
    beforeEach(() => {
        mockOn.mockReset();
        mockRemoveListener.mockReset();
    });

    it('listens on FIREBASE_BACKUP_APPLIED, hands the kinds to the page, and its stop removes that listener', () => {
        const callback = jest.fn<void, [string[]]>();

        const stop =
            firebaseBackupAppliedPorts.onFirebaseBackupApplied(callback);

        expect(FIREBASE_BACKUP_APPLIED).toBe('FIREBASE_BACKUP:APPLIED');
        expect(mockOn).toHaveBeenCalledTimes(1);
        expect(mockOn).toHaveBeenCalledWith(
            FIREBASE_BACKUP_APPLIED,
            expect.any(Function)
        );
        const handler = mockOn.mock.calls[0][1] as (
            event: unknown,
            kinds: string[]
        ) => void;
        expect(callback).not.toHaveBeenCalled();

        handler({}, ['account']);
        expect(callback).toHaveBeenCalledWith(['account']);
        expect(callback).toHaveBeenCalledTimes(1);
        expect(removeListener).not.toHaveBeenCalled();

        stop();
        expect(removeListener).toHaveBeenCalledWith(
            FIREBASE_BACKUP_APPLIED,
            expect.any(Function)
        );
        // The very listener it added, not another.
        expect(mockRemoveListener.mock.calls[0][1]).toBe(handler);
    });

    it('gives each page its own listener, each stop removing only its own', () => {
        const stopFirst = firebaseBackupAppliedPorts.onFirebaseBackupApplied(
            jest.fn()
        );
        firebaseBackupAppliedPorts.onFirebaseBackupApplied(jest.fn());
        const [first, second] = mockOn.mock.calls.map((call) => call[1]);
        expect(first).not.toBe(second);

        stopFirst();
        expect(mockRemoveListener).toHaveBeenCalledTimes(1);
        expect(mockRemoveListener.mock.calls[0][1]).toBe(first);
    });
});
