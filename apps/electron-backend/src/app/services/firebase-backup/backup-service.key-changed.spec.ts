import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FirebaseBackupAnswer } from '@iptvnator/shared/interfaces';
import { BackupConfigStore } from './backup-config';
import { FirebaseBackupServiceWithPasswordChange } from './backup-password-change';
import type { FirebaseBackupServiceDeps } from './backup-service';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseProjectConfig } from './firebase-rest-client';
import { FirebaseStreamClient } from './firebase-stream-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import {
    startFakeFirebaseStream,
    type FakeFirebaseStream,
} from './testing/fake-firebase-stream';
import {
    k,
    ACCOUNT_ID,
    EMAIL,
    PASSWORD,
    quick,
    quickKey,
    box,
    MemoryBase,
    waitFor,
} from './testing/backup-service-fixtures';

/**
 * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5 (Hugo, 8 Dec 2026 at 14:35: « il dit
 * envoyé alors que c'est pas le même mdp que l'autre pc ducoup j'ai du
 * redémarrer et taper le nouveau mdp »). Two PCs on the same account, the
 * fake Firebase (real HTTP on 127.0.0.1): A changes the password; B, its
 * token still alive and its last read of the key's check under 5 min, adds
 * a favorite. « Envoyer maintenant » on B — and its automatic send — never
 * say « Envoyé »: nothing is written, « Mot de passe à retaper ». B takes
 * the new password without a restart, and its favorite reaches A.
 */

const NEW = 'Nouveau-Secret-43';
const WRONG = 'Mauvais-Secret-44';
const FAVORITE_KEY = k(ACCOUNT_ID, 'movie', '101');
const FAVORITE = { type: 'movie', xtream_id: 101, title: 'Alien' };
/** An account of A, in Firebase: the new password reseals it (heard by B). */
const ACCOUNT: Record<string, unknown> = {
    name: 'Mon IPTV',
    serverUrl: 'http://iptv.example.test',
    username: 'hugo',
    password: 'motdepasse',
};

interface Pc {
    readonly service: FirebaseBackupServiceWithPasswordChange;
    readonly base: MemoryBase;
    /** Where it signs in and writes: the fake, or a relay with streams. */
    readonly project: FirebaseProjectConfig;
}

