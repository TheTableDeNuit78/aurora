/**
 * 3R-FIREBASE-ENVOI-COURSE: what `BackupNewest` keeps and puts back, alone
 * (the race itself, through the listening: `backup-listen.spec.ts`).
 */
import { BackupNewest } from './backup-listen-newest';
import type { BackupNewestDeps, BackupWrite } from './backup-listen-newest';
import type { HeardPlace } from './backup-listen-places';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

const SESSION: FirebaseSession = {
    uid: 'u1',
    email: 'hugo@example.test',
    idToken: 'tok-1',
    refreshToken: 'refresh-1',
    expiresAt: 9_999_999_999_999,
};
const FAVORITES = { name: 'favorites', kind: 'favorite' };
const POSITIONS = { name: 'positions', kind: 'position' };
/** A place heard at `<branch>/<path>`, its date `at`. */
const place = (path: string, at: number): HeardPlace => ({
    path: [path],
    raw: { at, by: 'pc-this', v: { n: at } },
    at,
    by: 'pc-this',
});

function setup(extra: Partial<BackupNewestDeps> = {}) {
    let release: (() => void) | null = null;
    const update = jest.fn(
        (...args: Parameters<FirebaseRestClient['update']>) =>
            new Promise<FirebaseSession>((resolve) => {
                release = () => resolve(args[0]);
            })
    );
    const logs: string[] = [];
    const newest = new BackupNewest({
        update,
        session: () => SESSION,
        keepSession: jest.fn(),
        key: Buffer.alloc(32, 7),
        live: () => true,
        log: (message) => logs.push(message),
        ...extra,
    });
    return { newest, update, logs, release: () => release?.() };
}

describe('BackupNewest (3R-FIREBASE-ENVOI-COURSE)', () => {
    it("keeps the date of each place, and an account's place", () => {
        const t = setup();
        t.newest.keep(FAVORITES, place('a', 1));
        t.newest.keep(FAVORITES, place('a', 4));
        t.newest.keep({ name: 'accounts', kind: 'account' }, place('acc', 2));
        expect(t.newest.seen('favorites/a')).toBe(4);
        expect(t.newest.seen('favorites/b')).toBeUndefined();
        expect(t.newest.accounts.get('acc')).toEqual(place('acc', 2).raw);
        expect(t.newest.accounts.size).toBe(1);
    });

    it('puts back the last `held` places of each branch, the oldest let go first; another branch keeps its own', async () => {
        const t = setup({ held: 2 });
        t.newest.keep(FAVORITES, place('a', 1));
        t.newest.keep(FAVORITES, place('b', 2));
        t.newest.keep(POSITIONS, place('p', 3));
        // Heard again: let go last.
        t.newest.keep(FAVORITES, place('a', 4));
        t.newest.keep(FAVORITES, place('c', 5));

        const sent = t.newest.putBack(FAVORITES, [
            place('a', 0),
            place('b', 0),
            place('c', 0),
        ]);
        t.release();
        await sent;
        expect(t.update).toHaveBeenCalledTimes(1);
        expect(t.update.mock.calls[0][2]).toEqual({
            'favorites/a': place('a', 4).raw,
            'favorites/c': place('c', 5).raw,
        });
        // Exactly these: no word of a foreign key when there is none.
        expect(t.logs).toEqual([
            '3 older place(s) of favorites kept out',
            '2 newer place(s) of favorites put back',
        ]);
        // Let go of its place, never of its date.
        expect(t.newest.seen('favorites/b')).toBe(2);

        const other = t.newest.putBack(POSITIONS, [place('p', 0)]);
        t.release();
        await other;
        expect(t.update.mock.calls[1][2]).toEqual({
            'positions/p': place('p', 3).raw,
        });
    });

    it('never twice at once for one place; once done, again', async () => {
        const t = setup();
        t.newest.keep(FAVORITES, place('a', 1));
        const first = t.newest.putBack(FAVORITES, [place('a', 0)]);
        await t.newest.putBack(FAVORITES, [place('a', 0), place('a', 0)]);
        expect(t.update).toHaveBeenCalledTimes(1);
        t.release();
        await first;

        const again = t.newest.putBack(FAVORITES, [place('a', 0)]);
        t.release();
        await again;
        expect(t.update).toHaveBeenCalledTimes(2);
        expect(t.update.mock.calls[1][2]).toEqual({
            'favorites/a': place('a', 1).raw,
        });
    });

    it('one place heard older twice in one event: put back once, said once', async () => {
        const t = setup();
        t.newest.keep(FAVORITES, place('a', 1));
        const sent = t.newest.putBack(FAVORITES, [
            place('a', 0),
            place('a', 0),
        ]);
        t.release();
        await sent;
        expect(t.update).toHaveBeenCalledTimes(1);
        expect(t.update.mock.calls[0][2]).toEqual({
            'favorites/a': place('a', 1).raw,
        });
        expect(t.logs).toEqual([
            '2 older place(s) of favorites kept out',
            '1 newer place(s) of favorites put back',
        ]);
    });

    it('a session the write renewed is kept, unless the listening stopped meanwhile; the same one is not', async () => {
        const renewed: FirebaseSession = { ...SESSION, idToken: 'tok-2' };
        let live = true;
        let reply = renewed;
        let stopWhileWriting = false;
        const keepSession = jest.fn();
        const update = jest.fn<
            ReturnType<BackupWrite>,
            Parameters<BackupWrite>
        >(async () => {
            if (stopWhileWriting) live = false;
            return reply;
        });
        const newest = new BackupNewest({
            update,
            session: () => SESSION,
            keepSession,
            key: Buffer.alloc(32, 7),
            live: () => live,
            log: () => undefined,
        });
        newest.keep(FAVORITES, place('a', 1));
        await newest.putBack(FAVORITES, [place('a', 0)]);
        expect(keepSession).toHaveBeenCalledTimes(1);
        expect(keepSession).toHaveBeenCalledWith(renewed);

        reply = SESSION;
        await newest.putBack(FAVORITES, [place('a', 0)]);
        expect(keepSession).toHaveBeenCalledTimes(1);

        reply = renewed;
        stopWhileWriting = true;
        await newest.putBack(FAVORITES, [place('a', 0)]);
        expect(update).toHaveBeenCalledTimes(3);
        expect(keepSession).toHaveBeenCalledTimes(1);
    });

    it('nothing older: no word; nothing held there, or the listening stopped: nothing sent', async () => {
        let live = true;
        const t = setup({ live: () => live });
        await t.newest.putBack(FAVORITES, []);
        expect(t.logs).toEqual([]);
        await t.newest.putBack(FAVORITES, [place('z', 0)]);
        t.newest.keep(FAVORITES, place('a', 1));
        live = false;
        await t.newest.putBack(FAVORITES, [place('a', 0)]);
        expect(t.update).not.toHaveBeenCalled();
    });

    it('without a way to write: the dates kept, nothing held, nothing sent — the older still said kept out', async () => {
        const logs: string[] = [];
        const newest = new BackupNewest({
            session: () => SESSION,
            keepSession: jest.fn(),
            key: Buffer.alloc(32, 7),
            live: () => true,
            log: (message) => logs.push(message),
        });
        newest.keep(FAVORITES, place('a', 1));
        expect(newest.seen('favorites/a')).toBe(1);
        await expect(
            newest.putBack(FAVORITES, [place('a', 0)])
        ).resolves.toBeUndefined();
        expect(logs).toEqual(['1 older place(s) of favorites kept out']);
    });
});
