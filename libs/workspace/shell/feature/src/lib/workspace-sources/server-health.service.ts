import { inject, Injectable, signal } from '@angular/core';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import {
    isXtreamAccountPlaylist,
    PlaylistMeta,
    sourceHealthKey,
    xtreamServerCandidates,
} from '@iptvnator/shared/interfaces';
import { AccountFactsService } from './account-facts.service';
import type { BackupAnswer } from './server-health';

/** A backup that has not answered by then is silent. */
export const BACKUP_ANSWER_TIMEOUT_MS = 10_000;

interface Answers {
    /** The account's address and credentials, and its backups. */
    readonly identity: string;
    readonly backups: readonly BackupAnswer[];
}

function identityOf(account: PlaylistMeta): string {
    return [sourceHealthKey(account), ...(account.backupServerUrls ?? [])].join(
        '\n'
    );
}

/**
 * « Santé des serveurs » (4-19): « Re-tester tout » reads every account again
 * (`AccountFactsService`, whose answer is the principal's) and asks each of
 * its backups one account request of its own — new: until now a backup was
 * only asked once the principal was silent. On demand alone: the page never
 * asks a backup by itself. The answers stay for the session.
 */
@Injectable({ providedIn: 'root' })
export class ServerHealthService {
    private readonly api = inject(XtreamApiService);
    private readonly facts = inject(AccountFactsService);
    private readonly answers = signal<ReadonlyMap<string, Answers>>(new Map());
    private readonly tests = signal(0);

    /** « Test en cours… » */
    readonly testing = () => this.tests() > 0;

    /** Each backup's answer; null until they were asked. */
    answersOf(account: PlaylistMeta): readonly BackupAnswer[] | null {
        const kept = this.answers().get(account._id);
        return kept?.identity === identityOf(account) ? kept.backups : null;
    }

    /** Every account at once: a silent one never holds the others' lines. */
    async test(accounts: readonly PlaylistMeta[]): Promise<void> {
        if (this.testing()) return;
        this.tests.update((count) => count + 1);
        try {
            await Promise.all([
                this.facts.read(accounts, { fresh: true }),
                ...accounts.map((account) => this.askBackups(account)),
            ]);
        } finally {
            this.tests.update((count) => count - 1);
        }
    }

    private async askBackups(account: PlaylistMeta): Promise<void> {
        if (!isXtreamAccountPlaylist(account)) return;
        const urls = xtreamServerCandidates(
            account.serverUrl,
            account.backupServerUrls
        ).slice(1);
        if (urls.length === 0) return;
        const identity = identityOf(account);
        const backups = await Promise.all(
            urls.map(async (url) => ({
                url,
                latencyMs: await this.timeOf(account, url),
            }))
        );
        this.answers.update((map) =>
            new Map(map).set(account._id, { identity, backups })
        );
    }

    /** How long this address took to answer; null: silent, or an error. */
    private async timeOf(
        account: PlaylistMeta & { username: string; password: string },
        serverUrl: string
    ): Promise<number | null> {
        const started = performance.now();
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const silent = new Promise<null>((resolve) => {
            timer = setTimeout(() => {
                controller.abort();
                resolve(null);
            }, BACKUP_ANSWER_TIMEOUT_MS);
        });
        const answer = this.api
            .getAccountInfo(
                {
                    serverUrl,
                    username: account.username,
                    password: account.password,
                    userAgent: account.userAgent?.trim() || undefined,
                },
                { suppressErrorLog: true, signal: controller.signal }
            )
            .then(
                () => Math.max(0, Math.round(performance.now() - started)),
                () => null
            );
        try {
            return await Promise.race([answer, silent]);
        } finally {
            clearTimeout(timer);
        }
    }
}
