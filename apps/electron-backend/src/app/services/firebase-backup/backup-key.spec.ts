import { deriveBackupKey, keyCheck, newKeyParams } from './backup-crypto';
import type { BackupKeyParams } from './backup-crypto';
import { BACKUP_KEY_BRANCH, obtainBackupKey } from './backup-key';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';

/**
 * The backup key at sign-in, against the fake Firebase: made and written
 * by the first PC, found again from the same password, refused for another.
 */

const PASSWORD = 'Tres-Secret-42';
const quick = (): BackupKeyParams => ({ ...newKeyParams(), n: 16384 });

/** The value at a path of the fake's tree. */
const at = (tree: unknown, ...path: string[]): unknown =>
    path.reduce<unknown>(
        (node, key) =>
            typeof node === 'object' && node !== null
                ? (node as Record<string, unknown>)[key]
                : undefined,
        tree
    );

describe('obtainBackupKey', () => {
    let fake: FakeFirebase;
    let client: FirebaseRestClient;
    let session: FirebaseSession;

    const patches = (): number =>
        fake.requests.filter((request) => request.method === 'PATCH').length;

    beforeEach(async () => {
        fake = await startFakeFirebase();
        client = new FirebaseRestClient(fake.config);
        session = await client.signUp('hugo@example.test', PASSWORD);
    });

    afterEach(async () => {
        await fake.close();
    });

    it('makes the key on the first PC and writes its params and check, never the password', async () => {
        const result = await obtainBackupKey({
            client,
            session,
            password: PASSWORD,
            newParams: quick,
        });
        expect(result.created).toBe(true);
        expect(result.key).toHaveLength(32);
        const tree = fake.snapshot();
        const branch = ['users', session.uid, BACKUP_KEY_BRANCH];
        expect(at(tree, ...branch, 'params', 'salt')).toEqual(
            expect.any(String)
        );
        expect(at(tree, ...branch, 'check')).toEqual(expect.any(Object));
        expect(JSON.stringify(tree)).not.toContain(PASSWORD);
        expect(patches()).toBe(1);
    });

    it('finds the same key from the same password on a 2nd PC, without writing', async () => {
        const first = await obtainBackupKey({
            client,
            session,
            password: PASSWORD,
            newParams: quick,
        });
        const before = patches();
        const second = await obtainBackupKey({
            client,
            session: first.session,
            password: PASSWORD,
            newParams: () => {
                throw new Error('no new params when some exist');
            },
        });
        expect(second.created).toBe(false);
        expect(second.key.equals(first.key)).toBe(true);
        expect(patches()).toBe(before);
    });

    it('refuses a password that does not open the backup, and writes nothing', async () => {
        const first = await obtainBackupKey({
            client,
            session,
            password: PASSWORD,
            newParams: quick,
        });
        const before = patches();
        await expect(
            obtainBackupKey({
                client,
                session: first.session,
                password: 'another-password',
            })
        ).rejects.toMatchObject({ code: 'unreadable' });
        expect(patches()).toBe(before);
    });

    it('writes the missing check of params already there, then tests it next time', async () => {
        const params = quick();
        fake.seed(['users', session.uid, BACKUP_KEY_BRANCH], { params });
        const result = await obtainBackupKey({
            client,
            session,
            password: PASSWORD,
        });
        expect(result.created).toBe(false);
        expect(result.key.equals(await deriveBackupKey(PASSWORD, params))).toBe(
            true
        );
        expect(
            at(
                fake.snapshot(),
                'users',
                session.uid,
                BACKUP_KEY_BRANCH,
                'check'
            )
        ).toEqual(expect.any(Object));
        await expect(
            obtainBackupKey({ client, session, password: 'wrong-one' })
        ).rejects.toMatchObject({ code: 'unreadable' });
    });

    it('takes the params another PC left in Firebase when both made theirs at once', async () => {
        const theirs = quick();
        const theirKey = await deriveBackupKey(PASSWORD, theirs);
        let reads = 0;
        const racing = {
            read: async <T = unknown>(given: FirebaseSession) => {
                reads++;
                const value =
                    reads === 1
                        ? null
                        : { params: theirs, check: keyCheck(theirKey) };
                return { value: value as T | null, session: given };
            },
            update: async (given: FirebaseSession) => given,
        };
        const result = await obtainBackupKey({
            client: racing as unknown as FirebaseRestClient,
            session,
            password: PASSWORD,
            newParams: quick,
        });
        expect(result.created).toBe(false);
        expect(result.key.equals(theirKey)).toBe(true);
    });

    it('rejects with the client error when Firebase cannot be reached', async () => {
        fake.setOffline(true);
        await expect(
            obtainBackupKey({ client, session, password: PASSWORD })
        ).rejects.toMatchObject({ code: 'offline' });
        fake.setOffline(false);
    });
});
