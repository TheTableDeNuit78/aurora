/**
 * 3R-FIREBASE-HORS-LIGNE-ETAT: the network's watch (`backup-network.ts`) —
 * one reading every 5 s, the engine told only of a change, a reading that
 * throws counted as online, nothing after `stop()`. Fake timers.
 */
import { BackupNetwork } from './backup-network';

describe('BackupNetwork (3R-FIREBASE-HORS-LIGNE-ETAT)', () => {
    let online: boolean;
    let isOnline: jest.Mock<boolean, []>;
    let onChange: jest.Mock<void, [boolean]>;
    let log: jest.Mock<void, [string, unknown?]>;
    let network: BackupNetwork;

    beforeEach(() => {
        jest.useFakeTimers();
        online = true;
        isOnline = jest.fn<boolean, []>(() => online);
        onChange = jest.fn<void, [boolean]>();
        log = jest.fn<void, [string, unknown?]>();
        network = new BackupNetwork({ isOnline, onChange, log });
        network.start();
    });

    afterEach(() => {
        network.stop();
        jest.useRealTimers();
    });

    it('reads the network every 5 s and says nothing while it stays online', () => {
        jest.advanceTimersByTime(4_999);
        expect(isOnline).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(isOnline).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(15_000);
        expect(isOnline).toHaveBeenCalledTimes(4);
        expect(onChange).not.toHaveBeenCalled();
    });

    it('tells the engine once when the network is lost', () => {
        online = false;
        jest.advanceTimersByTime(5_000);
        expect(onChange).toHaveBeenCalledWith(false);

        jest.advanceTimersByTime(15_000);
        expect(isOnline).toHaveBeenCalledTimes(4);
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('tells the engine once when the network is back', () => {
        online = false;
        jest.advanceTimersByTime(5_000);
        online = true;
        jest.advanceTimersByTime(5_000);

        expect(onChange).toHaveBeenLastCalledWith(true);
        expect(onChange).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(15_000);
        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('counts a reading that throws as online, and logs it once', () => {
        isOnline.mockImplementation(() => {
            throw new Error('net is not ready');
        });
        jest.advanceTimersByTime(20_000);

        expect(isOnline).toHaveBeenCalledTimes(4);
        expect(onChange).not.toHaveBeenCalledWith(false);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toContain('network state');
    });

    it('a reading that throws after a loss says the network is back', () => {
        online = false;
        jest.advanceTimersByTime(5_000);
        isOnline.mockImplementation(() => {
            throw new Error('net is not ready');
        });
        jest.advanceTimersByTime(5_000);

        expect(onChange).toHaveBeenLastCalledWith(true);
    });

    it('keeps reading when the engine throws on a change', () => {
        onChange.mockImplementation(() => {
            throw new Error('the engine failed');
        });
        online = false;
        jest.advanceTimersByTime(5_000);
        online = true;
        jest.advanceTimersByTime(5_000);

        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('reads nothing more once stopped', () => {
        jest.advanceTimersByTime(10_000);
        const n = isOnline.mock.calls.length;
        expect(n).toBe(2);

        network.stop();
        jest.advanceTimersByTime(60_000);

        expect(isOnline).toHaveBeenCalledTimes(n);
        // Final: a start after the stop does nothing.
        network.start();
        jest.advanceTimersByTime(60_000);
        expect(isOnline).toHaveBeenCalledTimes(n);
    });

    it('started twice, still reads once per 5 s', () => {
        network.start();
        jest.advanceTimersByTime(5_000);
        expect(isOnline).toHaveBeenCalledTimes(1);
    });
});

describe('BackupNetwork timers (3R-FIREBASE-HORS-LIGNE-ETAT)', () => {
    it('never keeps the process alive on its own (unref)', () => {
        const spy = jest.spyOn(global, 'setTimeout');
        const network = new BackupNetwork({
            isOnline: () => true,
            onChange: () => undefined,
        });
        try {
            network.start();
            expect(spy).toHaveBeenCalledTimes(1);
            const timer = spy.mock.results[0].value as NodeJS.Timeout;
            expect(timer.hasRef()).toBe(false);
        } finally {
            network.stop();
            spy.mockRestore();
        }
    });
});
