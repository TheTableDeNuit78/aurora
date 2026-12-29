/**
 * 3R-FIREBASE-RELIRE-COMPTE-NEUF (Hugo, 3 Dec 2026 at 23:19): the start's
 * read-back ran 35 s before his account was added, and took nothing back
 * for it. An account added while the app runs (by hand, or brought back)
 * now has the branches kept under an account read again as soon as a
 * catalog is saved: titles heard, favorites, recents, positions, each
 * module of the `account` shape — never the others, and never a read when
 * no account came.
 *
 * The accounts read are those `restoreBackup` tied its items to (its one
 * call to `localAccountIds`, just before `apply`): one that came during the
 * requests is tied by them. One read at a time: a signal during a
 * read-back (the start's included) is looked at after it. One that failed
 * changes nothing: the next signal, or the next start
 * (`backupKindsNotDue`), reads again.
 */
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import type { BackupRestoreResult } from '@iptvnator/shared/database';
import { restoreBackup } from './backup-restore';
import type {
    BackupRestoreDeps,
    BackupRestoreErrorCode,
} from './backup-restore';
import type { BackupRemotePlaces } from './backup-verify';

/**
 * The branches the read-back of an account added leaves: those not kept
 * under an account (the other side of `CHILD_KINDS`, `backup-restore.ts`).
 */
export const NOT_UNDER_AN_ACCOUNT: readonly string[] = ['account'].concat(
    BACKUP_KIND_MODULES.filter((module) => module.shape !== 'account').map(
        (module) => module.kind
    )
);

/** What a stopped engine's read-back applies: nothing. */
export const NOTHING_APPLIED: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

export interface BackupReadBack {
    readonly error: BackupRestoreErrorCode | null;
    /** Every readable place, for the check; `null` on an error. */
    readonly places: BackupRemotePlaces | null;
    /** The accounts its items were tied to; `null` when never asked. */
    readonly accounts: readonly string[] | null;
    /** The items `apply` left waiting (a title not in its catalog yet). */
    readonly waiting: number;
    /** The kinds checked already (`heardApart`): not for `verify`, nor their date. */
    readonly checked?: readonly string[];
}

/** A read-back that could not even start. */
export const NOT_READ: BackupReadBack = {
    error: 'local',
    places: null,
    accounts: null,
    waiting: 0,
};

/** `restoreBackup`'s, the engine's client and key maybe not made yet. */
export type ReadBackDeps = Omit<
    BackupRestoreDeps,
    'client' | 'key' | 'onLocalError' | 'onPlaces'
> & {
    readonly client: BackupRestoreDeps['client'] | null;
    readonly key: Buffer | null;
    /** Stopped once the read was on its way: nothing is written. */
    readonly stopped: () => boolean;
    /** The app's log: never a token, a key or a password. */
    readonly log: (message: string, error?: unknown) => void;
};

/** `restoreBackup`, never throwing: what it read, tied and applied. */
export async function readBackOnce(
    deps: ReadBackDeps
): Promise<BackupReadBack> {
    const { client, key, stopped, log, ...rest } = deps;
    if (client === null || key === null) return NOT_READ;
    let places: BackupRemotePlaces | null = null;
    let accounts: readonly string[] | null = null;
    let waiting = 0;
    let checked: readonly string[] = [];
    const heardApart = rest.heardApart;
    try {
        const outcome = await restoreBackup({
            ...rest,
            client,
            key,
            localAccountIds: () => {
                accounts = rest.localAccountIds();
                return accounts;
            },
            // « Se déconnecter », the app closing: nothing is written.
            apply: (items) => {
                const applied = stopped() ? NOTHING_APPLIED : rest.apply(items);
                waiting = applied.waiting;
                return applied;
            },
            heardApart:
                heardApart === undefined
                    ? undefined
                    : async (json, ties) => {
                          if (stopped()) return { ...NOTHING_APPLIED, read: 0 };
                          const reply = await heardApart(json, ties);
                          checked = ['heard'];
                          return reply;
                      },
            onLocalError: (failure) =>
                log('the read-back failed on this PC', failure),
            onPlaces: (read) => {
                places = read;
            },
        });
        return { error: outcome.error, places, accounts, waiting, checked };
    } catch (failure) {
        log('the read-back failed', failure);
        return NOT_READ;
    }
}

