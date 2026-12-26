import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FirebaseBackupStatus } from '@iptvnator/shared/interfaces';
import { NOT_UNDER_AN_ACCOUNT } from './backup-account-reread';
import { BackupConfigStore } from './backup-config';
import type { SecretBox } from './backup-crypto';
import { FirebaseBackupServiceWithPasswordChange } from './backup-password-change';
import { FirebaseBackupRunner } from './backup-runner';
import type {
    BackupBase,
    FirebaseBackupService,
    FirebaseBackupServiceDeps,
} from './backup-service';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseProjectConfig } from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import {
    k,
    ACCOUNT_ID,
    EMAIL,
    PASSWORD,
    quick,
    box,
    MemoryBase,
    position,
    waitFor,
} from './testing/backup-service-fixtures';

/**
 * The backup in the app, against the fake Firebase (real HTTP on
 * 127.0.0.1), the real settings file in a temporary folder and a base in
 * memory: nothing without a backup, one engine, nothing forgotten, the
 * stops, the sign-in and its failures, the password nowhere.
 * The password change: backup-service.password.spec.ts; the shared pieces:
 * testing/backup-service-fixtures.ts.
 */

describe('FirebaseBackupService', () => {
    let fake: FakeFirebase;
    let folder: string;
    let base: MemoryBase;
    let clients: number;
    let baseOpened: number;
    let published: FirebaseBackupStatus[];
    let services: FirebaseBackupService[];

    const file = (): string => join(folder, 'firebase-backup.json');

    const make = (
        overrides: Partial<FirebaseBackupServiceDeps> = {},
        sealing: SecretBox = box()
    ): FirebaseBackupServiceWithPasswordChange => {
        const service = new FirebaseBackupServiceWithPasswordChange({
            store: new BackupConfigStore({ filePath: file(), box: sealing }),
            // Each request counted here: the clock's (3R-FIREBASE-HORLOGE)
            // has its own essays (backup-runner.clock.spec.ts).
            clockFromFirebase: false,
            createClient: (project: FirebaseProjectConfig) => {
                clients++;
                return new FirebaseRestClient({
                    ...project,
                    identityUrl: fake.config.identityUrl,
                    tokenUrl: fake.config.tokenUrl,
                });
            },
            base: async () => {
                baseOpened++;
                return base;
            },
            newParams: quick,
            newDeviceId: () => 'pc-1',
            publish: (status) => published.push(status),
            runner: {
                intervalMs: 20,
                retryFirstMs: 20,
                retryMaxMs: 40,
                flushLimitMs: 2_000,
            },
            watch: { intervalMs: 10, settleMs: 60 },
            ...overrides,
        });
        services.push(service);
        return service;
    };

    const signIn = (
        service: FirebaseBackupService,
        create = true,
        password = PASSWORD
    ) =>
        service.connect({
            apiKey: fake.config.apiKey,
            databaseUrl: fake.config.databaseUrl,
            email: EMAIL,
            password,
            create,
        });

    const ready = (service: FirebaseBackupService) =>
        waitFor(() => service.status().state === 'ready');

    beforeEach(async () => {
        fake = await startFakeFirebase();
        folder = mkdtempSync(join(tmpdir(), 'aurora-firebase-service-'));
        base = new MemoryBase();
        clients = 0;
        baseOpened = 0;
        published = [];
        services = [];
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        for (const service of services) service.stop();
        await fake.close();
        rmSync(folder, { recursive: true, force: true });
    });

    it('without a backup: no engine, no base opened, no client, no request', async () => {
        const service = make();
        await service.start();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(service.isRunning()).toBe(false);
        expect(service.status()).toMatchObject({
            configured: false,
            state: 'off',
            lastError: null,
        });
        expect(clients).toBe(0);
        expect(baseOpened).toBe(0);
        expect(fake.requests).toHaveLength(0);
        expect(service.flushBeforeQuit()).toBeNull();
    });

    it("gives the engine the base's branches not due, for the read-back and the check (C298 b)", async () => {
        const checked: (readonly string[])[] = [];
        base = Object.assign(new MemoryBase(), {
            readBackSkip: () => ['heard'],
            verify: (_places: unknown, skipped: readonly string[]) => {
                checked.push(skipped);
                return 0;
            },
        });
        const service = make();
        await signIn(service);
        await ready(service);
        const gets = (branch: string): number =>
            fake.requests.filter(
                (r) => r.method === 'GET' && r.path.endsWith(`/${branch}.json`)
            ).length;

        expect(gets('heard')).toBe(0);
        expect(gets('accounts')).toBeGreaterThan(0);
        expect(checked.length).toBeGreaterThan(0);
        for (const skipped of checked) expect(skipped).toEqual(['heard']);
    });

    it('gives its engine each catalog saved: an account added has its branches read, nothing else (3R-FIREBASE-RELIRE-COMPTE-NEUF)', async () => {
        let ids = [ACCOUNT_ID];
        const checked: (readonly string[])[] = [];
        base = Object.assign(new MemoryBase(), {
            localAccountIds: () => ids,
            verify: (_places: unknown, skipped: readonly string[]) => {
                checked.push(skipped);
                return 0;
            },
        });
        const gets = (branch: string): number =>
            fake.requests.filter(
                (r) => r.method === 'GET' && r.path.endsWith(`/${branch}.json`)
            ).length;

        // No engine yet: nothing, no request.
        const idle = make();
        idle.catalogImported();
        idle.accountsRemoved();
        expect(fake.requests).toHaveLength(0);

        const service = make();
        await signIn(service);
        await ready(service);
        await waitFor(() => checked.length > 0);
        const startChecks = checked.length;
        const accounts = gets('accounts');
        const heard = gets('heard');

        // Same accounts, or one deleted: nothing is read.
        service.catalogImported();
        ids = [];
        service.accountsRemoved();
        service.catalogImported();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(gets('heard')).toBe(heard);

        ids = [ACCOUNT_ID, 'acc-2'];
        service.catalogImported();
        await waitFor(() => checked.length === startChecks + 1, 3000);

        expect(checked[startChecks]).toEqual(NOT_UNDER_AN_ACCOUNT);
        expect(gets('heard')).toBe(heard + 1);
        expect(gets('accounts')).toBe(accounts);
        expect(service.status().state).toBe('ready');

        // Stopped: nothing more.
        service.stop();
        ids = [ACCOUNT_ID, 'acc-2', 'acc-3'];
        service.catalogImported();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(gets('heard')).toBe(heard + 1);
    });

    it('with a backup: one engine, started once, even when the start is asked twice', async () => {
        await signIn(make());
        services[0].stop();
        const starts = jest.spyOn(FirebaseBackupRunner.prototype, 'start');
        clients = 0;
        baseOpened = 0;
        const service = make();
        const first = service.start();
        const second = service.start();
        expect(second).toBe(first);
        await first;
        await ready(service);
        await service.start();
        expect(starts).toHaveBeenCalledTimes(1);
        expect(baseOpened).toBe(1);
        expect(clients).toBe(1);
        expect(service.status()).toMatchObject({
            configured: true,
            state: 'ready',
            // What the page reloads its open catalogs on.
            lastReadBackAt: expect.any(Number),
        });
    });

    it("the clock on when nothing says otherwise: the engine reads Firebase's time (3R-FIREBASE-HORLOGE)", async () => {
        const service = make({ clockFromFirebase: undefined });
        await signIn(service);
        await ready(service);
        await waitFor(() =>
            fake.requests.some(
                (r) => r.method === 'GET' && r.path.endsWith('/clock/pc-1.json')
            )
        );
    });

    it('a write in the queue reaches Firebase without anyone asking (the watch)', async () => {
        const service = make();
        await signIn(service);
        await ready(service);
        base.put('favorite', k(ACCOUNT_ID, 'movie', '101'), {
            type: 'movie',
            xtream_id: 101,
            title: 'Alien',
        });
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(1234));
        await waitFor(() => {
            const tree = JSON.stringify(fake.snapshot());
            return tree.includes('Alien') && tree.includes('1234');
        });
        await waitFor(() => base.marks.size === 0);
    });

    it('a player stopped: flushNow(), and its last position in Firebase long before the cadence', async () => {
        const service = make({
            runner: { intervalMs: 60_000, retryFirstMs: 20, retryMaxMs: 40 },
        });
        await signIn(service);
        await ready(service);
        const flushes = jest.spyOn(FirebaseBackupRunner.prototype, 'flushNow');
        // A first send: the next one waits for the cadence (60 s here).
        base.put('favorite', k(ACCOUNT_ID, 'movie', '7'), {
            type: 'movie',
            xtream_id: 7,
            title: 'Ran',
        });
        expect((await service.sendNow()).ok).toBe(true);
        // The watch may have seen « Ran » meanwhile and asked one more send:
        // it ends first, else it takes the position along, nothing to flush.
        await Promise.all(flushes.mock.results.map((call) => call.value));
        flushes.mockClear();
        base.put('position', k(ACCOUNT_ID, 'episode', '303'), position(2718));
        await waitFor(
            () => JSON.stringify(fake.snapshot()).includes('2718'),
            3000
        );
        expect(flushes).toHaveBeenCalled();
    });

    it('the quit: the last send, then the engine stopped', async () => {
        const service = make({
            runner: { intervalMs: 60_000, retryFirstMs: 20, retryMaxMs: 40 },
        });
        await signIn(service);
        await ready(service);
        const order: string[] = [];
        const realFlush = FirebaseBackupRunner.prototype.flushNow;
        const realStop = FirebaseBackupRunner.prototype.stop;
        jest.spyOn(
            FirebaseBackupRunner.prototype,
            'flushNow'
        ).mockImplementation(function (this: FirebaseBackupRunner) {
            order.push('flushNow');
            return realFlush.call(this);
        });
        jest.spyOn(FirebaseBackupRunner.prototype, 'stop').mockImplementation(
            function (this: FirebaseBackupRunner) {
                order.push('stop');
                realStop.call(this);
            }
        );
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
        const waiting = service.flushBeforeQuit();
        expect(waiting).not.toBeNull();
        await waiting;
        expect(order).toEqual(['flushNow', 'stop']);
        expect(JSON.stringify(fake.snapshot())).toContain('4321');
        expect(service.isRunning()).toBe(false);
        expect(base.marks.size).toBe(0);
    });

    it('the quit with a Firebase that never answers: the close waits the limit, no more; the queue stays', async () => {
        const service = make({
            quitLimitMs: 200,
            runner: { intervalMs: 60_000, flushLimitMs: 10_000 },
        });
        await signIn(service);
        await ready(service);
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(99));
        fake.delayNext(20_000);
        const began = Date.now();
        await service.flushBeforeQuit();
        expect(Date.now() - began).toBeLessThan(1_500);
        expect(service.isRunning()).toBe(false);
        expect(base.marks.size).toBe(1);
    });

    it('signs in: the file holds the project and the sealed secrets, never the password', async () => {
        const service = make();
        const answer = await signIn(service);
        expect(answer).toMatchObject({ ok: true, error: null });
        const written = readFileSync(file(), 'utf8');
        expect(written).toContain(EMAIL);
        expect(written).not.toContain(PASSWORD);
        expect(written).not.toContain('password');
        const shown = JSON.stringify([answer, service.status(), published]);
        expect(shown).not.toContain(PASSWORD);
        expect(shown).not.toContain('idToken');
        expect(shown).not.toContain('refreshToken');
        const stored = new BackupConfigStore({ filePath: file(), box: box() });
        expect(stored.read().settings).toEqual({
            apiKey: fake.config.apiKey,
            databaseUrl: fake.config.databaseUrl,
            email: EMAIL,
            deviceId: 'pc-1',
        });
        expect(stored.read().key).toHaveLength(32);
    });

    it.each([
        ['a wrong password', { password: 'not-it' }, 'wrong-credentials'],
        ['a wrong web key', { apiKey: 'not-the-key' }, null],
        [
            'an address that is not one',
            { databaseUrl: 'nowhere' },
            'not-configured',
        ],
    ])(
        '%s: its code, and nothing written on this PC',
        async (_name, change, code) => {
            const maker = make();
            await signIn(maker);
            await maker.disconnect();
            const service = make();
            const answer = await service.connect({
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email: EMAIL,
                password: PASSWORD,
                create: false,
                ...change,
            });
            expect(answer.ok).toBe(false);
            if (code !== null) expect(answer.error).toBe(code);
            else expect(answer.error).not.toBeNull();
            expect(existsSync(file())).toBe(false);
            expect(service.isRunning()).toBe(false);
        }
    );

    it('no internet at the sign-in: « offline », nothing written', async () => {
        fake.setOffline(true);
        const service = make();
        const answer = await signIn(service);
        fake.setOffline(false);
        expect(answer).toMatchObject({ ok: false, error: 'offline' });
        expect(existsSync(file())).toBe(false);
    });

    it('Windows cannot seal: « no-secure-storage », and nothing kept', async () => {
        const service = make({}, box('sealed:', false));
        const answer = await signIn(service);
        expect(answer).toMatchObject({
            ok: false,
            error: 'no-secure-storage',
        });
        expect(existsSync(file())).toBe(false);
        expect(service.isRunning()).toBe(false);
    });

    it('a secret Windows no longer opens: « à reconnecter », no engine, no request', async () => {
        await signIn(make());
        // The first engine's read-back done: none of its requests is on its way.
        await ready(services[0]);
        services[0].stop();
        const before = fake.requests.length;
        baseOpened = 0;
        const service = make({}, box('another-session:'));
        await service.start();
        expect(service.status()).toMatchObject({
            configured: false,
            state: 'needs-sign-in',
            email: EMAIL,
        });
        expect(service.isRunning()).toBe(false);
        expect(baseOpened).toBe(0);
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(fake.requests.length).toBe(before);
    });

    it('a 2nd sign-in while one runs: the old engine stopped before a new one, one at a time', async () => {
        const service = make();
        await signIn(service);
        await ready(service);
        const stops = jest.spyOn(FirebaseBackupRunner.prototype, 'stop');
        const starts = jest.spyOn(FirebaseBackupRunner.prototype, 'start');
        const [first, second] = await Promise.all([
            signIn(service, false),
            signIn(service, false),
        ]);
        expect(first.ok).toBe(true);
        expect(second).toMatchObject({ ok: false, error: 'busy' });
        await ready(service);
        expect(stops).toHaveBeenCalledTimes(1);
        expect(starts).toHaveBeenCalledTimes(1);
        // The old engine was stopped before the new one started.
        expect(stops.mock.invocationCallOrder[0]).toBeLessThan(
            starts.mock.invocationCallOrder[0]
        );
    });

    it('« Se déconnecter »: the engine stops, the file goes, the queue stays; a start after runs nothing', async () => {
        const service = make();
        await signIn(service);
        await ready(service);
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(55));
        const answer = await service.disconnect();
        expect(answer.ok).toBe(true);
        expect(answer.status).toMatchObject({
            configured: false,
            state: 'off',
            email: EMAIL,
            apiKey: fake.config.apiKey,
            databaseUrl: fake.config.databaseUrl,
        });
        expect(existsSync(file())).toBe(false);
        expect(base.marks.size).toBe(1);
        expect(service.isRunning()).toBe(false);
        expect((await service.sendNow()).ok).toBe(false);
        await service.start();
        expect(service.isRunning()).toBe(false);
    });

    it('« Restaurer »: a new engine reads Firebase back first; offline, it says so', async () => {
        const service = make();
        await signIn(service);
        await ready(service);
        const reads = (): number =>
            fake.requests.filter((request) => request.method === 'GET').length;
        const before = reads();
        const answer = await service.restore();
        expect(answer).toMatchObject({ ok: true, error: null });
        expect(reads()).toBeGreaterThan(before);
        fake.setOffline(true);
        const offline = await service.restore();
        expect(offline).toMatchObject({ ok: false, error: 'offline' });
        fake.setOffline(false);
        await ready(service);
    });

    // 3R-FIREBASE-ENVOI-BLOQUE (Hugo, 3 Dec 2026 at 15:08: « je fais envoyer
    // mtn il me dit un truc »): a send longer than the wait says it is
    // under way — never « La sauvegarde démarre encore ».
    it('« Envoyer maintenant » during a send longer than its wait: « sending », and the send ends', async () => {
        const service = make({
            runner: {
                intervalMs: 60_000,
                retryFirstMs: 20,
                retryMaxMs: 40,
                flushLimitMs: 100,
            },
        });
        await signIn(service);
        await ready(service);
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
        fake.delayNext(1_000);
        const answer = await service.sendNow();
        expect(answer).toMatchObject({ ok: false, error: 'sending' });
        expect(answer.status.state).toBe('sending');
        await waitFor(() => base.marks.size === 0, 4000);
        expect(JSON.stringify(fake.snapshot())).toContain('4321');
    });

    it('« Envoyer maintenant » before any sign-in: a code, no request', async () => {
        const service = make();
        const answer = await service.sendNow();
        expect(answer).toMatchObject({ ok: false, error: 'not-configured' });
        expect(fake.requests).toHaveLength(0);
    });

    it('empty fields: « missing-fields » before any request', async () => {
        const service = make();
        const answer = await service.connect({
            apiKey: fake.config.apiKey,
            databaseUrl: fake.config.databaseUrl,
            email: '  ',
            password: PASSWORD,
            create: true,
        });
        expect(answer).toMatchObject({ ok: false, error: 'missing-fields' });
        expect(clients).toBe(0);
        expect(fake.requests).toHaveLength(0);
    });

    it('a stop while the base opens: the start that was on its way makes no engine', async () => {
        await signIn(make());
        // The first engine's read-back done: none of its requests is on its way.
        await ready(services[0]);
        services[0].stop();
        let openBase: (() => void) | null = null;
        const service = make({
            base: () =>
                new Promise<BackupBase>((resolve) => {
                    baseOpened++;
                    openBase = () => resolve(base);
                }),
        });
        const starts = jest.spyOn(FirebaseBackupRunner.prototype, 'start');
        const before = fake.requests.length;
        const starting = service.start();
        await waitFor(() => openBase !== null);
        await service.disconnect();
        (openBase as (() => void) | null)?.();
        await starting;
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(starts).not.toHaveBeenCalled();
        expect(service.isRunning()).toBe(false);
        expect(fake.requests.length).toBe(before);
    });

    it('an engine replaced by a new sign-in can no longer write its session in the file', async () => {
        const engines: FirebaseBackupRunner[] = [];
        const realStart = FirebaseBackupRunner.prototype.start;
        jest.spyOn(FirebaseBackupRunner.prototype, 'start').mockImplementation(
            function (this: FirebaseBackupRunner) {
                engines.push(this);
                return realStart.call(this);
            }
        );
        const service = make();
        await signIn(service);
        await ready(service);
        await signIn(service, false);
        await ready(service);
        expect(engines).toHaveLength(2);
        expect(engines[0]).not.toBe(engines[1]);
        const old = engines[0] as unknown as {
            deps: { config: { saveSession(session: unknown): unknown } };
        };
        const stale = {
            uid: 'stale',
            email: EMAIL,
            idToken: 'stale-token',
            refreshToken: 'stale-refresh',
            expiresAt: Date.now() + 3_600_000,
        };
        expect(old.deps.config.saveSession(stale)).toBe('failed');
        const stored = new BackupConfigStore({ filePath: file(), box: box() });
        expect(stored.read().session?.idToken).not.toBe('stale-token');
        expect(stored.read().session).not.toBeNull();
    });

    it('each change of state is published, without a secret', async () => {
        const service = make();
        await signIn(service);
        await ready(service);
        expect(published.map((status) => status.state)).toContain('ready');
        expect(JSON.stringify(published)).not.toContain(PASSWORD);
    });

    /** A backup made and read back once, its engine stopped: the next start of the app. */
    const madeBefore = async (): Promise<void> => {
        await signIn(make());
        await ready(services[0]);
        services[0].stop();
    };

    /** A base that opens only when the test says so. */
    const lateBase = () => {
        const gate: { open: (() => void) | null } = { open: null };
        const opens = (): Promise<BackupBase> =>
            new Promise<BackupBase>((resolve) => {
                gate.open = () => resolve(base);
            });
        return { gate, opens };
    };

    // 3R-FIREBASE-PAS-CONNECTE-AU-DEMARRAGE (Hugo, 6 Dec 2026, his two PCs):
    // « Pas connecté » over « Connecté : <e-mail> » just after the start.
    it('a backup set on this PC, its base not open yet: never « off », the read-back to come, then « ready » pushed', async () => {
        await madeBefore();
        published = [];
        const late = lateBase();
        const service = make({ base: late.opens });
        // Asked before the start (the page opened early), then during it.
        expect(service.status().state).not.toBe('off');
        expect(service.status().configured).toBe(true);
        const starting = service.start();
        await waitFor(() => late.gate.open !== null);
        expect(service.status().state).not.toBe('off');
        expect(service.status().configured).toBe(true);
        expect(service.status().state).toBe('restoring');
        late.gate.open?.();
        await starting;
        await ready(service);
        const pushed = published.map((status) => status.state);
        expect(pushed).toContain('ready');
        expect(pushed).not.toContain('off');
        // Stopped for good (the quit): « off » again.
        service.stop();
        expect(service.status().state).toBe('off');
    });

    it('before any engine: what is missing is said, else the read-back to come; nothing set, « off »', async () => {
        await madeBefore();
        const store = new BackupConfigStore({ filePath: file(), box: box() });
        const full = store.read();
        const shown = () => {
            const status = make().status();
            return { configured: status.configured, state: status.state };
        };
        expect(shown()).toEqual({ configured: true, state: 'restoring' });
        store.write({ ...full, session: null });
        expect(shown()).toEqual({ configured: false, state: 'needs-sign-in' });
        store.write({ ...full, key: null });
        expect(shown()).toEqual({
            configured: false,
            state: 'needs-backup-key',
        });
        store.clear();
        expect(shown()).toEqual({ configured: false, state: 'off' });
        // Only the first service opened the base: a status opens nothing.
        expect(baseOpened).toBe(1);
    });

    // 3R-FIREBASE-CONNEXION-SANS-RELANCE (Hugo, 6 Dec 2026 about 23:22, his
    // capture): signed in over « Mot de passe à retaper (clé de
    // chiffrement) », the card stayed there until a restart.
    it('« Se connecter » over « Mot de passe à retaper », the base slow: the answer and each status pushed say the read-back, then « ready » is pushed', async () => {
        await madeBefore();
        const store = new BackupConfigStore({ filePath: file(), box: box() });
        store.write({ ...store.read(), key: null });
        const late = lateBase();
        const service = make({ base: late.opens });
        await service.start();
        expect(service.status().state).toBe('needs-backup-key');
        published = [];
        const answer = await signIn(service, false);
        expect(answer.ok).toBe(true);
        expect(['restoring', 'ready', 'sending']).toContain(
            answer.status.state
        );
        expect(answer.status.configured).toBe(true);
        await waitFor(() => late.gate.open !== null);
        late.gate.open?.();
        await ready(service);
        const pushed = published;
        expect(pushed.map((s) => s.state)).toContain('ready');
        for (const status of pushed) {
            expect(status.state).not.toBe('needs-backup-key');
            expect(status.state).not.toBe('off');
        }
        // The card shows the last one: « À jour », the fields closed.
        expect(pushed[pushed.length - 1]).toMatchObject({
            configured: true,
            state: 'ready',
        });
    });

    it('signed in, then the engine finds the session gone: « needs-sign-in » is pushed, the card follows', async () => {
        const late = lateBase();
        const service = make({ base: late.opens });
        expect((await signIn(service)).ok).toBe(true);
        // Firebase refused the session meanwhile.
        new BackupConfigStore({ filePath: file(), box: box() }).saveSession(
            null
        );
        await waitFor(() => late.gate.open !== null);
        late.gate.open?.();
        await waitFor(() =>
            published.some((status) => status.state === 'needs-sign-in')
        );
        expect(published[published.length - 1].state).toBe('needs-sign-in');
    });

    // 3R-FIREBASE-RESTAURER-OCCUPE (Hugo, 6 Dec 2026 at 23:51: « Une autre
    // action est en cours, réessaie dans un instant »).
    it('« Restaurer » again while its read-back goes on: the answer says the read-back, one engine only', async () => {
        const service = make();
        await signIn(service);
        await ready(service);
        const starts = jest.spyOn(FirebaseBackupRunner.prototype, 'start');
        fake.delayNext(400);
        const first = service.restore();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const second = await service.restore();
        expect(second.error).not.toBe('busy');
        expect(second).toMatchObject({ ok: false, error: 'restoring' });
        expect(second.status.state).toBe('restoring');
        // « Se connecter » meanwhile: what goes on is said too.
        expect((await signIn(service, false)).error).toBe('restoring');
        expect(await first).toMatchObject({ ok: true, error: null });
        expect(starts).toHaveBeenCalledTimes(1);
    });

    it('« Restaurer » during the read-back of the start: said at once, that read-back goes on', async () => {
        await madeBefore();
        const service = make();
        const starts = jest.spyOn(FirebaseBackupRunner.prototype, 'start');
        fake.delayNext(400);
        const starting = service.start();
        await waitFor(() => service.isRunning());
        const began = Date.now();
        const answer = await service.restore();
        expect(Date.now() - began).toBeLessThan(200);
        expect(answer).toMatchObject({ ok: false, error: 'restoring' });
        await starting;
        await ready(service);
        expect(starts).toHaveBeenCalledTimes(1);
    });

    it('« Restaurer » whose read-back never ends: it answers at the limit, then « Restaurer » runs again', async () => {
        await madeBefore();
        let opens = 0;
        const service = make({
            restoreLimitMs: 150,
            // The first base never opens (that read-back never ends); the next ones do.
            base: () => {
                opens++;
                return opens === 1
                    ? new Promise<BackupBase>(() => undefined)
                    : Promise.resolve(base);
            },
        });
        let lateTimer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<null>((resolve) => {
            lateTimer = setTimeout(() => resolve(null), 1_500);
        });
        const stuck = await Promise.race([service.restore(), late]);
        clearTimeout(lateTimer);
        expect(stuck).not.toBeNull();
        expect(stuck?.error).toBe('restoring');
        expect((await service.restore()).error).not.toBe('busy');
        expect(opens).toBe(2);
        await ready(service);
        expect((await service.restore()).error).not.toBe('busy');
    });

    it('the app closing during a read-back or a sign-in: nothing runs after, nothing throws', async () => {
        const service = make();
        await signIn(service);
        await ready(service);
        fake.delayNext(300);
        const restoring = service.restore();
        await new Promise((resolve) => setTimeout(resolve, 30));
        service.stop();
        await expect(restoring).resolves.toMatchObject({ ok: false });
        expect(service.isRunning()).toBe(false);
        expect(service.status().state).toBe('off');

        const other = make();
        const connecting = signIn(other, false);
        other.stop();
        await expect(connecting).resolves.toBeDefined();
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(other.isRunning()).toBe(false);
        expect(other.status().state).toBe('off');
    });
});
