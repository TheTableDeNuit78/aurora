import { createHash } from 'node:crypto';
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import {
    isRightKey,
    keyCheck,
    newKeyParams,
    openSealed,
    seal,
} from './backup-crypto';
import type { BackupKeyParams } from './backup-crypto';
import { changeBackupPassword } from './backup-password-change';
import {
    accountSegment,
    backupPathSegment,
    type BackupPlace,
} from './backup-sender';
import { FirebaseBackupError } from './firebase-rest-client';
import type {
    FirebaseErrorCode,
    FirebaseSession,
} from './firebase-rest-client';

/**
 * 3R-FIREBASE-CHANGER-MDP (Hugo, 6 Dec 2026 at 23:31): the backup's password
 * changed from the app — the account, then everything sealed again with the
 * new key, in one write; then the read after seals again a place another PC
 * sealed meanwhile with the old key. A client of `jest.fn` over a tree in
 * memory: the order of the requests, each failure, and what the journal gets.
 */

type Tree = Record<string, unknown>;

const EMAIL = 'hugo@example.test';
const OLD = 'Ancien-Secret-41';
const NEW = 'Nouveau-Secret-42';
const UID = 'u-1';
/** Each live sealed place of the backup (`<branch>/<segment>`). */
const LIVE = [
    'account-lists/%hA1',
    'accounts/acc-1',
    'accounts/acc-2',
    'epg-links/%hE1',
    'heard-links/%hL1',
    'pins/%hP1',
    'settings/%hS1',
];
/** The key, accounts, then each sealed module: the read after comes next. */
const READS_BEFORE_AFTER =
    2 + BACKUP_KIND_MODULES.filter((m) => m.shape === 'sealed').length;

/** A quick stand-in for scrypt: the same password and params, the same key. */
const derive = async (
    password: string,
    params: BackupKeyParams
): Promise<Buffer> =>
    createHash('sha256')
        .update(
            `${password}|${params.v}|${params.salt}|${params.n}|${params.r}|${params.p}`
        )
        .digest();

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function nodeAt(tree: unknown, path: readonly string[]): unknown {
    let node = tree;
    for (const part of path) {
        if (typeof node !== 'object' || node === null) return null;
        node = (node as Tree)[part] ?? null;
    }
    return node;
}

function setAt(tree: Tree, path: readonly string[], value: unknown): void {
    let node = tree;
    for (const part of path.slice(0, -1)) {
        if (typeof node[part] !== 'object' || node[part] === null)
            node[part] = {};
        node = node[part] as Tree;
    }
    node[path[path.length - 1]] = value;
}

/** What a PC sends: the value sealed at its place, its date, its PC. */
const sealedPlace = (
    value: unknown,
    key: Buffer,
    place: string
): BackupPlace => ({
    v: seal(value, key, place),
    at: 1_000,
    by: 'pc-a',
});

/**
 * `users/<uid>` of a backup sealed with `key`: live, deleted (one with a `v`
 * left) and clear places.
 */
function backupOf(key: Buffer, params: BackupKeyParams): Tree {
    const tree: Tree = { backupKey: { params, check: keyCheck(key) } };
    LIVE.forEach((place, index) =>
        setAt(
            tree,
            place.split('/'),
            sealedPlace({ id: place, n: index }, key, place)
        )
    );
    const deletedPlace: BackupPlace = { at: 2_000, by: 'pc-a', deleted: true };
    setAt(tree, ['accounts', 'DELETED'], deletedPlace);
    // A trace with a `v` left (none is written today): never sealed again.
    const stalePlace: BackupPlace = {
        v: seal({ gone: true }, key, 'accounts/STALE'),
        at: 2_000,
        by: 'pc-a',
        deleted: true,
    };
    setAt(tree, ['accounts', 'STALE'], stalePlace);
    const clearPlace: BackupPlace = {
        v: { title: 'En clair' },
        at: 2_001,
        by: 'pc-a',
    };
    setAt(
        tree,
        ['favorites', accountSegment('acc-1'), 'live', backupPathSegment('1')],
        clearPlace
    );
    return tree;
}

interface World {
    tree: Tree;
    /** The account's password in Firebase. */
    password: string;
}

function fakeClient(world: World) {
    let issued = 0;
    const session = (): FirebaseSession => {
        issued += 1;
        return {
            uid: UID,
            email: EMAIL,
            idToken: `id-${issued}`,
            refreshToken: `refresh-${issued}`,
            expiresAt: Date.now() + 3_600_000,
        };
    };
    const own = (path: readonly string[]): void => {
        if (path[0] !== 'users' || path[1] !== UID)
            throw new FirebaseBackupError('denied', 401);
    };
    return {
        signIn: jest.fn<Promise<FirebaseSession>, [string, string]>(
            async (email, password) => {
                if (email !== EMAIL || password !== world.password)
                    throw new FirebaseBackupError('wrong-credentials', 400);
                return session();
            }
        ),
        changePassword: jest.fn<
            Promise<FirebaseSession>,
            [FirebaseSession, string]
        >(async (_session, password) => {
            world.password = password;
            return session();
        }),
        // `as never`: the real `read<T>` is generic; never fits any `T | null`.
        read: jest.fn(
            async (current: FirebaseSession, path: readonly string[]) => {
                own(path);
                return {
                    value: clone(nodeAt(world.tree, path.slice(2))) as never,
                    session: current,
                };
            }
        ),
        update: jest.fn<
            Promise<FirebaseSession>,
            [
                FirebaseSession,
                readonly string[],
                Readonly<Record<string, unknown>>,
            ]
        >(async (current, base, changes) => {
            own(base);
            for (const path of Object.keys(changes))
                setAt(
                    world.tree,
                    [...base.slice(2), ...path.split('/')],
                    clone(changes[path])
                );
            return current;
        }),
    };
}

