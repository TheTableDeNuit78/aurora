/**
 * 3R-FIREBASE-ANNULER-ENVOI-F5 and 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5 in the
 * sender itself — the survivors of the Stryker of 8 Dec 2026 at 21:29:
 * « Annuler » stops before each step that reaches Firebase, and the key is
 * read first only when a round writes something Hugo made by hand (or on
 * « Envoyer maintenant », once). No Firebase: a fake `update` counts PATCHes.
 */
import { randomBytes } from 'node:crypto';
import type { BackupMark } from '@iptvnator/shared/database';
import type { BackupKeyVerdict } from './backup-key';
import {
    readsKeyFirst,
    sendBackupMarks,
    type BackupSenderDeps,
} from './backup-sender';
import type { FirebaseSession } from './firebase-rest-client';

const SEP = String.fromCharCode(0x1f);
const SESSION: FirebaseSession = {
    uid: 'uid-1',
    email: 'hugo@example.test',
    idToken: 'token-1',
    refreshToken: 'refresh-1',
    expiresAt: 9_999_999_999_999,
};

function mark(kind: 'favorite' | 'position', id: string, seq: number) {
    const value: BackupMark = {
        kind,
        key: ['acc-1', 'movie', id].join(SEP),
        op: 'put',
        changedAt: 1_000 + seq,
        seq,
    };
    return value;
}

/** The queue, the PATCHes and the key's reads, all in memory. */
function bench(marks: BackupMark[], gone: readonly string[] = []) {
    const queue = [...marks];
    const patches: string[][] = [];
    const reads: number[] = [];
    const cleared: string[] = [];
    const keyReads: boolean[] = [];
    let stop = false;
    const checkKey = jest.fn(
        async (session: FirebaseSession, sealed: boolean) => {
            keyReads.push(sealed);
            const verdict: BackupKeyVerdict = { right: true, session };
            return verdict;
        }
    );
    const deps: BackupSenderDeps = {
        client: {
            update: async (session, _base, changes) => {
                patches.push(Object.keys(changes));
                return session;
            },
        },
        session: SESSION,
        key: randomBytes(32),
        deviceId: 'pc-1',
        readMarks: (limit) => {
            reads.push(limit);
            return queue.slice(0, limit);
        },
        readItem: (item) =>
            gone.includes(item.key) ? null : { title: item.key },
        clearMarks: (items) => {
            for (const item of items) {
                cleared.push(item.key);
                const at = queue.indexOf(item);
                if (at >= 0) queue.splice(at, 1);
            }
        },
        checkKey,
        stopped: () => stop,
    };
    return {
        deps,
        patches,
        reads,
        cleared,
        keyReads,
        checkKey,
        cancel: () => {
            stop = true;
        },
    };
}

const CANCELLED = {
    sent: 0,
    skipped: 0,
    left: true,
    error: null,
    cancelled: true,
};

describe('readsKeyFirst (3R-FIREBASE-MDP-CHANGE-ENVOYE-F5)', () => {
    it('a change made by hand reads the key first; what playback writes trusts a fresh read', () => {
        expect(readsKeyFirst('account')).toBe(true);
        expect(readsKeyFirst('favorite')).toBe(true);
        expect(readsKeyFirst('position')).toBe(false);
        expect(readsKeyFirst('recent')).toBe(false);
    });
});

describe('sendBackupMarks — « Annuler » and the key read first', () => {
    it('« Annuler » before the start: the listening not waited, nothing read, the marks left for the next send', async () => {
        const t = bench([mark('favorite', '101', 1)]);
        const caughtUp = jest.fn(async () => undefined);
        t.cancel();

        const result = await sendBackupMarks({
            ...t.deps,
            heard: { caughtUp, newestAt: () => undefined },
        });

        expect(result).toEqual(CANCELLED);
        expect(caughtUp).not.toHaveBeenCalled();
        expect(t.reads).toEqual([]);
        expect(t.patches).toEqual([]);
    });

    it('« Annuler » while the listening catches up: the queue is never read', async () => {
        const t = bench([mark('favorite', '101', 1)]);

        const result = await sendBackupMarks({
            ...t.deps,
            heard: {
                caughtUp: async () => t.cancel(),
                newestAt: () => undefined,
            },
        });

        expect(result).toEqual(CANCELLED);
        expect(t.reads).toEqual([]);
        expect(t.checkKey).not.toHaveBeenCalled();
    });

    it('nothing to send and no « Envoyer maintenant »: the key is never asked', async () => {
        const t = bench([]);

        const result = await sendBackupMarks(t.deps);

        expect(result).toEqual({
            sent: 0,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(t.checkKey).not.toHaveBeenCalled();
    });

    it('positions alone trust the last read; one favorite beside them reads the key now', async () => {
        const alone = bench([
            mark('position', '1', 1),
            mark('position', '2', 2),
        ]);
        await sendBackupMarks(alone.deps);
        expect(alone.keyReads).toEqual([false]);

        const mixed = bench([
            mark('position', '1', 1),
            mark('favorite', '2', 2),
        ]);
        await sendBackupMarks(mixed.deps);
        expect(mixed.keyReads).toEqual([true]);
        expect(mixed.patches).toHaveLength(1);
    });

    it('« Envoyer maintenant » reads the key once first; the next rounds trust it', async () => {
        const t = bench([mark('position', '1', 1), mark('position', '2', 2)]);

        const result = await sendBackupMarks({
            ...t.deps,
            checkFirst: true,
            maxPaths: 1,
        });

        expect(result).toMatchObject({ sent: 2, error: null });
        expect(t.keyReads).toEqual([true, false]);
    });

    it('« Annuler » while the key is read: nothing removed, nothing written', async () => {
        const t = bench([mark('favorite', '101', 1)]);
        t.checkKey.mockImplementation(async (session) => {
            t.cancel();
            return { right: true, session };
        });

        const result = await sendBackupMarks(t.deps);

        expect(result).toEqual(CANCELLED);
        expect(t.cleared).toEqual([]);
        expect(t.patches).toEqual([]);
    });

    it('« Annuler » while the key is read, only gone rows queued: none removed, the send says cancelled', async () => {
        const goneKey = ['acc-1', 'movie', '7'].join(SEP);
        const t = bench([mark('favorite', '7', 1)], [goneKey]);
        t.checkKey.mockImplementation(async (session) => {
            t.cancel();
            return { right: true, session };
        });

        const result = await sendBackupMarks(t.deps);

        expect(t.checkKey).toHaveBeenCalledTimes(1);
        expect(result).toEqual(CANCELLED);
        expect(t.cleared).toEqual([]);
        expect(t.reads).toHaveLength(1);
    });

    it('« Annuler » while a gone row is removed: no PATCH after it', async () => {
        const goneKey = ['acc-1', 'movie', '7'].join(SEP);
        const t = bench(
            [mark('favorite', '7', 1), mark('favorite', '8', 2)],
            [goneKey]
        );
        const clear = t.deps.clearMarks;

        const result = await sendBackupMarks({
            ...t.deps,
            clearMarks: (items) => {
                t.cancel();
                return clear(items);
            },
        });

        expect(result).toEqual({ ...CANCELLED, skipped: 1 });
        expect(t.cleared).toEqual([goneKey]);
        expect(t.patches).toEqual([]);
    });
});
