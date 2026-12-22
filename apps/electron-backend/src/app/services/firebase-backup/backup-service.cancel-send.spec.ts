import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FirebaseBackupAnswer } from '@iptvnator/shared/interfaces';
import { BackupConfigStore } from './backup-config';
import { BackupManualSends } from './backup-manual-send';
import { FirebaseBackupRunner } from './backup-runner';
import { FirebaseBackupService } from './backup-service';
import type { FirebaseBackupServiceDeps } from './backup-service';
import { FirebaseRestClient } from './firebase-rest-client';
import type {
    FirebaseProjectConfig,
    FirebaseSession,
} from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import {
    k,
    ACCOUNT_ID,
    EMAIL,
    PASSWORD,
    quick,
    box,
    MemoryBase,
    waitFor,
} from './testing/backup-service-fixtures';

/**
 * 3R-FIREBASE-ANNULER-ENVOI-F5 (Hugo, 8 Dec 2026 at 14:35: « impossible
 * d'annuler pendant l'envoi »): « Annuler » during « Envoyer maintenant »,
 * against the fake Firebase (real HTTP on 127.0.0.1). Firebase's answers
 * are held by the client (`hold`): a request reached Firebase, its answer
 * not back yet — what a slow network does. 600 favorites: two writes of
 * 500 and 100. « Annuler » answers at once, nothing is written after it,
 * the card's state is what it was, and the next send takes the rest.
 */

const FAVORITES = 600;

/** A Firebase client whose answers wait while held. */
class SlowFirebaseClient extends FirebaseRestClient {
    constructor(
        config: FirebaseProjectConfig,
        private readonly held: () => Promise<void> | null,
        private readonly checkHeld: () => Promise<void> | null
    ) {
        super(config);
    }

    override async update(
        session: FirebaseSession,
        base: readonly string[],
        changes: Readonly<Record<string, unknown>>
    ): Promise<FirebaseSession> {
        const answer = await super.update(session, base, changes);
        await this.held();
        return answer;
    }

    override async read<T = unknown>(
        session: FirebaseSession,
        path: readonly string[]
    ): Promise<{ value: T | null; session: FirebaseSession }> {
        const answer = await super.read<T>(session, path);
        if (path.indexOf('backupKey') >= 0) await this.checkHeld();
        return answer;
    }
}

