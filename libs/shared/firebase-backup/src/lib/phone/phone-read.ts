/**
 * Hugo's backup read whole on the phone (the mobile app, 4.2; Hugo, 23 Dec
 * 2026 at 03:22: « Je ne veux plus du tout que l'application mobile passe par
 * le PC. Tout doit se gérer directement dans l'application. »): the accounts,
 * the settings, and each account's favourites, history, resumes and hidden
 * categories.
 *
 * It only ever reads: no request here writes in Firebase. Never read here: the
 * titles heard (`heard`, 10 MB: `phone-heard.ts`, on its own) and what is the
 * PC's own (the EPG links).
 *
 * The same rules as the PC's read-back (`backup-restore.ts`): a sealed value
 * must open at its own place and carry the id that place was made from. One
 * difference: the phone's import never deletes anything, so one damaged
 * account is counted and left out, instead of stopping the others. Nothing
 * opened at all is a wrong password: `unreadable`.
 */
import {
    BACKUP_KEY_FIELDS,
    children,
    isRecord,
    placeOf,
    segmentText,
    withoutId,
    type Tree,
} from '../backup-tree';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from '../firebase-rest-client';
import {
    BACKUP_KEY_BRANCH,
    BackupCryptoError,
    storedKeyOf,
    type StoredBackupKey,
} from '../sealed-value';
import {
    derivePhoneKey,
    isRightPhoneKey,
    openOnPhone,
    phoneHashedSegment,
} from './phone-crypto';

export type BackupChildKind = 'favorite' | 'recent' | 'position' | 'category';

/** One place under an account: `value` null, taken off on a PC at `at`. */
export interface BackupChild {
    readonly kind: BackupChildKind;
    readonly type: string;
    readonly id: string;
    /** Epoch ms, the backup's clock. */
    readonly at: number;
    readonly value: Tree | null;
}

export interface PhoneBackupAccount {
    /** Its id on the PC that made it. */
    readonly id: string;
    readonly at: number;
    /** Its columns, as the PC's `readBackupItem` gives them. */
    readonly value: Tree;
    /**
     * An M3U or Stalker list's favourites and channels watched, two JSON
     * texts (`backup-kind-account-lists.ts`); `null`: never kept apart, the
     * account's own `payload` may still hold them; 'damaged': kept apart, but
     * unreadable this time, so nothing is known of them.
     */
    readonly lists: Tree | null | 'damaged';
    readonly children: readonly BackupChild[];
}

export interface PhoneBackupSetting {
    /** Its scope and name (`app.theme`). */
    readonly name: string;
    readonly at: number;
    /** Its value, as a JSON text. */
    readonly json: string;
}

/** The source pinned for a film on a PC (`backup-kind-pin.ts`, 4.34). */
export interface PhoneBackupPin {
    /** Its hashed place: all a deletion says of the film. */
    readonly segment: string;
    readonly at: number;
    /** `null`: taken off on a PC, or pinned there on a list of another kind. */
    readonly pin: {
        readonly matchKey: string;
        /** The account's id on the PC that made it. */
        readonly playlistId: string;
        /** The provider's id of the copy, the same on every device. */
        readonly contentId: number;
    } | null;
}

export interface PhoneBackup {
    /** The key that opened it: the next reading asks for no password. */
    readonly key: CryptoKey;
    readonly accounts: readonly PhoneBackupAccount[];
    /** The accounts a PC deleted: their hashed place, and when. */
    readonly deletedAccounts: ReadonlyMap<string, number>;
    readonly settings: readonly PhoneBackupSetting[];
    readonly pins: readonly PhoneBackupPin[];
    /** The places that could not be read, left out. */
    readonly damaged: number;
}

/** The branches under `users/<uid>` (`backup-sender.ts`, `backup-kinds.ts`). */
export const PHONE_BACKUP_BRANCHES = {
    account: 'accounts',
    setting: 'settings',
    'account-lists': 'account-lists',
    favorite: 'favorites',
    recent: 'recent',
    position: 'positions',
    category: 'categories',
    pin: 'pins',
} as const;

const CHILD_KINDS: readonly BackupChildKind[] = [
    'favorite',
    'recent',
    'position',
    'category',
];

/**
 * `null`: this Firebase account has no backup yet. `opener`: the password, or
 * the key of a reading before; once Hugo changed his password on a PC, that
 * key is `unreadable`.
 */