describe('a password changed on another PC, said on this one (3R-FIREBASE-MDP-CHANGE-ENVOYE-F5)', () => {
    let fake: FakeFirebase;
    let folders: string[];
    let services: FirebaseBackupServiceWithPasswordChange[];
    let relays: FakeFirebaseStream[];

    /** Quiet by default: nothing leaves but « Envoyer maintenant ». */
    const makePc = (
        name: string,
        overrides: Partial<FirebaseBackupServiceDeps> = {},
        project: FirebaseProjectConfig = fake.config
    ): Pc => {
        const folder = mkdtempSync(join(tmpdir(), `aurora-key-${name}-`));
        folders.push(folder);
        const base = new MemoryBase();
        const service = new FirebaseBackupServiceWithPasswordChange({
            store: new BackupConfigStore({
                filePath: join(folder, 'firebase-backup.json'),
                box: box(),
            }),
            // Each PATCH counted here: the clock's (3R-FIREBASE-HORLOGE)
            // has its own essays (backup-runner.clock.spec.ts).
            clockFromFirebase: false,
            createClient: (signedIn: FirebaseProjectConfig) =>
                new FirebaseRestClient({
                    ...signedIn,
                    identityUrl: project.identityUrl,
                    tokenUrl: project.tokenUrl,
                }),
            base: async () => base,
            newParams: quick,
            // What is said and sent is the subject here, not scrypt: real
            // derivations (a worker thread each) made this spec miss jest's
            // 5 s while all of jest was running.
            deriveKey: quickKey,
            newDeviceId: () => `pc-${name}`,
            runner: {
                intervalMs: 60_000,
                retryFirstMs: 60_000,
                retryMaxMs: 60_000,
                flushLimitMs: 4_000,
            },
            watch: { intervalMs: 60_000, settleMs: 60_000 },
            ...overrides,
        });
        services.push(service);
        return { service, base, project };
    };

    const signIn = (
        pc: Pc,
        password: string,
        create = false
    ): Promise<FirebaseBackupAnswer> =>
        pc.service.connect({
            apiKey: pc.project.apiKey,
            databaseUrl: pc.project.databaseUrl,
            email: EMAIL,
            password,
            create,
        });

    const ready = (pc: Pc) =>
        waitFor(() => pc.service.status().state === 'ready');

    /** What reached Firebase's data (never the sign-in's own requests). */
    const writes = (): number =>
        fake.requests.filter(
            (request) =>
                request.method !== 'GET' &&
                !request.path.startsWith('/identitytoolkit') &&
                !request.path.startsWith('/securetoken')
        ).length;

    const checkReads = (): number =>
        fake.requests.filter(
            (request) =>
                request.method === 'GET' && request.path.includes('backupKey')
        ).length;

    const favoriteInFirebase = (): boolean =>
        JSON.stringify(fake.snapshot()).includes('Alien');

    /** A and B signed in on the same backup, both « À jour ». */
    const twoPcs = async (
        bOverrides: Partial<FirebaseBackupServiceDeps> = {}
    ): Promise<{ a: Pc; b: Pc }> => {
        const a = makePc('a');
        const b = makePc('b', bOverrides);
        expect(await signIn(a, PASSWORD, true)).toMatchObject({ ok: true });
        await ready(a);
        expect(await signIn(b, PASSWORD)).toMatchObject({ ok: true });
        await ready(b);
        return { a, b };
    };

    const changeOnA = async (a: Pc): Promise<void> => {
        expect(
            await a.service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            })
        ).toMatchObject({ ok: true, error: null });
        await ready(a);
    };

    beforeEach(async () => {
        fake = await startFakeFirebase();
        folders = [];
        services = [];
        relays = [];
    });

    afterEach(async () => {
        for (const service of services) service.stop();
        for (const relay of relays) await relay.close();
        await fake.close();
        for (const folder of folders)
            rmSync(folder, { recursive: true, force: true });
    });

    it('« Envoyer maintenant » on B: never « Envoyé », « Mot de passe à retaper », nothing written; a wrong password: refused, still to retype; the new one: normal again without a restart, and the favorite reaches A', async () => {
        const { a, b } = await twoPcs();
        await changeOnA(a);
        b.base.put('favorite', FAVORITE_KEY, FAVORITE);
        const writesBefore = writes();

        const sent = await b.service.sendNow();

        expect(sent.ok).toBe(false);
        expect(sent.status.state).not.toBe('ready');
        expect(sent.status.state).toBe('needs-backup-key');
        expect(sent.error).toBe('needs-backup-key');
        expect(b.service.status().state).toBe('needs-backup-key');
        expect(writes()).toBe(writesBefore);
        expect(favoriteInFirebase()).toBe(false);
        expect(b.base.marks.size).toBe(1);

        // A wrong password, then the old one (Firebase took the new one).
        for (const password of [WRONG, PASSWORD]) {
            const refused = await signIn(b, password);
            expect(refused.ok).toBe(false);
            expect(refused.status.state).toBe('needs-backup-key');
        }
        expect(writes()).toBe(writesBefore);

        // The new one, the same service: no restart.
        expect(await signIn(b, NEW)).toMatchObject({ ok: true, error: null });
        await ready(b);
        await waitFor(() => b.base.marks.size === 0);
        expect(b.service.status().state).toBe('ready');
        expect(b.service.status().lastError).toBeNull();
        expect(favoriteInFirebase()).toBe(true);

        // On A: read back, the favorite B added.
        expect(await a.service.restore()).toMatchObject({ ok: true });
        expect(
            a.base.applied.some((items) =>
                items.some(
                    (item) =>
                        item.kind === 'favorite' && item.key === FAVORITE_KEY
                )
            )
        ).toBe(true);
    });

    it('« Envoyer maintenant » on B with nothing queued (it left before): the key read anyway, « Mot de passe à retaper »', async () => {
        const { a, b } = await twoPcs();
        await changeOnA(a);
        const readsBefore = checkReads();
        const writesBefore = writes();

        const sent = await b.service.sendNow();

        expect(sent.ok).toBe(false);
        expect(sent.status.state).toBe('needs-backup-key');
        expect(checkReads()).toBe(readsBefore + 1);
        expect(writes()).toBe(writesBefore);
    });

    it('the automatic send on B says it too: nothing written, « Mot de passe à retaper »', async () => {
        const { a, b } = await twoPcs({
            runner: {
                intervalMs: 20,
                retryFirstMs: 20,
                retryMaxMs: 40,
                flushLimitMs: 2_000,
            },
            watch: { intervalMs: 10, settleMs: 60 },
        });
        await changeOnA(a);
        const writesBefore = writes();

        b.base.put('favorite', FAVORITE_KEY, FAVORITE);
        await waitFor(() => b.service.status().state === 'needs-backup-key');

        expect(writes()).toBe(writesBefore);
        expect(favoriteInFirebase()).toBe(false);
        expect(b.base.marks.size).toBe(1);
    });

    it('B listening: A changes the password, B says « Mot de passe à retaper » by itself — no send, no restart; the new password: ready again', async () => {
        // One relay per PC in front of the fake: B's streams hear A's writes.
        const relayA = await startFakeFirebaseStream(fake);
        const relayB = await startFakeFirebaseStream(fake);
        relays.push(relayA, relayB);
        const runner = {
            intervalMs: 60_000,
            retryFirstMs: 60_000,
            retryMaxMs: 60_000,
            flushLimitMs: 4_000,
            createListenClient: (signedIn: FirebaseProjectConfig) =>
                new FirebaseStreamClient({
                    ...signedIn,
                    identityUrl: relayB.config.identityUrl,
                    tokenUrl: relayB.config.tokenUrl,
                }),
        };
        const a = makePc('a', {}, relayA.config);
        const b = makePc('b', { runner }, relayB.config);
        expect(await signIn(a, PASSWORD, true)).toMatchObject({ ok: true });
        await ready(a);
        expect(await signIn(b, PASSWORD)).toMatchObject({ ok: true });
        await ready(b);
        const step = (name: string, done: () => boolean) =>
            waitFor(done).catch(() => {
                throw new Error(
                    `${name} — B: ${JSON.stringify(b.service.status())}; streams ${relayB.openStreams}, ${relayB.streamPaths.join(' ')}`
                );
            });
        await step('B listening', () => relayB.openStreams > 0);
        // An account of A in Firebase, heard by B: B's streams are open.
        a.base.put('account', ACCOUNT_ID, ACCOUNT);
        expect(await a.service.sendNow()).toMatchObject({ ok: true });
        await step('B heard the account', () =>
            b.base.applied.some((items) =>
                items.some((item) => item.kind === 'account')
            )
        );
        const sendsBefore = b.service.status().lastSuccessAt;

        // A reseals its account with the new key; B hears it.
        await changeOnA(a);
        await step(
            'B says « Mot de passe à retaper »',
            () => b.service.status().state === 'needs-backup-key'
        );

        expect(b.service.status().lastError).toBe('unreadable');
        expect(b.service.status().lastSuccessAt).toBe(sendsBefore);
        expect(
            b.base.applied.filter((items) =>
                items.some((item) => item.kind === 'account')
            )
        ).toHaveLength(1);

        expect(await signIn(b, NEW)).toMatchObject({ ok: true, error: null });
        await ready(b);
        expect(b.service.status().lastError).toBeNull();
    }, 30_000);

    it('the password unchanged: « Envoyer maintenant » sends the favorite, « Envoyé », the key read first', async () => {
        const { b } = await twoPcs();
        b.base.put('favorite', FAVORITE_KEY, FAVORITE);
        const readsBefore = checkReads();

        const sent = await b.service.sendNow();

        expect(sent).toMatchObject({ ok: true, error: null });
        expect(sent.status.state).toBe('ready');
        expect(checkReads()).toBe(readsBefore + 1);
        expect(favoriteInFirebase()).toBe(true);
        expect(b.base.marks.size).toBe(0);
    });
});
