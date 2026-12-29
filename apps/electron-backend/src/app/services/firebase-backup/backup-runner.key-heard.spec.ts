/**
 * The engine's own wiring of 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5 and
 * 3R-FIREBASE-ANNULER-ENVOI-F5, the survivors of the Stryker of 8 Dec 2026
 * at 21:29: the key read again when heard sealed elsewhere (a new password
 * only while « À jour », never a false « Envoyé »), and « Annuler » saying
 * the status at once, its wait's timer cleared. No Firebase: the engine is
 * never started; what it would hold is set by hand.
 */
import type { BackupRestoreResult } from '@iptvnator/shared/database';
import type { BackupConfig } from './backup-config';
import type { BackupRunnerDeps, BackupRunnerStatus } from './backup-runner';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupSendResult } from './backup-sender';

const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

/** What the engine keeps to itself, reached by these essays only. */
interface Inside {
    state: string;
    schedule: { flushNow(): Promise<BackupSendResult | null> } | null;
    keyAtStart(): Promise<'unreadable' | null>;
    listening: { host: { keyUnreadable?: () => Promise<void> } };
}

function bench() {
    const statuses: BackupRunnerStatus[] = [];
    const cleared: unknown[] = [];
    const config: BackupConfig = { settings: null, session: null, key: null };
    const deps: BackupRunnerDeps = {
        config: { read: () => config, saveSession: () => undefined },
        createClient: () => {
            throw new Error('no client in this essay');
        },
        readMarks: () => [],
        readItem: () => null,
        clearMarks: () => undefined,
        localAccountIds: () => [],
        apply: () => NONE,
        now: () => 7_000,
        setTimer: () => 'timer-1',
        clearTimer: (timer) => {
            cleared.push(timer);
        },
        onStatus: (status) => statuses.push(status),
    };
    const runner = new FirebaseBackupRunner(deps);
    const inside = runner as unknown as Inside;
    const keyAtStart = jest.spyOn(inside, 'keyAtStart');
    const heard = async (): Promise<void> => {
        const check = inside.listening.host.keyUnreadable;
        if (check === undefined) throw new Error('no key check wired');
        await check();
    };
    return { runner, inside, keyAtStart, heard, statuses, cleared };
}

describe('FirebaseBackupRunner — the key heard changed, « Annuler »', () => {
    it('« À jour » and the key still right: nothing said, never a success', async () => {
        const t = bench();
        t.inside.state = 'ready';
        t.keyAtStart.mockResolvedValue(null);
        await t.heard();
        expect(t.statuses).toEqual([]);
        expect(t.runner.status()).toEqual({
            state: 'ready',
            lastSuccessAt: null,
            lastError: null,
        });
    });

    it('« À jour » and the key changed: « Mot de passe à retaper » at once', async () => {
        const t = bench();
        t.inside.state = 'ready';
        t.keyAtStart.mockResolvedValue('unreadable');
        await t.heard();
        expect(t.runner.status()).toEqual({
            state: 'needs-backup-key',
            lastSuccessAt: null,
            lastError: 'unreadable',
        });
        expect(t.statuses.length).toBeGreaterThan(0);
    });

    it('no longer « À jour » (a sign-in asked meanwhile): the key change hides nothing', async () => {
        const t = bench();
        t.inside.state = 'needs-sign-in';
        t.keyAtStart.mockResolvedValue('unreadable');
        await t.heard();
        expect(t.runner.status()).toEqual({
            state: 'needs-sign-in',
            lastSuccessAt: null,
            lastError: null,
        });
        expect(t.statuses).toEqual([]);
    });

    it('« Annuler » during a send: the status said at once, the wait cleared', async () => {
        const t = bench();
        t.inside.state = 'ready';
        let answer: (result: BackupSendResult | null) => void = () => undefined;
        t.inside.schedule = {
            flushNow: () =>
                new Promise<BackupSendResult | null>((resolve) => {
                    answer = resolve;
                }),
        };
        const sent = t.runner.sends.send();
        t.runner.sends.begin();
        expect(t.runner.status().state).toBe('sending');

        expect(t.runner.sends.cancelSend()).toBe(true);
        expect(t.statuses.map((status) => status.state)).toEqual(['ready']);
        await expect(sent).resolves.toBe('cancelled');
        expect(t.cleared).toEqual(['timer-1']);
        answer(null);
    });
});