export async function readPhoneBackup(
    client: Pick<FirebaseRestClient, 'read'>,
    session: FirebaseSession,
    opener: string | CryptoKey
): Promise<PhoneBackup | null> {
    const branch = async (name: string): Promise<unknown> =>
        (await client.read(session, ['users', session.uid, name])).value;
    const stored = storedKeyOf(await branch(BACKUP_KEY_BRANCH));
    if (stored === null) return null;
    // The sign-in took this password already: the branches come while the key
    // is drawn, half a second of work for a phone.
    const [key, accountTree, settingTree, listTree, pinTree, childTrees] =
        await Promise.all([
            provenKey(opener, stored),
            branch(PHONE_BACKUP_BRANCHES.account),
            branch(PHONE_BACKUP_BRANCHES.setting),
            branch(PHONE_BACKUP_BRANCHES['account-lists']),
            branch(PHONE_BACKUP_BRANCHES.pin),
            Promise.all(
                CHILD_KINDS.map((kind) => branch(PHONE_BACKUP_BRANCHES[kind]))
            ),
        ]);

    const count: Count = { opened: 0, refused: 0, damaged: 0 };
    const accounts = await openBranch(
        accountTree,
        PHONE_BACKUP_BRANCHES.account,
        key,
        count
    );
    const settings = await openBranch(
        settingTree,
        PHONE_BACKUP_BRANCHES.setting,
        key,
        count
    );
    const lists = await openBranch(
        listTree,
        PHONE_BACKUP_BRANCHES['account-lists'],
        key,
        count
    );
    if (count.opened === 0 && count.refused > 0)
        throw new BackupCryptoError('unreadable');

    const listOf = new Map(lists.opened.map((item) => [item.segment, item]));
    const listsAt = (segment: string): PhoneBackupAccount['lists'] => {
        if (lists.damaged.has(segment)) return 'damaged';
        return lists.deleted.has(segment)
            ? { favorites: '[]', recently_viewed: '[]' }
            : (listOf.get(segment)?.value ?? null);
    };
    const childrenOf = new Map<string, BackupChild[]>();
    CHILD_KINDS.forEach((kind, i) =>
        readChildren(kind, childTrees[i], childrenOf, count)
    );
    const names: PhoneBackupSetting[] = [];
    for (const { id, at, value } of settings.opened) {
        const json = value['json'];
        if (typeof json === 'string') names.push({ name: id, at, json });
        else count.damaged += 1;
    }
    const pins = await readPins(pinTree, key, count);
    return {
        key,
        accounts: accounts.opened.map(({ segment, id, at, value }) => ({
            id,
            at,
            value,
            lists: listsAt(segment),
            children: childrenOf.get(segment) ?? [],
        })),
        deletedAccounts: accounts.deleted,
        settings: names,
        pins,
        damaged: count.damaged + count.refused,
    };
}

/** The key, tested when the backup says how. */
async function provenKey(
    opener: string | CryptoKey,
    stored: StoredBackupKey
): Promise<CryptoKey> {
    const key =
        typeof opener === 'string'
            ? await derivePhoneKey(opener, stored.params)
            : opener;
    if (
        stored.check !== undefined &&
        !(await isRightPhoneKey(stored.check, key))
    )
        throw new BackupCryptoError('unreadable');
    return key;
}

interface Count {
    opened: number;
    /** Sealed values this key does not open. */
    refused: number;
    /** Places with no date, no value, or another place's id. */
    damaged: number;
}

interface OpenedPlace {
    readonly segment: string;
    readonly id: string;
    readonly at: number;
    readonly value: Tree;
}

/** A sealed branch, `<branch>/<hash of the id>`, opened place by place. */
async function openBranch(
    tree: unknown,
    branch: string,
    key: CryptoKey,
    count: Count
): Promise<{
    opened: OpenedPlace[];
    deleted: Map<string, number>;
    damaged: Set<string>;
}> {
    const opened: OpenedPlace[] = [];
    const deleted = new Map<string, number>();
    const damaged = new Set<string>();
    for (const [segment, raw] of children(tree)) {
        const place = placeOf(raw);
        if (place === null) {
            count.damaged += 1;
            damaged.add(segment);
            continue;
        }
        if (place.deleted) {
            deleted.set(segment, place.at);
            continue;
        }
        let value: unknown;
        try {
            value = await openOnPhone(place.v, key, `${branch}/${segment}`);
        } catch {
            count.refused += 1;
            damaged.add(segment);
            continue;
        }
        count.opened += 1;
        const id = isRecord(value) ? value['id'] : undefined;
        if (
            !isRecord(value) ||
            typeof id !== 'string' ||
            (await phoneHashedSegment(id)) !== segment
        ) {
            count.damaged += 1;
            damaged.add(segment);
            continue;
        }
        opened.push({ segment, id, at: place.at, value: withoutId(value) });
    }
    return { opened, deleted, damaged };
}

async function readPins(
    tree: unknown,
    key: CryptoKey,
    count: Count
): Promise<PhoneBackupPin[]> {
    const { opened, deleted } = await openBranch(
        tree,
        PHONE_BACKUP_BRANCHES.pin,
        key,
        count
    );
    const pins: PhoneBackupPin[] = [...deleted].map(([segment, at]) => ({
        segment,
        at,
        pin: null,
    }));
    for (const { segment, id, at, value } of opened) {
        const playlistId = value['playlist_id'];
        const contentId = value['content_id'];
        if (value['portal_type'] !== 'xtream')
            pins.push({ segment, at, pin: null });
        else if (
            typeof playlistId === 'string' &&
            typeof contentId === 'number' &&
            Number.isSafeInteger(contentId)
        )
            pins.push({
                segment,
                at,
                pin: { matchKey: id, playlistId, contentId },
            });
        else count.damaged += 1;
    }
    return pins;
}

/** A clear branch, `<branch>/<account>/<type>/<id>`, added to each account's. */
function readChildren(
    kind: BackupChildKind,
    tree: unknown,
    childrenOf: Map<string, BackupChild[]>,
    count: Count
): void {
    for (const [segment, byType] of children(tree)) {
        const own = childrenOf.get(segment) ?? [];
        childrenOf.set(segment, own);
        for (const [typeSegment, byId] of children(byType)) {
            for (const [idSegment, raw] of children(byId)) {
                const child = childAt(kind, typeSegment, idSegment, raw);
                if (child === null) count.damaged += 1;
                else own.push(child);
            }
        }
    }
}

/** What `<type>/<id>` holds under an account; `null`: it cannot be read. */
export function childAt(
    kind: BackupChildKind,
    typeSegment: string,
    idSegment: string,
    raw: unknown
): BackupChild | null {
    const [typeField, idField] = BACKUP_KEY_FIELDS[kind];
    const place = placeOf(raw);
    const value = place !== null && isRecord(place.v) ? place.v : null;
    const type = segmentText(typeSegment, value, typeField);
    const id = segmentText(idSegment, value, idField);
    return place === null ||
        (value === null && !place.deleted) ||
        type === null ||
        id === null
        ? null
        : { kind, type, id, at: place.at, value };
}