describe('« Annuler » during « Envoyer maintenant » (3R-FIREBASE-ANNULER-ENVOI-F5)', () => {
    let fake: FakeFirebase;
    let folder: string;
    let base: MemoryBase;
    let services: FirebaseBackupService[];
    let writesHeld: Promise<void> | null;
    let checkHeld: Promise<void> | null;
    let releaseWrites: () => void;
    let releaseCheck: () => void;

    const make = (
        overrides: Partial<FirebaseBackupServiceDeps> = {}
    ): FirebaseBackupService => {
        const service = new FirebaseBackupService({
            store: new BackupConfigStore({
                filePath: join(folder, 'firebase-backup.json'),
                box: box(),
            }),
            // Each PATCH counted (and held) here: the clock's
            // (3R-FIREBASE-HORLOGE) has its own essays.
            clockFromFirebase: false,
            createClient: (project: FirebaseProjectConfig) =>
                new SlowFirebaseClient(
                    {
                        ...project,
                        identityUrl: fake.config.identityUrl,
                        tokenUrl: fake.config.tokenUrl,
                    },
                    () => writesHeld,
                    () => checkHeld
                ),
            base: async () => base,
            newParams: quick,
            newDeviceId: () => 'pc-1',
            // Nothing leaves by itself: only « Envoyer maintenant ».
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
        return service;
    };

    const holdWrites = (): void => {
        writesHeld = new Promise<void>((resolve) => {
            releaseWrites = () => {
                writesHeld = null;
                resolve();
            };
        });
    };

    const holdCheck = (): void => {
        checkHeld = new Promise<void>((resolve) => {
            releaseCheck = () => {
                checkHeld = null;
                resolve();
            };
        });
    };

    /** Every write that reached Firebase's data (no sign-in). */
    const writes = (): number =>
        fake.requests.filter(
            (request) =>
                request.method !== 'GET' &&
                !request.path.startsWith('/identitytoolkit') &&
                !request.path.startsWith('/securetoken')
        ).length;

    const inFirebase = (): number =>
        JSON.stringify(fake.snapshot()).split('"title":"Film ').length - 1;

    /** Signed in, « À jour », its first send over: the schedule idle. */
    const started = async (
        overrides: Partial<FirebaseBackupServiceDeps> = {}
    ): Promise<FirebaseBackupService> => {
        const service = make(overrides);
        expect(
            await service.connect({
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email: EMAIL,
                password: PASSWORD,
                create: true,
            })
        ).toMatchObject({ ok: true });
        await waitFor(() => service.status().state === 'ready');
        expect(await service.sendNow()).toMatchObject({ ok: true });
        return service;
    };

    const queueFavorites = (): void => {
        for (let i = 0; i < FAVORITES; i++)
            base.put('favorite', k(ACCOUNT_ID, 'movie', String(i)), {
                type: 'movie',
                xtream_id: i,
                title: `Film ${i}`,
            });
    };

    /** « Envoyer maintenant », held once its first write reached Firebase. */
    const sendHeldInWrite = async (
        service: FirebaseBackupService
    ): Promise<{ sent: Promise<FirebaseBackupAnswer>; written: number }> => {
        queueFavorites();
        holdWrites();
        const before = writes();
        const sent = service.sendNow();
        await waitFor(() => writes() === before + 1);
        expect(service.status().state).toBe('sending');
        return { sent, written: writes() };
    };

    beforeEach(async () => {
        fake = await startFakeFirebase();
        folder = mkdtempSync(join(tmpdir(), 'aurora-firebase-cancel-'));
        base = new MemoryBase();
        services = [];
        writesHeld = null;
        checkHeld = null;
        releaseWrites = () => undefined;
        releaseCheck = () => undefined;
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        releaseWrites();
        releaseCheck();
        for (const service of services) service.stop();
        await fake.close();
        rmSync(folder, { recursive: true, force: true });
    });

    it('during a write: « Annulé » at once, nothing written after it, the state as before, and the next send takes the rest', async () => {
        const service = await started();
        const before = service.status();
        const { sent, written } = await sendHeldInWrite(service);

        expect(service.cancelSend()).toMatchObject({ ok: true, error: null });
        // Answered while Firebase's answer is still held.
        const envoi = await sent;
        expect(envoi).toEqual(
            expect.objectContaining({ ok: false, error: 'cancelled' })
        );
        expect(envoi.status.state).toBe('ready');
        expect(service.status()).toEqual(before);

        releaseWrites();
        // The first write's 500 marks go (written); the 100 others wait.
        await waitFor(() => base.marks.size === FAVORITES - 500);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(writes() - written).toBe(0);
        expect(inFirebase()).toBe(500);
        expect(service.status()).toEqual(before);

        const next = await service.sendNow();
        expect(next).toEqual(expect.objectContaining({ ok: true }));
        expect(next.error).toBeNull();
        expect(base.marks.size).toBe(0);
        expect(inFirebase()).toBe(FAVORITES);
    });

    it('before anything is written (the key being read): nothing written at all, every mark kept', async () => {
        const service = await started();
        queueFavorites();
        holdCheck();
        const before = writes();
        const sent = service.sendNow();
        await waitFor(() => service.status().state === 'sending');

        expect(service.cancelSend()).toMatchObject({ ok: true });
        expect(await sent).toMatchObject({ ok: false, error: 'cancelled' });
        releaseCheck();
        await new Promise((resolve) => setTimeout(resolve, 150));

        expect(writes()).toBe(before);
        expect(base.marks.size).toBe(FAVORITES);
        expect(inFirebase()).toBe(0);
        expect(await service.sendNow()).toMatchObject({ ok: true });
        expect(inFirebase()).toBe(FAVORITES);
    });

    it('at the end (the send over): nothing to stop, « Envoyé » stays', async () => {
        const service = await started();
        queueFavorites();
        expect(await service.sendNow()).toMatchObject({ ok: true });
        const after = service.status();

        expect(service.cancelSend()).toMatchObject({
            ok: false,
            error: 'not-sending',
        });
        expect(service.status()).toEqual(after);
        expect(inFirebase()).toBe(FAVORITES);
    });

    it('twice: one « Annulé », the second stops nothing', async () => {
        const service = await started();
        const { sent, written } = await sendHeldInWrite(service);

        expect(service.cancelSend()).toMatchObject({ ok: true });
        expect(service.cancelSend()).toMatchObject({
            ok: false,
            error: 'not-sending',
        });
        expect(await sent).toMatchObject({ ok: false, error: 'cancelled' });
        releaseWrites();
        await waitFor(() => base.marks.size === FAVORITES - 500);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(writes() - written).toBe(0);
    });

    it('cancelled then sent again at once: the second send waits for the first to end, then takes everything', async () => {
        const service = await started();
        const { sent } = await sendHeldInWrite(service);

        service.cancelSend();
        const again = service.sendNow();
        expect(await sent).toMatchObject({ ok: false, error: 'cancelled' });
        releaseWrites();

        expect(await again).toMatchObject({ ok: true, error: null });
        expect(base.marks.size).toBe(0);
        expect(inFirebase()).toBe(FAVORITES);
        expect(service.status().state).toBe('ready');
    });

    it('the app closed during the send: nothing written after the close, the rest kept in the base', async () => {
        const service = await started({ quitLimitMs: 50 });
        const { sent, written } = await sendHeldInWrite(service);

        await service.flushBeforeQuit();
        expect(service.isStopped()).toBe(true);
        expect(await sent).toMatchObject({ ok: false });
        releaseWrites();
        await new Promise((resolve) => setTimeout(resolve, 150));

        expect(writes() - written).toBe(0);
        expect(base.marks.size).toBeGreaterThanOrEqual(FAVORITES - 500);
    });

    it('the network cut during the send: never « Envoyé », the marks kept; back, the next send takes them', async () => {
        const service = await started();
        const { sent } = await sendHeldInWrite(service);

        fake.setOffline(true);
        releaseWrites();
        const envoi = await sent;
        expect(envoi.ok).toBe(false);
        expect(envoi.error).toBe('offline');
        expect(base.marks.size).toBe(FAVORITES - 500);
        // Nothing runs any more: « Annuler » has nothing to stop.
        expect(service.cancelSend()).toMatchObject({ error: 'not-sending' });

        fake.setOffline(false);
        expect(await service.sendNow()).toMatchObject({ ok: true });
        expect(base.marks.size).toBe(0);
        expect(inFirebase()).toBe(FAVORITES);
    });

    // Stryker of 8 Dec 2026 at 21:29: the click's wait passed and no send
    // goes on — the engine's own last error (sealed: the key to retype),
    // else « not-ready », never « Envoyé ».
    it('the wait passed, nothing sending: the engine error, else « not-ready »', async () => {
        const service = await started();
        jest.spyOn(BackupManualSends.prototype, 'send').mockResolvedValue(null);
        expect(await service.sendNow()).toMatchObject({
            ok: false,
            error: 'not-ready',
        });

        const status = FirebaseBackupRunner.prototype.status;
        jest.spyOn(FirebaseBackupRunner.prototype, 'status').mockImplementation(
            function (this: FirebaseBackupRunner) {
                return { ...status.call(this), lastError: 'unreadable' };
            }
        );
        expect(await service.sendNow()).toMatchObject({
            ok: false,
            error: 'needs-backup-key',
        });
    });
});
