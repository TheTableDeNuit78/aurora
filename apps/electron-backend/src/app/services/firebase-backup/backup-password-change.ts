/**
 * 3R-FIREBASE-CHANGER-MDP (Hugo, 6 Dec 2026 at 23:31, choice C373 C):
 * « Changer le mot de passe » of the Firebase backup from the app — never
 * the Firebase console, never a branch erased by hand. The backup's password
 * is the account's: changing it is two things, the account, then each sealed
 * place sealed again with a key drawn from the new one, in one write (all or
 * nothing). The other PCs read the new check before their next sealed send
 * and ask for the new password (`BackupKeyGuard`).
 *
 * Done again with the same two passwords, a change cut anywhere is finished:
 * the account on the old or the new one (`authOld`), the data on the old or
 * the new key (`dataOld`). A refused write puts the old password back when
 * this run moved the account; one found on the new password stays there. One
 * read after seals again a place another PC sealed with the old key just
 * before it saw the new check; its failure is only logged. The passwords are
 * held in memory for the time of the change only: never logged, thrown,
 * written nor given back.
 */
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupPasswordChange,
} from '@iptvnator/shared/interfaces';
import type { BackupSettings } from './backup-config';
import {
    BackupCryptoError,
    deriveBackupKey,
    isRightKey,
    keyCheck,
    newKeyParams,
    openSealed,
    seal,
} from './backup-crypto';
import { BACKUP_KEY_BRANCH, storedKeyOf } from './backup-key';
import { BACKUP_FLUSH_LIMIT_MS } from './backup-runner';
import { BACKUP_BRANCHES, backupBranch, isSealedKind } from './backup-sender';
import { FirebaseBackupService } from './backup-service';
import type { FirebaseBackupServiceDeps } from './backup-service';
import { codeOf, settlesWithin } from './backup-service-state';
import { FirebaseBackupError } from './firebase-rest-client';
import type {
    FirebaseErrorCode,
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

/**
 * The service's `deriveKey`, `newParams` and `log` (a step and the error as
 * is, or a count alone: the app's logger keeps the error's name and code
 * only, firebase-backup.events.ts — never a password nor a content).
 */
export interface BackupPasswordChangeDeps extends Pick<
    FirebaseBackupServiceDeps,
    'deriveKey' | 'newParams' | 'log'
> {
    readonly client: Pick<
        FirebaseRestClient,
        'signIn' | 'read' | 'update' | 'changePassword'
    >;
    readonly email: string;
    readonly oldPassword: string;
    readonly newPassword: string;
}

export interface BackupPasswordChangeResult {
    /** The key drawn from the new password: Firebase's from now on. */
    readonly key: Buffer;
    /** The session of the new password (Firebase cuts the others). */
    readonly session: FirebaseSession;
}

/** Cut midway, a request may have passed: the same two passwords again end it. */
export class BackupPasswordHalfError extends Error {
    readonly code = 'password-half';

    constructor() {
        super('Firebase backup: password-half');
        this.name = 'BackupPasswordHalfError';
    }
}

/**
 * The refusal before any request (`missing-fields`, `weak-password`,
 * `same-password`); `null` when both can go.
 */
function passwordChangeRefusal(
    oldPassword: string,
    newPassword: string
): string | null {
    if (!oldPassword || !newPassword) return 'missing-fields';
    // Firebase's own minimum (`WEAK_PASSWORD`).
    if (newPassword.length < 6) return 'weak-password';
    if (newPassword === oldPassword) return 'same-password';
    return null;
}

/** A client that can change the password (optional in the service's). */
function canChangePassword(
    client: Partial<Pick<FirebaseRestClient, 'changePassword'>>
): client is Pick<FirebaseRestClient, 'changePassword'> {
    return typeof client.changePassword === 'function';
}

/** No answer, or one that says nothing: the request may have passed. */
const CUT_CODES: readonly FirebaseErrorCode[] = [
    'offline',
    'timeout',
    'server',
    'bad-response',
];

/** Firebase said « no »: nothing changed (a 4xx is always a « no »). */
function refused(error: unknown): boolean {
    if (!(error instanceof FirebaseBackupError)) return false;
    const status = error.status;
    if (status !== undefined && status >= 400 && status < 500) return true;
    return CUT_CODES.indexOf(error.code) < 0;
}

interface Run {
    readonly deps: BackupPasswordChangeDeps;
    /** `users/<uid>`. */
    readonly base: readonly string[];
    /** The latest session, renewed or not by each request. */
    session: FirebaseSession;
}

interface LivePlace {
    /** `<branch>/<segment>`: where it lives, and what it is sealed for. */
    readonly place: string;
    readonly v: unknown;
    /** `at` and `by` as read: another PC's write changes them. */
    readonly mark: string;
}

/**
 * Each sealed kind's branch (`isSealedKind`): `accounts`, then each `sealed`
 * module's.
 */
function sealedBranches(): string[] {
    const kinds = Object.keys(BACKUP_BRANCHES);
    for (const module of BACKUP_KIND_MODULES) kinds.push(module.kind);
    const branches: string[] = [];
    for (const kind of kinds) {
        const branch = backupBranch(kind);
        if (
            isSealedKind(kind) &&
            branch !== undefined &&
            branches.indexOf(branch) < 0
        )
            branches.push(branch);
    }
    return branches;
}

/**
 * The places of a branch that hold a value and a date: a deleted one counts
 * as none, even with a `v` left; one without its date is not read, as the
 * restore.
 */
function livePlaces(branch: string, tree: unknown): LivePlace[] {
    const out: LivePlace[] = [];
    if (typeof tree !== 'object' || tree === null) return out;
    const children = tree as Record<string, unknown>;
    for (const segment of Object.keys(children)) {
        const raw = children[segment];
        if (typeof raw !== 'object' || raw === null) continue;
        const place = raw as Record<string, unknown>;
        const at = place['at'];
        // As the restore (backup-restore.ts): a place without its date is not read.
        if (typeof at !== 'number' || !Number.isFinite(at)) continue;
        const v = place['v'];
        if (place['deleted'] === true || v === undefined || v === null)
            continue;
        out.push({
            place: `${branch}/${segment}`,
            v,
            mark: JSON.stringify([at, place['by']]),
        });
    }
    return out;
}

/**
 * Each live place of the sealed branches, as Firebase holds them now (the
 * branches read together).
 */
async function readLive(run: Run): Promise<LivePlace[]> {
    const session = run.session;
    const branches = sealedBranches();
    const replies = await Promise.all(
        branches.map((branch) =>
            run.deps.client.read(session, [...run.base, branch])
        )
    );
    const out: LivePlace[] = [];
    replies.forEach((reply, i) => {
        run.session = reply.session;
        for (const live of livePlaces(branches[i], reply.value)) out.push(live);
    });
    return out;
}

/**
 * (1) In with the old password; refused, with the new one — the account is
 * already on it (a change cut, or reset in the console). Both refused:
 * `wrong-credentials`.
 */
async function enter(
    deps: BackupPasswordChangeDeps
): Promise<{ session: FirebaseSession; authOld: boolean }> {
    try {
        const session = await deps.client.signIn(deps.email, deps.oldPassword);
        return { session, authOld: true };
    } catch (error) {
        const wrong =
            error instanceof FirebaseBackupError &&
            error.code === 'wrong-credentials';
        if (!wrong) throw error;
    }
    const session = await deps.client.signIn(deps.email, deps.newPassword);
    return { session, authOld: false };
}

/**
 * (3) Each live sealed place opened with the old key and sealed with the new
 * one at the same place; only its `v` (never `at`, `by`, a deleted place, one
 * without its date or a branch in clear), with its mark as read, for (6) to
 * count a place another PC rewrote before (5). One the old key does not open:
 * `unreadable`, nothing sealed blind. Nothing written here.
 */
async function resealed(
    run: Run,
    oldKey: Buffer,
    key: Buffer
): Promise<{ after: Record<string, unknown>; marks: Record<string, string> }> {
    const after: Record<string, unknown> = {};
    const marks: Record<string, string> = {};
    for (const { place, v, mark } of await readLive(run)) {
        after[`${place}/v`] = seal(openSealed(v, oldKey, place), key, place);
        marks[place] = mark;
    }
    return { after, marks };
}

/** `accounts:update`'s session; one naming another account is a cut. */
async function changedSession(
    run: Run,
    password: string
): Promise<FirebaseSession> {
    const changed = await run.deps.client.changePassword(run.session, password);
    if (changed.uid !== run.session.uid)
        throw new FirebaseBackupError('bad-response', 200);
    return changed;
}

/** (4) The account's password; a cut (it may have passed): half done. */
async function accountTo(run: Run, password: string): Promise<void> {
    try {
        run.session = await changedSession(run, password);
    } catch (error) {
        if (refused(error)) throw error;
        run.deps.log?.(
            'the backup password change was cut at the account',
            error
        );
        throw new BackupPasswordHalfError();
    }
}

/**
 * (5) The one write. Refused: the old password put back when it was
 * changed (the old key still opens everything), the error given; refused
 * again, or cut: half done.
 */
async function writeData(
    run: Run,
    after: Record<string, unknown>,
    authOld: boolean
): Promise<void> {
    try {
        run.session = await run.deps.client.update(
            run.session,
            run.base,
            after
        );
    } catch (error) {
        if (!refused(error)) {
            run.deps.log?.(
                'the backup password change was cut at the data write',
                error
            );
            throw new BackupPasswordHalfError();
        }
        if (authOld) await putBack(run);
        throw error;
    }
}

/** The account back on the old password; any failure: half done. */
async function putBack(run: Run): Promise<void> {
    try {
        run.session = await changedSession(run, run.deps.oldPassword);
    } catch (error) {
        run.deps.log?.('the old backup password could not be put back', error);
        throw new BackupPasswordHalfError();
    }
}

/**
 * (6) Read again: a place still sealed with the old key is sealed again,
 * one another PC wrote after (3) that (5) did not write, or that it wrote
 * again after (5). One read in (3) that it wrote again before (5) was
 * overwritten by (5), a PATCH without condition: only counted in the
 * journal (reading again after (4) would add a half-done case, a cut
 * read). Never throws.
 */
async function sealLate(
    run: Run,
    oldKey: Buffer,
    key: Buffer,
    marks: Readonly<Record<string, string>>
): Promise<void> {
    let late: number | null = null;
    try {
        const again: Record<string, unknown> = {};
        let overwritten = 0;
        const places = await readLive(run);
        late = 0;
        for (const { place, v, mark } of places) {
            let value: unknown;
            try {
                value = openSealed(v, oldKey, place);
            } catch {
                if (marks[place] !== undefined && marks[place] !== mark)
                    overwritten += 1;
                continue;
            }
            again[`${place}/v`] = seal(value, key, place);
            late += 1;
        }
        if (overwritten > 0)
            run.deps.log?.(
                `places another PC wrote during the backup password change, overwritten: ${overwritten}`
            );
        if (late > 0)
            run.session = await run.deps.client.update(
                run.session,
                run.base,
                again
            );
    } catch (error) {
        run.deps.log?.(
            late === null
                ? 'the read after the backup password change failed'
                : `the late places (${late}) could not be sealed again after the backup password change`,
            error
        );
    }
}

/**
 * The backup's password changed from `oldPassword` to `newPassword`: the
 * account, then everything sealed again. Throws the client's
 * `FirebaseBackupError`, `BackupCryptoError` (`unreadable`, `bad-params`)
 * or `BackupPasswordHalfError`; any other error of the client, or of the key
 * derivation (`scryptInWorker`, backup-crypto.ts: a plain `Error` when its
 * worker fails, stops or gives a wrong length), as is, always before
 * anything changed.
 */
export async function changeBackupPassword(
    deps: BackupPasswordChangeDeps
): Promise<BackupPasswordChangeResult> {
    const derive = deps.deriveKey ?? deriveBackupKey;
    const entered = await enter(deps);
    const run: Run = {
        deps,
        base: ['users', entered.session.uid],
        session: entered.session,
    };
    // (2) Which password Firebase's key comes from.
    const read = await deps.client.read(run.session, [
        ...run.base,
        BACKUP_KEY_BRANCH,
    ]);
    run.session = read.session;
    const stored = storedKeyOf(read.value);
    if (stored === null || stored.check === undefined)
        throw new BackupCryptoError('unreadable');
    const oldKey = await derive(deps.oldPassword, stored.params);
    if (!isRightKey(stored.check, oldKey)) {
        // The data already on the new password: the account only, if need be.
        // A place sealed late with the old key during a cut stays so (its old
        // params are gone): the other PC's start check sends it again.
        const key = await derive(deps.newPassword, stored.params);
        if (!isRightKey(stored.check, key))
            throw new BackupCryptoError('unreadable');
        if (entered.authOld) await accountTo(run, deps.newPassword);
        return { key, session: run.session };
    }
    const params = (deps.newParams ?? newKeyParams)();
    const key = await derive(deps.newPassword, params);
    const { after, marks } = await resealed(run, oldKey, key);
    after[`${BACKUP_KEY_BRANCH}/params`] = params;
    after[`${BACKUP_KEY_BRANCH}/check`] = keyCheck(key);
    // The account before the data: a password Firebase refuses changes nothing.
    if (entered.authOld) await accountTo(run, deps.newPassword);
    await writeData(run, after, entered.authOld);
    await sealLate(run, oldKey, key, marks);
    return { key, session: run.session };
}

/**
 * The app's backup service, with « Changer le mot de passe » on the model of
 * `connect`. Here rather than in `backup-service.ts`, full (400 lines).
 */
export class FirebaseBackupServiceWithPasswordChange extends FirebaseBackupService {
    /** The password change under way: the app's close waits for it. */
    private changing: Promise<FirebaseBackupAnswer> | null = null;

    /**
     * The account and everything sealed over to the new password, the new
     * key and session kept, the settings the same (`deviceId` too).
     */
    async changePassword(
        input: FirebaseBackupPasswordChange
    ): Promise<FirebaseBackupAnswer> {
        const oldPassword =
            typeof input?.oldPassword === 'string' ? input.oldPassword : '';
        const newPassword =
            typeof input?.newPassword === 'string' ? input.newPassword : '';
        const refusal = passwordChangeRefusal(oldPassword, newPassword);
        if (refusal !== null) return this.answer(refusal);
        if (this.busy !== null || this.stopped)
            return this.answer(this.busyCode());
        this.refreshKnown();
        const settings = this.known.settings;
        if (settings === null) return this.answer('not-configured');
        const client = this.deps.createClient({
            apiKey: settings.apiKey,
            databaseUrl: settings.databaseUrl,
        });
        if (!canChangePassword(client)) return this.answer('not-configured');
        this.busy = 'password';
        const changing = this.passwordJob(settings, {
            client,
            email: settings.email,
            oldPassword,
            newPassword,
            deriveKey: this.deps.deriveKey,
            newParams: this.deps.newParams,
            log: this.deps.log,
        });
        this.changing = changing;
        try {
            return await changing;
        } finally {
            this.busy = null;
            this.changing = null;
        }
    }

    /**
     * A password change under way ends first, its key kept, bounded as the
     * last send; one still waiting for the last send asks nothing of Firebase
     * (`busy`, changeAndKeep). Nothing starts after it.
     */
    override flushBeforeQuit(
        after: Promise<void> | null = null
    ): Promise<void> | null {
        const changing = this.changing;
        if (changing === null) return super.flushBeforeQuit(after);
        this.stopped = true;
        const limit = this.deps.quitLimitMs ?? BACKUP_FLUSH_LIMIT_MS;
        return settlesWithin(changing, limit).then(() => this.stop());
    }

    /** The engine back after it, on the new key or, failed, the old one. */
    private async passwordJob(
        settings: BackupSettings,
        change: BackupPasswordChangeDeps
    ): Promise<FirebaseBackupAnswer> {
        let code: string | null;
        try {
            code = await this.changeAndKeep(settings, change);
        } catch (error) {
            code =
                error instanceof BackupPasswordHalfError
                    ? error.code
                    : codeOf(error);
            if (code === 'local')
                this.deps.log?.('the password change failed on this PC', error);
        }
        this.refreshKnown();
        void this.start();
        return this.answer(code);
    }

    /**
     * The last send first; the app closing during it (`busy`), or a send
     * still under way (`sending`): nothing asked of Firebase. The closing
     * first: whatever send the schedule started next, the answer is the same.
     */
    private async changeAndKeep(
        settings: BackupSettings,
        change: BackupPasswordChangeDeps
    ): Promise<string | null> {
        const runner = this.runner;
        if (runner !== null) await runner.flushNow();
        // The app closing during the last send: nothing asked of Firebase.
        if (this.stopped) return 'busy';
        if (runner?.status().state === 'sending') return 'sending';
        this.stopEngine(false);
        const { key, session } = await changeBackupPassword(change);
        const written = this.deps.store.write({ settings, session, key });
        if (written === 'saved') {
            this.lastError = null;
            return null;
        }
        if (written === 'no-secure-storage') this.deps.store.clear();
        if (written === 'failed')
            this.deps.log?.('the new key could not be written on this PC');
        return written === 'failed' ? 'local' : 'no-secure-storage';
    }
}