export interface AccountRereadDeps {
    /**
     * The engine's state (`BackupRunnerState`): `ready` reads, `restoring`
     * waits for its end, any other drops the signal; `off` once stopped.
     */
    readonly state: () => string;
    readonly localAccountIds: () => readonly string[];
    /** One read-back of every branch but these. */
    readonly readBack: (skipped: readonly string[]) => Promise<BackupReadBack>;
    /** After one that worked: the check (the date of `heard`), the success. */
    readonly took: (
        places: BackupRemotePlaces | null,
        skipped: readonly string[]
    ) => void;
    readonly log: (message: string, error?: unknown) => void;
}

export class AccountRereads {
    private readonly deps: AccountRereadDeps;
    /** Tied by the last read-back that worked; `null`: none worked yet. */
    private known: Set<string> | null = null;
    /** Tied once while items still waited for their catalog: once more. */
    private again = new Set<string>();
    /** The read on its way, settled either way; `null`: none. */
    private reading: Promise<void> | null = null;
    private pending = false;
    /** Sends on their way, or waiting for a read to end. */
    private sends = 0;

    constructor(deps: AccountRereadDeps) {
        this.deps = deps;
    }

    /** The start's read-back worked: the accounts it tied are read. */
    tookAll(accounts: readonly string[] | null): void {
        if (accounts !== null) this.settle(accounts, null, 0);
    }

    /** The engine ready, or a send ended: a signal kept meanwhile, now. */
    resume(): void {
        if (this.pending) void this.check();
    }

    /** An account deleted: forgotten, so one brought back with its id is new. */
    removed(): void {
        const known = this.known;
        const here = known === null ? null : this.ids();
        if (known === null || here === null) return;
        this.known = new Set(here.filter((id) => known.has(id)));
    }

    /**
     * A catalog saved: an account no read-back tied yet (or tied once while
     * its items waited) has its branches read; none, nothing is asked.
     */
    async check(): Promise<void> {
        const state = this.deps.state();
        if (state === 'restoring' || this.reading !== null || this.sends > 0) {
            this.pending = true;
            return;
        }
        this.pending = false;
        const known = this.known;
        if (state !== 'ready' || known === null) return;
        const here = this.ids();
        if (here === null) return;
        if (!here.some((id) => !known.has(id) || this.again.has(id))) return;
        // Set before the read starts; settled however it ends.
        let settle: () => void = () => undefined;
        this.reading = new Promise<void>((resolve) => {
            settle = () => resolve();
        });
        try {
            await this.read(known);
        } finally {
            this.reading = null;
            settle();
        }
        if (this.pending) await this.check();
    }

    /**
     * Correctif du croisement (4 Dec 2026): a send never crosses a read of
     * an account added. The read's `apply` keeps the PC's own only while its
     * mark waits; a send that wrote it meanwhile cleared that mark, and the
     * older value the read had in hand came back (a position, a recent, a
     * favorite). So a send waits for a read on its way — never a failure:
     * the schedule sees a send running, its result is the real one — and no
     * read starts until the send ended: a signal meanwhile is looked at then.
     */
    async aroundSend<T>(send: () => Promise<T>): Promise<T> {
        this.sends++;
        try {
            while (this.reading !== null) await this.reading;
            return await send();
        } finally {
            this.sends--;
            if (this.sends === 0) this.resume();
        }
    }

    private async read(before: ReadonlySet<string>): Promise<void> {
        const read = await this.deps.readBack(NOT_UNDER_AN_ACCOUNT);
        // Stopped while it was on its way: nothing was applied, nothing noted.
        if (this.deps.state() === 'off') return;
        if (read.error !== null || read.accounts === null) {
            this.deps.log(
                `the branches of an account added could not be read (${String(read.error)})`
            );
            return;
        }
        this.deps.took(
            read.places,
            NOT_UNDER_AN_ACCOUNT.concat(read.checked ?? [])
        );
        this.settle(read.accounts, before, read.waiting);
    }

    /**
     * These accounts tied, those deleted since left out. Tied for the first
     * time while items waited (its films saved, not yet its series): read
     * once more at the next signal, then never again.
     */
    private settle(
        accounts: readonly string[],
        before: ReadonlySet<string> | null,
        waiting: number
    ): void {
        const here = this.ids() ?? accounts;
        const tied = accounts.filter((id) => here.indexOf(id) >= 0);
        this.known = new Set(tied);
        this.again = new Set(
            before === null || waiting === 0
                ? []
                : tied.filter((id) => !before.has(id))
        );
    }

    private ids(): readonly string[] | null {
        try {
            return this.deps.localAccountIds();
        } catch (error) {
            this.deps.log('the accounts of this PC could not be read', error);
            return null;
        }
    }
}
