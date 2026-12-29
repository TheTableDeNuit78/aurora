import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
    FirebaseBackupPasswordChange,
    FirebaseBackupState,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { BackupConfigStore } from './backup-config';
import { deriveBackupKey } from './backup-crypto';
import type { BackupKeyParams, SecretBox } from './backup-crypto';
import { FirebaseBackupServiceWithPasswordChange } from './backup-password-change';
import type {
    FirebaseBackupService,
    FirebaseBackupServiceDeps,
} from './backup-service';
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
    position,
    waitFor,
} from './testing/backup-service-fixtures';

/**
 * « Changer le mot de passe » in the app (3R-FIREBASE-CHANGER-MDP), against
 * the fake Firebase (real HTTP on 127.0.0.1), the real settings file in a
 * temporary folder and a base in memory: the refusals, the change and its new
 * key kept, one gesture at a time, the last send first, the app closing during
 * it. Cut from backup-service.spec.ts (max-lines); the shared pieces:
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

    describe('« Changer le mot de passe » (3R-FIREBASE-CHANGER-MDP)', () => {
        const NEW = 'Nouveau-Secret-43';

        /** The key `password` gives with the params now stored in Firebase (users/<uid>/backupKey). */
        const keyInFirebase = async (
            uid: string,
            password: string
        ): Promise<Buffer> => {
            const users = (fake.snapshot() as Record<string, unknown>)[
                'users'
            ] as Record<string, Record<string, { params: BackupKeyParams }>>;
            return deriveBackupKey(password, users[uid]['backupKey'].params);
        };

        it('refuses empty, short or unchanged passwords, and no backup set, before any request', async () => {
            const service = make();
            const signInSpy = jest.spyOn(
                FirebaseRestClient.prototype,
                'signIn'
            );
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: PASSWORD,
                })
            ).toMatchObject({ ok: false, error: 'same-password' });
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: 'abc12',
                })
            ).toMatchObject({ ok: false, error: 'weak-password' });
            expect(
                await service.changePassword({
                    oldPassword: '',
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'missing-fields' });
            // The new one empty: missing-fields, never weak-password (the empty check first).
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: '',
                })
            ).toMatchObject({ ok: false, error: 'missing-fields' });
            // Short and the same: weak-password (the length check before the « same » one).
            expect(
                await service.changePassword({
                    oldPassword: 'abc12',
                    newPassword: 'abc12',
                })
            ).toMatchObject({ ok: false, error: 'weak-password' });
            // No object, or fields that are not text: missing-fields, never a TypeError.
            expect(
                await service.changePassword(
                    undefined as unknown as FirebaseBackupPasswordChange
                )
            ).toMatchObject({ ok: false, error: 'missing-fields' });
            expect(
                await service.changePassword({
                    oldPassword: 42,
                    newPassword: NEW,
                } as unknown as FirebaseBackupPasswordChange)
            ).toMatchObject({ ok: false, error: 'missing-fields' });
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: 42,
                } as unknown as FirebaseBackupPasswordChange)
            ).toMatchObject({ ok: false, error: 'missing-fields' });
            expect(signInSpy).not.toHaveBeenCalled();
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'not-configured' });
            // Exactly 6 characters pass the length check: on to the settings.
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: 'abc123',
                })
            ).toMatchObject({ ok: false, error: 'not-configured' });
            expect(signInSpy).not.toHaveBeenCalled();
            expect(fake.requests).toHaveLength(0);
            expect(clients).toBe(0);
        });

        it('changes it: the new key and session kept, the same settings, the engine back on the new key', async () => {
            const store = new BackupConfigStore({
                filePath: file(),
                box: box(),
            });
            const service = make({ store });
            await signIn(service);
            await ready(service);
            const before = store.read();
            const uid = before.session?.uid ?? '';
            expect(uid).not.toBe('');
            const writes = jest.spyOn(store, 'write');
            const starts = jest.spyOn(service, 'start');
            // `start` returns at once while an engine still runs: a real
            // restart is a new launch.
            const launches = jest.spyOn(
                service as unknown as { launch: () => Promise<void> },
                'launch'
            );

            const answer = await service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            expect(starts).toHaveBeenCalledTimes(1);

            expect(answer).toMatchObject({ ok: true, error: null });
            const newKey = await keyInFirebase(uid, NEW);
            expect(writes).toHaveBeenCalledTimes(1);
            expect(writes).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    key: newKey,
                    settings: before.settings,
                })
            );
            const after = store.read();
            expect(after.settings).toEqual(before.settings);
            expect(after.key?.equals(newKey)).toBe(true);
            expect(after.session?.uid).toBe(uid);
            expect(after.session?.idToken).not.toBe(before.session?.idToken);
            await ready(service);
            // The old engine stopped, a new one launched: the restart.
            expect(launches).toHaveBeenCalledTimes(1);
            expect(service.isRunning()).toBe(true);
            const client = new FirebaseRestClient(fake.config);
            await expect(client.signIn(EMAIL, PASSWORD)).rejects.toMatchObject({
                code: 'wrong-credentials',
            });
            await expect(client.signIn(EMAIL, NEW)).resolves.toMatchObject({
                uid,
            });
            // The passwords: never in the answer, the file or a status.
            const told = JSON.stringify([answer, published]);
            const opened = new BackupConfigStore({
                filePath: file(),
                box: box(),
            }).read();
            expect(opened.session?.uid).toBe(uid);
            expect(opened.key?.equals(newKey)).toBe(true);
            for (const secret of [PASSWORD, NEW]) {
                expect(told).not.toContain(secret);
                expect(readFileSync(file(), 'utf8')).not.toContain(secret);
                expect(JSON.stringify(opened)).not.toContain(secret);
            }
        });

        it('no internet: « offline », nothing written, the engine back on the old key', async () => {
            const store = new BackupConfigStore({
                filePath: file(),
                box: box(),
            });
            const service = make({ store });
            await signIn(service);
            await ready(service);
            const fileBefore = readFileSync(file(), 'utf8');
            const writes = jest.spyOn(store, 'write');
            fake.setOffline(true);
            const answer = await service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            fake.setOffline(false);
            expect(answer).toMatchObject({ ok: false, error: 'offline' });
            expect(writes).not.toHaveBeenCalled();
            expect(readFileSync(file(), 'utf8')).toBe(fileBefore);
            await ready(service);
            await expect(
                new FirebaseRestClient(fake.config).signIn(EMAIL, PASSWORD)
            ).resolves.toBeDefined();
            // Back online, the same change goes through: nothing left busy.
            await expect(
                service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).resolves.toMatchObject({ ok: true, error: null });
            await expect(
                new FirebaseRestClient(fake.config).signIn(EMAIL, NEW)
            ).resolves.toBeDefined();
            await ready(service);
        });

        it('one change at a time: a 2nd click, « Restaurer », « Se connecter », « Se déconnecter » say busy', async () => {
            const service = make();
            await signIn(service);
            await ready(service);
            const cleared = jest.spyOn(BackupConfigStore.prototype, 'clear');
            const signIns = (): number =>
                fake.requests.filter((request) =>
                    request.path.endsWith('accounts:signInWithPassword')
                ).length;
            const signInsBefore = signIns();
            // A margin only: it delays the next request, whichever it is; the answers checked do not depend on it.
            fake.delayNext(300);
            const changing = service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            const again = await service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            expect(again).toMatchObject({ ok: false, error: 'busy' });
            expect((await service.restore()).error).toBe('busy');
            expect((await signIn(service, false)).error).toBe('busy');
            expect((await service.disconnect()).error).toBe('busy');
            await expect(changing).resolves.toMatchObject({ ok: true });
            // The refused gestures changed nothing: one change, one sign-in (its own), nothing cleared, the session still there.
            expect(
                fake.requests.filter((request) =>
                    request.path.endsWith('accounts:update')
                )
            ).toHaveLength(1);
            expect(cleared).not.toHaveBeenCalled();
            expect(signIns() - signInsBefore).toBe(1);
            expect(
                new BackupConfigStore({ filePath: file(), box: box() }).read()
                    .session
            ).not.toBeNull();
            expect((await service.disconnect()).ok).toBe(true);
            expect(cleared).toHaveBeenCalledTimes(1);
        });

        it('a send longer than its wait: « sending », nothing asked of Firebase, the engine goes on', async () => {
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
            const fileBefore = readFileSync(file(), 'utf8');
            const from = fake.requests.length;
            const opened = baseOpened;
            const answer = await service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            expect(answer).toMatchObject({ ok: false, error: 'sending' });
            const asked = fake.requests.slice(from);
            expect(
                asked.some(
                    (request) =>
                        request.path.endsWith('accounts:signInWithPassword') ||
                        request.path.endsWith('accounts:update') ||
                        request.path.includes('backupKey')
                )
            ).toBe(false);
            expect(readFileSync(file(), 'utf8')).toBe(fileBefore);
            expect(service.isRunning()).toBe(true);
            await waitFor(() => base.marks.size === 0, 4000);
            expect(JSON.stringify(fake.snapshot())).toContain('4321');
            expect(baseOpened).toBe(opened);
            // The send over, the change goes through: nothing left busy.
            await expect(
                service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).resolves.toMatchObject({ ok: true, error: null });
        });

        it('the app closing during a change: the close waits for it, the new key kept, nothing starts after', async () => {
            const service = make({ quitLimitMs: 5_000 });
            await signIn(service);
            await ready(service);
            const uid =
                new BackupConfigStore({ filePath: file(), box: box() }).read()
                    .session?.uid ?? '';
            // The change held at its account step: the close comes once it has
            // started (the engine stopped), never during the last send.
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            const real = FirebaseRestClient.prototype.changePassword;
            const held = jest
                .spyOn(FirebaseRestClient.prototype, 'changePassword')
                .mockImplementation(async function (
                    this: FirebaseRestClient,
                    session: FirebaseSession,
                    password: string
                ) {
                    await gate;
                    return real.call(this, session, password);
                });
            let ended = false;
            const changing = service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            void changing.then(() => {
                ended = true;
            });
            await waitFor(() => held.mock.calls.length === 1);
            const opened = baseOpened;
            const closing = service.flushBeforeQuit();
            expect(closing).not.toBeNull();
            release();
            await closing;
            expect(ended).toBe(true);
            await expect(changing).resolves.toMatchObject({
                ok: true,
                error: null,
            });
            expect(held).toHaveBeenCalledTimes(1);
            await new Promise((resolve) => setTimeout(resolve, 100));
            expect(service.isRunning()).toBe(false);
            expect(baseOpened).toBe(opened);
            const kept = new BackupConfigStore({
                filePath: file(),
                box: box(),
            }).read();
            expect(kept.key?.equals(await keyInFirebase(uid, NEW))).toBe(true);
        });

        it('the app closing during a change that never ends: the close waits the limit, no more', async () => {
            const service = make({ quitLimitMs: 200 });
            await signIn(service);
            await ready(service);
            const hung = jest
                .spyOn(FirebaseRestClient.prototype, 'changePassword')
                .mockImplementation(() => new Promise<never>(() => undefined));
            void service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            // The close once the change is really under way (past the last send).
            await waitFor(() => hung.mock.calls.length === 1);
            const stopping = jest.spyOn(service, 'stop');
            const asked = Date.now();
            const closing = service.flushBeforeQuit();
            await new Promise((resolve) => setTimeout(resolve, 100));
            // The change still under way: nothing stopped before its limit.
            expect(stopping).not.toHaveBeenCalled();
            await closing;
            expect(hung).toHaveBeenCalledTimes(1);
            expect(Date.now() - asked).toBeGreaterThanOrEqual(190);
            expect(Date.now() - asked).toBeLessThan(1_500);
            expect(service.isRunning()).toBe(false);
            expect(stopping).toHaveBeenCalledTimes(1);
        });

        it('the app closing during the last send before a change: « busy », nothing asked of Firebase, the old key kept', async () => {
            const service = make({ quitLimitMs: 5_000 });
            await signIn(service);
            await ready(service);
            const uid =
                new BackupConfigStore({ filePath: file(), box: box() }).read()
                    .session?.uid ?? '';
            base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
            // The last send slowed down: the close comes while it is under way.
            fake.delayNext(300);
            const signInSpy = jest.spyOn(
                FirebaseRestClient.prototype,
                'signIn'
            );
            const from = fake.requests.length;
            const changing = service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            const closing = service.flushBeforeQuit();
            expect(closing).not.toBeNull();
            await closing;
            await expect(changing).resolves.toMatchObject({
                ok: false,
                error: 'busy',
            });
            expect(signInSpy).not.toHaveBeenCalled();
            expect(
                fake.requests
                    .slice(from)
                    .some(
                        (request) =>
                            request.path.endsWith(
                                'accounts:signInWithPassword'
                            ) ||
                            request.path.endsWith('accounts:update') ||
                            request.path.includes('backupKey')
                    )
            ).toBe(false);
            // The last send itself went through before the close.
            expect(JSON.stringify(fake.snapshot())).toContain('4321');
            expect(service.isRunning()).toBe(false);
            const kept = new BackupConfigStore({
                filePath: file(),
                box: box(),
            }).read();
            expect(kept.key?.equals(await keyInFirebase(uid, PASSWORD))).toBe(
                true
            );
        });

        it('asked during a « Restaurer », then after the close: « restoring », then « busy », no request', async () => {
            const service = make();
            await signIn(service);
            await ready(service);
            // Holds the next request (the read-back's) 400 ms: the change asked 50 ms later lands during it.
            fake.delayNext(400);
            const first = service.restore();
            await new Promise((resolve) => setTimeout(resolve, 50));
            const during = fake.requests.length;
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'restoring' });
            expect(await first).toMatchObject({ ok: true, error: null });
            expect(
                fake.requests
                    .slice(during)
                    .some((request) => request.path.includes('accounts:'))
            ).toBe(false);
            service.stop();
            const before = fake.requests.length;
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'busy' });
            expect(fake.requests).toHaveLength(before);
        });

        it('the data write cut after the account changed: « password-half », nothing written on this PC; the same change again ends it, the engine ready', async () => {
            const store = new BackupConfigStore({
                filePath: file(),
                box: box(),
            });
            const log = jest.fn();
            const service = make({ store, log });
            await signIn(service);
            await ready(service);
            const fileBefore = readFileSync(file(), 'utf8');
            const writes = jest.spyOn(store, 'write');
            const realChangePassword =
                FirebaseRestClient.prototype.changePassword;
            const changeSpy = jest
                .spyOn(FirebaseRestClient.prototype, 'changePassword')
                .mockImplementation(async function (
                    this: FirebaseRestClient,
                    session,
                    password
                ) {
                    const changed = await realChangePassword.call(
                        this,
                        session,
                        password
                    );
                    // The account changed; the data write right after it: no network.
                    fake.setOffline(true);
                    return changed;
                });
            const answer = await service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            fake.setOffline(false);
            // The account did change: the cut was the data write, not the account.
            await expect(
                new FirebaseRestClient(fake.config).signIn(EMAIL, NEW)
            ).resolves.toBeDefined();
            expect(answer).toMatchObject({ ok: false, error: 'password-half' });
            expect(writes).not.toHaveBeenCalled();
            expect(readFileSync(file(), 'utf8')).toBe(fileBefore);
            expect(log.mock.calls.map((call) => call[0])).not.toContain(
                'the password change failed on this PC'
            );
            changeSpy.mockRestore();
            await waitFor(() => service.status().state !== 'restoring');
            // The same change again: the account already on the new password, it ends the change.
            await expect(
                service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).resolves.toMatchObject({ ok: true, error: null });
            expect(writes).toHaveBeenCalledTimes(1);
            // The new key on this PC: the file did change.
            expect(readFileSync(file(), 'utf8')).not.toBe(fileBefore);
            await ready(service);
        });

        it('the last send of a change fails: the error cleared once the change is done, the engine back', async () => {
            const service = make({
                runner: {
                    intervalMs: 60_000,
                    retryFirstMs: 60_000,
                    retryMaxMs: 60_000,
                    flushLimitMs: 2_000,
                },
            });
            await signIn(service);
            await ready(service);
            base.put('favorite', k(ACCOUNT_ID, 'movie', '101'), {
                type: 'movie',
                xtream_id: 101,
                title: 'Alien',
            });
            const shown = published.length;
            // The last send, at the start of the change, fails: the engine in error.
            fake.failNext(503);
            const answer = await service.changePassword({
                oldPassword: PASSWORD,
                newPassword: NEW,
            });
            expect(
                published
                    .slice(shown)
                    .some((status) => status.lastError !== null)
            ).toBe(true);
            expect(answer).toMatchObject({ ok: true, error: null });
            expect(answer.status.lastError).toBeNull();
            await ready(service);
            expect(service.isRunning()).toBe(true);
        });

        it.each<
            [
                'failed' | 'no-secure-storage',
                string,
                number,
                FirebaseBackupState,
                number,
            ]
        >([
            ['failed', 'local', 0, 'needs-backup-key', 1],
            ['no-secure-storage', 'no-secure-storage', 1, 'off', 0],
        ])(
            'this PC cannot keep the new key (%s): « %s », the file cleared %i time(s), the engine « %s », %i journal line(s); the change done at Firebase, nothing sent on the old key',
            async (written, code, clears, state, notWritten) => {
                const store = new BackupConfigStore({
                    filePath: file(),
                    box: box(),
                });
                const log = jest.fn<void, [string, unknown?]>();
                const service = make({ store, log });
                await signIn(service);
                await ready(service);
                jest.spyOn(store, 'write').mockReturnValue(written);
                const clear = jest.spyOn(store, 'clear');
                const answer = await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                });
                expect(answer).toMatchObject({ ok: false, error: code });
                expect(clear).toHaveBeenCalledTimes(clears);
                expect(
                    log.mock.calls.filter(
                        (call) =>
                            call[0] ===
                            'the new key could not be written on this PC'
                    )
                ).toHaveLength(notWritten);
                // Without a secret, in one line: the line alone, nothing after it.
                expect(
                    log.mock.calls.filter(
                        (call) =>
                            call[0] ===
                            'the new key could not be written on this PC'
                    )
                ).toEqual(
                    notWritten === 1
                        ? [['the new key could not be written on this PC']]
                        : []
                );
                expect(
                    log.mock.calls.filter(
                        (call) =>
                            call[0] === 'the password change failed on this PC'
                    )
                ).toHaveLength(0);
                const client = new FirebaseRestClient(fake.config);
                await expect(client.signIn(EMAIL, NEW)).resolves.toBeDefined();
                // A turn of the engine back on the old key: it writes nothing.
                const dataWrites = (): number =>
                    fake.requests.filter(
                        (request) =>
                            request.path.endsWith('.json') &&
                            request.method !== 'GET'
                    ).length;
                const sent = dataWrites();
                base.put('favorite', k(ACCOUNT_ID, 'movie', '101'), {
                    type: 'movie',
                    xtream_id: 101,
                    title: 'Alien',
                });
                await new Promise((resolve) => setTimeout(resolve, 300));
                await waitFor(() => service.status().state === state);
                await new Promise((resolve) => setTimeout(resolve, 300));
                expect(service.status().state).toBe(state);
                expect(dataWrites()).toBe(sent);
            }
        );

        it('this PC could not keep the new key, the same change again: it ends, the engine ready', async () => {
            const store = new BackupConfigStore({
                filePath: file(),
                box: box(),
            });
            const service = make({ store });
            await signIn(service);
            await ready(service);
            const write = jest
                .spyOn(store, 'write')
                .mockReturnValueOnce('failed');
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'local' });
            await waitFor(() => service.status().state === 'needs-backup-key');
            // The same change again: the account already on the new password, it ends the change.
            await expect(
                service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).resolves.toMatchObject({ ok: true, error: null });
            expect(write).toHaveBeenCalledTimes(2);
            await ready(service);
        });

        it('this PC cannot keep secrets, the same change again: « not-configured », nothing asked; a sign-in with the new password works', async () => {
            const store = new BackupConfigStore({
                filePath: file(),
                box: box(),
            });
            const service = make({ store });
            await signIn(service);
            await ready(service);
            const write = jest
                .spyOn(store, 'write')
                .mockReturnValueOnce('no-secure-storage');
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'no-secure-storage' });
            await waitFor(() => service.status().state === 'off');
            const asked = fake.requests.length;
            // The file cleared: nothing to change with any more.
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'not-configured' });
            expect(fake.requests).toHaveLength(asked);
            write.mockRestore();
            // Firebase is on the new password: signing in again with it works.
            await expect(signIn(service, false, NEW)).resolves.toMatchObject({
                ok: true,
            });
            await ready(service);
        });

        it('a client that cannot change a password: « not-configured », no request, nothing written', async () => {
            const first = make();
            expect((await signIn(first)).ok).toBe(true);
            await ready(first);
            first.stop();
            const fileBefore = readFileSync(file(), 'utf8');
            let made = 0;
            const service = make({
                createClient: (project: FirebaseProjectConfig) => {
                    made++;
                    const real = new FirebaseRestClient({
                        ...project,
                        identityUrl: fake.config.identityUrl,
                        tokenUrl: fake.config.tokenUrl,
                    });
                    return {
                        signIn: real.signIn.bind(real),
                        signUp: real.signUp.bind(real),
                        read: real.read.bind(real),
                        update: real.update.bind(real),
                    };
                },
            });
            const before = fake.requests.length;
            expect(
                await service.changePassword({
                    oldPassword: PASSWORD,
                    newPassword: NEW,
                })
            ).toMatchObject({ ok: false, error: 'not-configured' });
            expect(fake.requests).toHaveLength(before);
            expect(readFileSync(file(), 'utf8')).toBe(fileBefore);
            expect(made).toBe(1);
        });
    });
});