describe('changeBackupPassword (3R-FIREBASE-CHANGER-MDP)', () => {
    let params: BackupKeyParams;
    let oldKey: Buffer;
    let world: World;
    let before: Tree;
    let client: ReturnType<typeof fakeClient>;
    let log: jest.Mock<void, [string, unknown?]>;
    /** Every key the change derived, old and new, in order. */
    let derived: Buffer[];

    /**
     * The five cuts (CUT_CODES and an error of this PC): never a refusal. Each
     * row builds its error inside the test (C441 A: built at load, the error
     * class runs outside any test and Stryker cannot tie it to one).
     */
    const CUTS: Array<[string, () => unknown]> = [
        ['offline', () => new FirebaseBackupError('offline')],
        ['timeout', () => new FirebaseBackupError('timeout')],
        ['server', () => new FirebaseBackupError('server', 503)],
        ['bad-response', () => new FirebaseBackupError('bad-response', 200)],
        ['an error of this PC', () => new TypeError('fetch failed')],
    ];

    const run = (oldPassword = OLD, newPassword = NEW) =>
        changeBackupPassword({
            client,
            email: EMAIL,
            oldPassword,
            newPassword,
            deriveKey: async (password: string, keyParams: BackupKeyParams) => {
                const key = await derive(password, keyParams);
                derived.push(key);
                return key;
            },
            log,
        });

    const updates = (call = 0): Readonly<Record<string, unknown>> =>
        client.update.mock.calls[call][2];

    const placeIn = (tree: Tree, place: string): { v: unknown } =>
        nodeAt(tree, place.split('/')) as { v: unknown };

    /** Every read of `branch` fails with `error`, the others as before. */
    const failRead = (branch: string, error: unknown): void => {
        const real = client.read.getMockImplementation();
        client.read.mockImplementation(async (current, path) => {
            if (path[2] === branch) throw error;
            return (real as NonNullable<typeof real>)(current, path);
        });
    };

    /** Each read hands on a renewed session: `<idToken>+<branch>`. */
    const renewOnRead = (): void => {
        const real = client.read.getMockImplementation();
        const read = real as NonNullable<typeof real>;
        client.read.mockImplementation(async (current, path) => {
            const reply = await read(current, path);
            const idToken = `${current.idToken}+${path[2]}`;
            return { ...reply, session: { ...reply.session, idToken } };
        });
    };

    /** The reads of the change pass, the read after fails; its count and the way back. */
    const failTheReadAfter = (): {
        reads: () => number;
        restore: () => void;
    } => {
        const real = client.read.getMockImplementation();
        const read = real as NonNullable<typeof real>;
        let reads = 0;
        client.read.mockImplementation(async (current, path) => {
            reads += 1;
            if (reads > READS_BEFORE_AFTER)
                throw new FirebaseBackupError('offline');
            return read(current, path);
        });
        return {
            reads: () => reads,
            restore: () => client.read.mockImplementation(read),
        };
    };

    /** An error of this realm or of Node's (jest runs each spec in a vm). */
    const isError = (value: unknown): value is Error & { cause?: unknown } =>
        value instanceof Error ||
        Object.prototype.toString.call(value) === '[object Error]';

    /** For `JSON.stringify`: an error unfolded, name, message, stack and cause. */
    const expand = (_key: string, value: unknown): unknown =>
        isError(value)
            ? {
                  ...value,
                  name: value.name,
                  message: value.message,
                  stack: value.stack,
                  cause: value.cause,
              }
            : value;

    /** All the journal holds, an error's name, message and stack included. */
    const journal = (): string => JSON.stringify(log.mock.calls, expand);

    beforeEach(async () => {
        params = newKeyParams();
        oldKey = await derive(OLD, params);
        world = { tree: backupOf(oldKey, params), password: OLD };
        before = clone(world.tree);
        client = fakeClient(world);
        log = jest.fn<void, [string, unknown?]>();
        derived = [];
    });

    it('seals each live sealed place again at its place with the new key, in one write, the account changed before', async () => {
        const result = await run();

        expect(client.update).toHaveBeenCalledTimes(1);
        expect(client.changePassword.mock.invocationCallOrder[0]).toBeLessThan(
            client.update.mock.invocationCallOrder[0]
        );
        expect(client.changePassword).toHaveBeenCalledWith(
            expect.anything(),
            NEW
        );
        expect(client.update.mock.calls[0][1]).toEqual(['users', UID]);
        expect(client.update.mock.calls[0][0]).toEqual(
            await client.changePassword.mock.results[0].value
        );
        const written = updates();
        for (const P of LIVE)
            expect(openSealed(written[`${P}/v`], result.key, P)).toEqual(
                openSealed(placeIn(before, P).v, oldKey, P)
            );
        expect(
            Object.keys(written)
                .filter((k) => k.endsWith('/v'))
                .sort()
        ).toEqual(LIVE.map((P) => `${P}/v`).sort());
        expect(isRightKey(written['backupKey/check'], result.key)).toBe(true);
        expect(
            Object.keys(written).filter(
                (k) => !k.startsWith('backupKey/') && !k.endsWith('/v')
            )
        ).toEqual([]);
        expect(
            Object.keys(written)
                .filter((k) => k.startsWith('backupKey/'))
                .sort()
        ).toEqual(['backupKey/check', 'backupKey/params']);
        expect(
            Object.keys(written).some(
                (k) =>
                    k.startsWith('favorites/') ||
                    k.startsWith('accounts/DELETED/') ||
                    k.startsWith('accounts/STALE/')
            )
        ).toBe(false);
        const newParams = written['backupKey/params'] as BackupKeyParams;
        expect(newParams.salt).not.toBe(params.salt);
        expect(result.key.equals(await derive(NEW, newParams))).toBe(true);
        expect(world.password).toBe(NEW);
        expect(client.signIn).toHaveBeenCalledTimes(1);
        expect(client.signIn).toHaveBeenCalledWith(EMAIL, OLD);
        // The session kept is the last one Firebase gave; the fakes of the
        // write and of the reads hand it back as is.
        expect(result.session).toEqual(
            await client.changePassword.mock.results[0].value
        );
        // No one wrote meanwhile: no alert in the journal.
        expect(log).not.toHaveBeenCalled();
        const branches = client.read.mock.calls
            .slice(0, READS_BEFORE_AFTER)
            .map(([, path]) => path[2]);
        expect(branches[0]).toBe('backupKey');
        expect(branches[1]).toBe('accounts');
        expect(branches.slice(2).sort()).toEqual([
            'account-lists',
            'epg-links',
            'heard-links',
            'pins',
            'settings',
        ]);
        const all = client.read.mock.calls.map(([, path]) => path[2]);
        for (const clear of [
            'favorites',
            'categories',
            'heard',
            'recent',
            'positions',
        ])
            expect(all).not.toContain(clear);
    });

    it('the write hands on its renewed session: the read after starts from it, the change returns it', async () => {
        const real = client.update.getMockImplementation();
        client.update.mockImplementationOnce(async (current, base, changes) => {
            await (real as NonNullable<typeof real>)(current, base, changes);
            return { ...current, idToken: `${current.idToken}+written` };
        });

        const result = await run();

        const changed: FirebaseSession =
            await client.changePassword.mock.results[0].value;
        const written: FirebaseSession = {
            ...changed,
            idToken: `${changed.idToken}+written`,
        };
        const readAfter = client.read.mock.calls.slice(READS_BEFORE_AFTER);
        expect(readAfter).toHaveLength(READS_BEFORE_AFTER - 1); // the branches again
        for (const [given] of readAfter) expect(given).toEqual(written);
        expect(result.session).toEqual(written);
    });

    it('a wrong old password: « wrong-credentials », nothing asked to change', async () => {
        await expect(run('Pas-Le-Bon-7', NEW)).rejects.toMatchObject({
            code: 'wrong-credentials',
        });
        expect(client.update).not.toHaveBeenCalled();
        expect(client.changePassword).not.toHaveBeenCalled();
        expect(client.signIn).toHaveBeenCalledTimes(2);
        expect(client.signIn).toHaveBeenNthCalledWith(1, EMAIL, 'Pas-Le-Bon-7');
        expect(client.signIn).toHaveBeenLastCalledWith(EMAIL, NEW);
        expect(log).not.toHaveBeenCalled();
    });

    it.each<[string, string, () => void]>([
        [
            'no network at the sign-in',
            'offline',
            () => {
                client.signIn.mockRejectedValueOnce(
                    new FirebaseBackupError('offline')
                );
            },
        ],
        [
            'no network at the second sign-in',
            'offline',
            () => {
                client.signIn
                    .mockRejectedValueOnce(
                        new FirebaseBackupError('wrong-credentials', 400)
                    )
                    .mockRejectedValueOnce(new FirebaseBackupError('offline'));
            },
        ],
        [
            'no network for the key',
            'offline',
            () => {
                failRead('backupKey', new FirebaseBackupError('offline'));
            },
        ],
        [
            'no key in Firebase',
            'unreadable',
            () => {
                delete world.tree['backupKey'];
            },
        ],
        [
            'a key without its check',
            'unreadable',
            () => {
                world.tree['backupKey'] = { params };
            },
        ],
        [
            'a key no password opens',
            'unreadable',
            () => {
                world.tree['backupKey'] = {
                    params,
                    check: keyCheck(Buffer.alloc(32, 9)),
                };
            },
        ],
        [
            'a sealed branch refused',
            'denied',
            () => {
                failRead('pins', new FirebaseBackupError('denied', 401));
            },
        ],
    ])(
        'a refusal before anything changes (%s): « %s », nothing written',
        async (_what, code, arrange) => {
            arrange();
            await expect(run()).rejects.toMatchObject({ code });
            expect(client.update).not.toHaveBeenCalled();
            expect(client.changePassword).not.toHaveBeenCalled();
            expect(world.password).toBe(OLD);
            expect(log).not.toHaveBeenCalled();
        }
    );

    it('a key without its check: « unreadable » before any key is derived', async () => {
        world.tree['backupKey'] = { params };
        const deriveKey = jest.fn<Promise<Buffer>, [string, BackupKeyParams]>(
            derive
        );
        await expect(
            changeBackupPassword({
                client,
                email: EMAIL,
                oldPassword: OLD,
                newPassword: NEW,
                deriveKey,
                log,
            })
        ).rejects.toMatchObject({ code: 'unreadable' });
        expect(deriveKey).not.toHaveBeenCalled();
        expect(client.update).not.toHaveBeenCalled();
        expect(client.changePassword).not.toHaveBeenCalled();
        expect(log).not.toHaveBeenCalled();
    });

    it('a sealed place the old key does not open: « unreadable », nothing written', async () => {
        const place = 'accounts/acc-3';
        setAt(
            world.tree,
            place.split('/'),
            sealedPlace({ id: 'acc-3' }, Buffer.alloc(32, 7), place)
        );
        await expect(run()).rejects.toMatchObject({ code: 'unreadable' });
        expect(client.update).not.toHaveBeenCalled();
        expect(client.changePassword).not.toHaveBeenCalled();
        expect(log).not.toHaveBeenCalled();
    });

    /** Each refusal code, with a 4xx and without any status (`CUT_CODES` decides then). */
    const REFUSALS: Array<[FirebaseErrorCode, number | undefined]> = [];
    for (const code of [
        'weak-password',
        'too-many-attempts',
        'denied',
        'signed-out',
        'wrong-credentials',
        'not-configured',
        'sign-in-disabled',
        'quota',
        'email-exists',
    ] as FirebaseErrorCode[]) {
        REFUSALS.push([code, 400]);
        REFUSALS.push([code, undefined]);
    }

    it.each<[FirebaseErrorCode, number | undefined]>(REFUSALS)(
        'Firebase refuses the new password (%s, HTTP %s): that error, nothing written',
        async (code, status) => {
            const error = new FirebaseBackupError(code, status);
            client.changePassword.mockRejectedValueOnce(error);
            const failed = run();
            await expect(failed).rejects.toBe(error);
            await expect(failed).rejects.toMatchObject({ code });
            expect(client.changePassword).toHaveBeenCalledTimes(1);
            expect(client.update).not.toHaveBeenCalled();
            expect(world.password).toBe(OLD);
            expect(log).not.toHaveBeenCalled();
        }
    );

    it.each<[string, () => unknown]>(CUTS)(
        'the account change cut (%s): « password-half », no data written',
        async (_what, cut) => {
            const error = cut();
            client.changePassword.mockRejectedValueOnce(error);
            await expect(run()).rejects.toMatchObject({
                code: 'password-half',
            });
            expect(client.update).not.toHaveBeenCalled();
            expect(client.changePassword).toHaveBeenCalledTimes(1);
            expect(log).toHaveBeenCalledTimes(1);
            expect(log).toHaveBeenCalledWith(
                'the backup password change was cut at the account',
                error
            );
        }
    );

    it('the account change answered for another account: « password-half », that session never kept, no data written', async () => {
        const real = client.changePassword.getMockImplementation();
        client.changePassword.mockImplementationOnce(
            async (current, password) => ({
                ...(await (real as NonNullable<typeof real>)(
                    current,
                    password
                )),
                uid: 'u-other',
            })
        );
        await expect(run()).rejects.toMatchObject({ code: 'password-half' });
        expect(client.changePassword).toHaveBeenCalledTimes(1);
        expect(client.update).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toBe(
            'the backup password change was cut at the account'
        );
        expect(log.mock.calls[0][1]).toBeInstanceOf(FirebaseBackupError);
        expect(log.mock.calls[0][1]).toMatchObject({
            code: 'bad-response',
            status: 200,
        });
    });

    it('the account change refused with a word the app does not know (a 4xx): that error, nothing written', async () => {
        const refusal = new FirebaseBackupError('bad-response', 400);
        client.changePassword.mockRejectedValueOnce(refusal);
        await expect(run()).rejects.toBe(refusal);
        expect(client.changePassword).toHaveBeenCalledTimes(1);
        expect(client.update).not.toHaveBeenCalled();
        expect(world.password).toBe(OLD);
        expect(log).not.toHaveBeenCalled();
    });

    // A cut code (`bad-response`): only the status decides, at its four bounds.
    it.each<[number, 'refused' | 'cut']>([
        [399, 'cut'],
        [400, 'refused'],
        [499, 'refused'],
        [500, 'cut'],
    ])(
        'the account change failing with HTTP %s: %s',
        async (status, outcome) => {
            const error = new FirebaseBackupError('bad-response', status);
            client.changePassword.mockRejectedValueOnce(error);
            const failed = run();
            if (outcome === 'refused') await expect(failed).rejects.toBe(error);
            else
                await expect(failed).rejects.toMatchObject({
                    code: 'password-half',
                });
            expect(client.changePassword).toHaveBeenCalledTimes(1);
            expect(client.update).not.toHaveBeenCalled();
            expect(world.password).toBe(OLD);
        }
    );

    it.each<[FirebaseErrorCode, number | undefined]>([
        ['denied', 401],
        ['quota', 429],
        ['signed-out', 400],
        ['bad-response', 400],
        ['signed-out', undefined],
        ['not-configured', undefined],
    ])(
        'the data refused (%s, HTTP %s): the old password put back, the error given',
        async (code, status) => {
            const refusal = new FirebaseBackupError(code, status);
            client.update.mockRejectedValueOnce(refusal);
            const failed = run();
            await expect(failed).rejects.toBe(refusal);
            await expect(failed).rejects.toMatchObject({ code });
            expect(client.changePassword).toHaveBeenCalledTimes(2);
            expect(client.changePassword).toHaveBeenLastCalledWith(
                expect.anything(),
                OLD
            );
            const changed = await client.changePassword.mock.results[0].value;
            expect(client.update.mock.calls[0][0]).toEqual(changed);
            expect(client.changePassword.mock.calls[1][0]).toEqual(changed);
            expect(world.password).toBe(OLD);
            expect(world.tree).toEqual(before);
            expect(log).not.toHaveBeenCalled();
        }
    );

    it('the data refused, then the old password refused too: « password-half »', async () => {
        client.update.mockRejectedValueOnce(
            new FirebaseBackupError('denied', 401)
        );
        const real = client.changePassword.getMockImplementation();
        client.changePassword
            .mockImplementationOnce(real as NonNullable<typeof real>)
            .mockRejectedValueOnce(
                new FirebaseBackupError('too-many-attempts', 400)
            );
        await expect(run()).rejects.toMatchObject({ code: 'password-half' });
        expect(client.changePassword).toHaveBeenCalledTimes(2);
        expect(client.changePassword).toHaveBeenLastCalledWith(
            expect.anything(),
            OLD
        );
        expect(world.password).toBe(NEW);
        expect(world.tree).toEqual(before);
    });

    it.each<[string, () => unknown]>(CUTS)(
        'the data refused, then putting the old password back cut (%s): « password-half »',
        async (_what, cut) => {
            const error = cut();
            client.update.mockRejectedValueOnce(
                new FirebaseBackupError('denied', 401)
            );
            const real = client.changePassword.getMockImplementation();
            client.changePassword
                .mockImplementationOnce(real as NonNullable<typeof real>)
                .mockRejectedValueOnce(error);
            await expect(run()).rejects.toMatchObject({
                code: 'password-half',
            });
            expect(client.changePassword).toHaveBeenCalledTimes(2);
            expect(client.changePassword).toHaveBeenLastCalledWith(
                expect.anything(),
                OLD
            );
            expect(world.password).toBe(NEW);
            expect(world.tree).toEqual(before);
            expect(log).toHaveBeenCalledTimes(1);
            expect(log).toHaveBeenCalledWith(
                'the old backup password could not be put back',
                error
            );
        }
    );

    it('putting the old password back answered for another account: « password-half »', async () => {
        client.update.mockRejectedValueOnce(
            new FirebaseBackupError('denied', 401)
        );
        const real = client.changePassword.getMockImplementation();
        const change = real as NonNullable<typeof real>;
        client.changePassword
            .mockImplementationOnce(change)
            .mockImplementationOnce(async (current, password) => ({
                ...(await change(current, password)),
                uid: 'u-other',
            }));
        await expect(run()).rejects.toMatchObject({ code: 'password-half' });
        expect(client.changePassword).toHaveBeenCalledTimes(2);
        expect(client.changePassword).toHaveBeenLastCalledWith(
            expect.anything(),
            OLD
        );
        expect(world.tree).toEqual(before);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            'the old backup password could not be put back',
            expect.objectContaining({ code: 'bad-response', status: 200 })
        );
        expect(log.mock.calls[0][1]).toBeInstanceOf(FirebaseBackupError);
    });

    it('the account already new, the data refused: the error, the account left on the new password', async () => {
        world.password = NEW;
        const refusal = new FirebaseBackupError('denied', 401);
        client.update.mockRejectedValueOnce(refusal);
        const failed = run();
        await expect(failed).rejects.toBe(refusal);
        await expect(failed).rejects.toMatchObject({ code: 'denied' });
        expect(client.changePassword).not.toHaveBeenCalled();
        expect(world.password).toBe(NEW);
        expect(world.tree).toEqual(before);
        expect(log).not.toHaveBeenCalled();
    });

    it.each<[string, () => unknown]>(CUTS)(
        'the data write cut (%s): « password-half », the account left on the new password',
        async (_what, cut) => {
            const error = cut();
            client.update.mockRejectedValueOnce(error);
            await expect(run()).rejects.toMatchObject({
                code: 'password-half',
            });
            expect(client.changePassword).toHaveBeenCalledTimes(1);
            expect(world.password).toBe(NEW);
            expect(log).toHaveBeenCalledTimes(1);
            expect(log).toHaveBeenCalledWith(
                'the backup password change was cut at the data write',
                error
            );
        }
    );

    it.each<[string, boolean]>([
        ['the write lost', false],
        ['the write passed', true],
    ])(
        'done again after a data write cut (%s): the change ends',
        async (_what, passed) => {
            const real = client.update.getMockImplementation();
            client.update.mockImplementationOnce(async (s, b, c) => {
                if (passed) await (real as NonNullable<typeof real>)(s, b, c);
                throw new FirebaseBackupError('offline');
            });
            await expect(run()).rejects.toMatchObject({
                code: 'password-half',
            });
            const result = await run();
            expect(world.password).toBe(NEW);
            expect(client.changePassword).toHaveBeenCalledTimes(1);
            expect(client.update).toHaveBeenCalledTimes(passed ? 1 : 2);
            const stored = world.tree['backupKey'] as { check: unknown };
            expect(isRightKey(stored.check, result.key)).toBe(true);
            for (const P of LIVE)
                expect(
                    openSealed(placeIn(world.tree, P).v, result.key, P)
                ).toEqual(openSealed(placeIn(before, P).v, oldKey, P));
        }
    );

    it('done again after a cut, the account already on the new password: the data only', async () => {
        world.password = NEW;
        const result = await run();
        expect(client.changePassword).not.toHaveBeenCalled();
        expect(client.update).toHaveBeenCalledTimes(1);
        for (const P of LIVE)
            expect(openSealed(updates()[`${P}/v`], result.key, P)).toEqual(
                openSealed(placeIn(before, P).v, oldKey, P)
            );
        expect(isRightKey(updates()['backupKey/check'], result.key)).toBe(true);
        const newParams = updates()['backupKey/params'] as BackupKeyParams;
        expect(newParams.salt).not.toBe(params.salt);
        expect(result.key.equals(await derive(NEW, newParams))).toBe(true);
        expect(result.key.equals(oldKey)).toBe(false);
        expect(client.signIn).toHaveBeenNthCalledWith(2, EMAIL, NEW);
    });

    it('done again, the data already on the new password: the account only', async () => {
        const newKey = await derive(NEW, params);
        world.tree = backupOf(newKey, params);
        renewOnRead();
        const result = await run();
        expect(client.update).not.toHaveBeenCalled();
        expect(client.changePassword).toHaveBeenCalledTimes(1);
        expect(result.key.equals(newKey)).toBe(true);
        expect(world.password).toBe(NEW);
        expect(result.session).toEqual(
            await client.changePassword.mock.results[0].value
        );
        expect(client.changePassword.mock.calls[0][0].idToken).toBe(
            'id-1+backupKey'
        );
        expect(client.read).toHaveBeenCalledTimes(1); // the key only
        expect(log).not.toHaveBeenCalled();
    });

    it('done again once all is done: nothing written, the key and the session given', async () => {
        const newKey = await derive(NEW, params);
        world.password = NEW;
        world.tree = backupOf(newKey, params);
        renewOnRead();
        const result = await run();
        expect(client.update).not.toHaveBeenCalled();
        expect(client.changePassword).not.toHaveBeenCalled();
        expect(result.key.equals(newKey)).toBe(true);
        expect(result.session.idToken).toBe('id-1+backupKey');
        expect(client.signIn).toHaveBeenCalledTimes(2);
        expect(client.signIn).toHaveBeenLastCalledWith(EMAIL, NEW);
        expect(result.session).toEqual({
            ...(await client.signIn.mock.results[1].value),
            idToken: 'id-1+backupKey',
        });
        expect(client.read).toHaveBeenCalledTimes(1); // the key only
        expect(log).not.toHaveBeenCalled();
    });

    it('the read after: a place another PC sealed with the old key just after is sealed again', async () => {
        const late = 'accounts/acc-9';
        const real = client.update.getMockImplementation();
        const write = real as NonNullable<typeof real>;
        client.update
            .mockImplementationOnce(async (current, base, changes) => {
                const session = await write(current, base, changes);
                // B read the old check just before: its write lands after ours.
                setAt(
                    world.tree,
                    late.split('/'),
                    sealedPlace({ id: 'acc-9', name: 'Tardif' }, oldKey, late)
                );
                return session;
            })
            .mockImplementationOnce(async (current, base, changes) => {
                await write(current, base, changes);
                // Firebase renewed the session on this write: it is kept.
                return { ...current, idToken: `${current.idToken}+again` };
            });
        const result = await run();
        expect(client.update).toHaveBeenCalledTimes(2);
        expect(Object.keys(updates(1))).toEqual([`${late}/v`]);
        expect(
            openSealed(placeIn(world.tree, late).v, result.key, late)
        ).toEqual({ id: 'acc-9', name: 'Tardif' });
        for (const P of LIVE)
            expect(openSealed(placeIn(world.tree, P).v, result.key, P)).toEqual(
                openSealed(placeIn(before, P).v, oldKey, P)
            );
        expect(log).not.toHaveBeenCalled();
        const changed: FirebaseSession =
            await client.changePassword.mock.results[0].value;
        expect(client.update.mock.calls[1][0]).toEqual(changed);
        expect(result.session).toEqual({
            ...changed,
            idToken: `${changed.idToken}+again`,
        });
    });

    it('the late place cannot be sealed again: only written in the journal with the number, the change is done', async () => {
        const late = 'accounts/acc-9';
        const real = client.update.getMockImplementation();
        client.update
            .mockImplementationOnce(async (current, base, changes) => {
                const session = await (real as NonNullable<typeof real>)(
                    current,
                    base,
                    changes
                );
                setAt(
                    world.tree,
                    late.split('/'),
                    sealedPlace({ id: 'acc-9' }, oldKey, late)
                );
                return session;
            })
            .mockRejectedValueOnce(new FirebaseBackupError('offline'));
        const result = await run();
        expect(client.update).toHaveBeenCalledTimes(2);
        expect(client.changePassword).toHaveBeenCalledTimes(1);
        expect(
            result.key.equals(
                await derive(
                    NEW,
                    updates()['backupKey/params'] as BackupKeyParams
                )
            )
        ).toBe(true);
        expect(world.password).toBe(NEW);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            'the late places (1) could not be sealed again after the backup password change',
            expect.any(FirebaseBackupError)
        );
    });

    it('a place another PC wrote between the read and the write: overwritten, counted in the journal', async () => {
        const place = 'accounts/acc-1';
        const real = client.update.getMockImplementation();
        client.update.mockImplementationOnce(async (current, base, changes) => {
            // B, still on the old key, sends this place just before our write lands.
            setAt(world.tree, place.split('/'), {
                ...sealedPlace(
                    { id: 'acc-1', name: 'Autre PC' },
                    oldKey,
                    place
                ),
                at: 2_000,
                by: 'pc-b',
            });
            return (real as NonNullable<typeof real>)(current, base, changes);
        });
        const result = await run();
        expect(client.update).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            'places another PC wrote during the backup password change, overwritten: 1'
        );
        expect(
            openSealed(placeIn(world.tree, place).v, result.key, place)
        ).toEqual(openSealed(placeIn(before, place).v, oldKey, place));
        expect(nodeAt(world.tree, [...place.split('/'), 'by'])).toBe('pc-b');
    });

    it('a place overwritten and a late place not sealed again: both in the journal, the overwritten one first', async () => {
        const place = 'accounts/acc-1';
        const late = 'accounts/acc-9';
        const real = client.update.getMockImplementation();
        client.update
            .mockImplementationOnce(async (current, base, changes) => {
                // B sends this place just before our write lands, then a new
                // place just after it.
                setAt(world.tree, place.split('/'), {
                    ...sealedPlace(
                        { id: 'acc-1', name: 'Autre PC' },
                        oldKey,
                        place
                    ),
                    at: 2_000,
                    by: 'pc-b',
                });
                const session = await (real as NonNullable<typeof real>)(
                    current,
                    base,
                    changes
                );
                setAt(
                    world.tree,
                    late.split('/'),
                    sealedPlace({ id: 'acc-9' }, oldKey, late)
                );
                return session;
            })
            .mockRejectedValueOnce(new FirebaseBackupError('offline'));
        await run();
        expect(client.update).toHaveBeenCalledTimes(2);
        expect(Object.keys(updates(1))).toEqual([`${late}/v`]);
        expect(log).toHaveBeenCalledTimes(2);
        expect(log).toHaveBeenNthCalledWith(
            1,
            'places another PC wrote during the backup password change, overwritten: 1'
        );
        expect(log).toHaveBeenNthCalledWith(
            2,
            'the late places (1) could not be sealed again after the backup password change',
            expect.any(FirebaseBackupError)
        );
    });

    it('a place first written after the read, that the old key does not open: never counted as overwritten', async () => {
        const fresh = 'accounts/acc-8';
        const real = client.update.getMockImplementation();
        client.update.mockImplementationOnce(async (current, base, changes) => {
            const session = await (real as NonNullable<typeof real>)(
                current,
                base,
                changes
            );
            // A place never read in (3), sealed with a key that is not the old one.
            setAt(
                world.tree,
                fresh.split('/'),
                sealedPlace({ id: 'acc-8' }, Buffer.alloc(32, 7), fresh)
            );
            return session;
        });
        await run();
        expect(client.update).toHaveBeenCalledTimes(1);
        expect(log).not.toHaveBeenCalled();
    });

    it('the read after fails: only written in the journal, the change is done', async () => {
        const after = failTheReadAfter();
        const result = await run();
        expect(
            result.key.equals(
                await derive(
                    NEW,
                    updates()['backupKey/params'] as BackupKeyParams
                )
            )
        ).toBe(true);
        expect(client.update).toHaveBeenCalledTimes(1);
        // The key, the branches, then the branches again.
        expect(after.reads()).toBe(2 * READS_BEFORE_AFTER - 1);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            'the read after the backup password change failed',
            expect.any(FirebaseBackupError)
        );
        expect(world.password).toBe(NEW);
    });

    it('never writes a password, nor a sealed content, in the journal', async () => {
        const contents: string[] = [];
        const keep = (tree: Tree): void => {
            for (const P of LIVE)
                contents.push((placeIn(tree, P).v as { data: string }).data);
        };
        keep(before);
        const reset = (): void => {
            world.tree = backupOf(oldKey, params);
            world.password = OLD;
            keep(world.tree);
        };
        // 1. A late place, then its reseal cut: the content was in hand.
        const late = 'accounts/acc-9';
        const real = client.update.getMockImplementation();
        client.update
            .mockImplementationOnce(async (current, base, changes) => {
                const session = await (real as NonNullable<typeof real>)(
                    current,
                    base,
                    changes
                );
                setAt(
                    world.tree,
                    late.split('/'),
                    sealedPlace({ id: 'acc-9', name: 'Tardif' }, oldKey, late)
                );
                contents.push(
                    (placeIn(world.tree, late).v as { data: string }).data
                );
                return session;
            })
            .mockRejectedValueOnce(new FirebaseBackupError('offline'));
        const done = [await run()];
        // 2. The read after fails.
        reset();
        const after = failTheReadAfter();
        done.push(await run());
        after.restore();
        /** The error a cut change throws, as text: message, stack and own fields. */
        const thrownBy = async (): Promise<string> => {
            const error = (await run().catch((e: unknown) => e)) as Error;
            expect(error).toMatchObject({ code: 'password-half' });
            return `${error.message} ${String(error.stack)} ${JSON.stringify(error, expand)}`;
        };
        const thrown: string[] = [];
        // 3. The data write cut: « password-half », and the error itself holds no password.
        reset();
        client.update.mockRejectedValueOnce(new FirebaseBackupError('offline'));
        thrown.push(await thrownBy());
        // 4. The data refused, then the old password refused too: the way back speaks.
        reset();
        client.update.mockRejectedValueOnce(
            new FirebaseBackupError('denied', 403)
        );
        const realChange = client.changePassword.getMockImplementation();
        client.changePassword
            .mockImplementationOnce(
                realChange as NonNullable<typeof realChange>
            )
            .mockRejectedValueOnce(new FirebaseBackupError('denied', 403));
        thrown.push(await thrownBy());
        // 5. The account change cut.
        reset();
        client.changePassword.mockRejectedValueOnce(
            new FirebaseBackupError('timeout')
        );
        thrown.push(await thrownBy());
        expect(log.mock.calls.map((c) => c[0])).toEqual([
            'the late places (1) could not be sealed again after the backup password change',
            'the read after the backup password change failed',
            'the backup password change was cut at the data write',
            'the old backup password could not be put back',
            'the backup password change was cut at the account',
        ]);
        expect(JSON.stringify(log.mock.calls)).not.toContain(OLD);
        expect(JSON.stringify(log.mock.calls)).not.toContain(NEW);
        expect(JSON.stringify(log.mock.calls)).not.toContain('acc-1');
        expect(journal()).not.toContain(OLD);
        expect(journal()).not.toContain(NEW);
        expect(journal()).not.toContain('Tardif');
        expect(journal()).not.toContain('acc-9');
        for (const P of LIVE) expect(journal()).not.toContain(P.split('/')[1]);
        expect(journal()).not.toContain('"type":"Buffer"');
        for (const [, , changes] of client.update.mock.calls)
            for (const value of Object.values(changes))
                if (
                    typeof value === 'object' &&
                    value !== null &&
                    'data' in value
                )
                    contents.push((value as { data: string }).data);
        // 5 trees of 6 places, the late place, then the new seals written
        // (steps 1 to 4; step 5 writes nothing): the search ran.
        expect(contents.length).toBeGreaterThan(5 * LIVE.length + 1);
        // The old key, then a new one (a new salt each time), for each of the 5.
        expect(derived).toHaveLength(10);
        expect(derived).toEqual(
            expect.arrayContaining([oldKey, ...done.map((r) => r.key)])
        );
        const text = journal();
        for (const data of contents) expect(text).not.toContain(data);
        for (const key of derived)
            for (const encoding of ['hex', 'base64'] as const)
                expect(text).not.toContain(key.toString(encoding));
        expect(thrown).toHaveLength(3);
        for (const said of thrown) {
            expect(said).not.toContain(OLD);
            expect(said).not.toContain(NEW);
            for (const data of contents) expect(said).not.toContain(data);
            for (const key of derived)
                for (const encoding of ['hex', 'base64'] as const)
                    expect(said).not.toContain(key.toString(encoding));
        }
    });

    it('the check of the journal unfolds an error of Node’s realm and a native cause', () => {
        let foreign: unknown;
        try {
            createHash('pas-un-hachage');
        } catch (error) {
            foreign = error;
        }
        // Node's realm, not the spec's: `instanceof Error` misses it.
        expect(foreign instanceof Error).toBe(false);
        const outer = new Error('dehors');
        // Own and not enumerable, like a cause given to `new Error`.
        Object.defineProperty(outer, 'cause', {
            value: new Error('marque-cause'),
        });
        log('a', foreign);
        log('b', outer);
        expect(journal()).toContain((foreign as { message: string }).message);
        expect(journal()).toContain('marque-cause');
    });

    it('a place without its date, skipped by the restore: neither read as live nor sealed again', async () => {
        setAt(world.tree, ['accounts', 'NOAT'], { v: 'pas-un-sceau' });
        const result = await run();
        expect(
            result.key.equals(
                await derive(
                    NEW,
                    updates()['backupKey/params'] as BackupKeyParams
                )
            )
        ).toBe(true);
        expect(
            Object.keys(updates()).some((k) => k.startsWith('accounts/NOAT/'))
        ).toBe(false);
    });

    it.each<[string, unknown]>([
        ['no date', undefined],
        ['a date as text', '1000'],
        ['a null date', null],
    ])(
        'a readable place with %s, skipped by the restore, is not sealed again',
        async (_what, at) => {
            setAt(world.tree, ['accounts', 'NODATE'], {
                v: seal({ id: 'nodate' }, oldKey, 'accounts/NODATE'),
                at,
                by: 'pc-a',
            });
            await run();
            expect(Object.keys(updates())).toContain('accounts/acc-1/v');
            expect(
                Object.keys(updates()).some((k) =>
                    k.startsWith('accounts/NODATE/')
                )
            ).toBe(false);
            // Nor by the read after: no second write, nothing journaled.
            expect(client.update).toHaveBeenCalledTimes(1);
            expect(log).not.toHaveBeenCalled();
        }
    );

    it('each read hands on its renewed session: the account change gets one of them', async () => {
        const real = client.read.getMockImplementation();
        const given: FirebaseSession[] = [];
        client.read.mockImplementation(async (current, path) => {
            const reply = await (real as NonNullable<typeof real>)(
                current,
                path
            );
            const renewed = {
                ...reply.session,
                idToken: `${current.idToken}+${path[2]}`,
            };
            given.push(renewed);
            return { ...reply, session: renewed };
        });
        await run();
        expect(client.changePassword).toHaveBeenCalledTimes(1);
        const used = client.changePassword.mock.calls[0][0];
        expect(given).toContain(used);
        // The key read's session (id-1+backupKey), renewed again by a branch read.
        expect(used.idToken).toMatch(/^id-1\+backupKey\+/);
    });

    it('the sealed branches are read together: all asked before the first answer', async () => {
        const real = client.read.getMockImplementation();
        let open: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
            open = resolve;
        });
        client.read.mockImplementation(async (current, path) => {
            if (path[2] !== 'backupKey') await held;
            return (real as NonNullable<typeof real>)(current, path);
        });
        const changing = run();
        await new Promise((resolve) => setImmediate(resolve));
        expect(client.read).toHaveBeenCalledTimes(READS_BEFORE_AFTER);
        open();
        await changing;
    });
});
