import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { createHash } from 'node:crypto';
import { newKeyParams } from '../backup-crypto';
import type { BackupKeyParams, SecretBox } from '../backup-crypto';
import type { BackupBase } from '../backup-service';

/**
 * The pieces shared by backup-service.spec.ts and
 * backup-service.password.spec.ts: the account, a sealing box like
 * Windows', the base in memory, a position, and a wait on a check.
 */

export const SEP = String.fromCharCode(0x1f);
export const k = (...parts: string[]): string => parts.join(SEP);
export const ACCOUNT_ID = 'acc-1';
export const EMAIL = 'hugo@example.test';
export const PASSWORD = 'Tres-Secret-42';
export const quick = (): BackupKeyParams => ({ ...newKeyParams(), n: 16384 });

/**
 * The backup key without scrypt, for the specs whose subject is what the
 * service says and sends, not the derivation (backup-crypto.spec.ts proves
 * that one): the same password and salt give the same key, another password
 * another key. Real scrypt starts a worker thread per sign-in; ten of them
 * made a spec miss jest's 5 s while all of jest was running.
 */
export const quickKey = async (
    password: string,
    params: BackupKeyParams
): Promise<Buffer> =>
    createHash('sha256')
        .update(params.salt)
        .update(SEP)
        .update(password)
        .digest();

export const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

/** A sealing box like Windows' (`backup-config.spec.ts`); another head = another Windows session. */
export function box(head = 'sealed:', available = true): SecretBox {
    const mark = Buffer.from(head);
    const flip = (data: Buffer): Buffer =>
        Buffer.from(data.map((byte) => byte ^ 0x5a));
    return {
        isEncryptionAvailable: () => available,
        encryptString: (text) =>
            Buffer.concat([mark, flip(Buffer.from(text, 'utf8'))]),
        decryptString: (data) => {
            if (!data.subarray(0, mark.length).equals(mark))
                throw new Error('Error while decrypting the ciphertext');
            return flip(data.subarray(mark.length)).toString('utf8');
        },
    };
}

/** The base's queue and items, in memory. */
export class MemoryBase implements BackupBase {
    private seq = 0;
    readonly marks = new Map<string, BackupMark>();
    private readonly items = new Map<string, Record<string, unknown>>();
    readonly applied: RemoteBackupItem[][] = [];

    put(kind: BackupKind, key: string, value: Record<string, unknown>): void {
        const id = `${kind}|${key}`;
        this.items.set(id, value);
        this.seq++;
        this.marks.set(id, {
            kind,
            key,
            op: 'put',
            changedAt: 1_000 + this.seq,
            seq: this.seq,
        });
    }

    readMarks(limit: number): BackupMark[] {
        return [...this.marks.values()]
            .sort((a, b) => a.seq - b.seq)
            .slice(0, limit);
    }

    readItem(mark: BackupMark): Record<string, unknown> | null {
        const value = this.items.get(`${mark.kind}|${mark.key}`);
        return value === undefined ? null : { ...value };
    }

    clearMarks(marks: readonly BackupMark[]): void {
        for (const mark of marks) {
            const id = `${mark.kind}|${mark.key}`;
            if (this.marks.get(id)?.seq === mark.seq) this.marks.delete(id);
        }
    }

    localAccountIds(): string[] {
        return [ACCOUNT_ID];
    }

    apply(items: readonly RemoteBackupItem[]): BackupRestoreResult {
        this.applied.push([...items]);
        return { ...NONE, applied: items.length };
    }
}

export function position(seconds: number): Record<string, unknown> {
    return {
        position_seconds: seconds,
        duration_seconds: 7000,
        updated_at: '2026-12-01 12:00:00',
    };
}

export async function waitFor(check: () => boolean, ms = 6000): Promise<void> {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('waitFor: timed out');
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}
