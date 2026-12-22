import {
    QR_SYNC_PENDING_KEY,
    enableSyncAfterQr,
    pairFromQr,
    readQrCode,
    reloadOnQrCode,
    type PairingWindow,
    type SyncRuntime,
} from './qr-pairing';

function phone(hash: string, electron?: unknown) {
    const stored = new Map<string, string>();
    const win: PairingWindow & { url: string } = {
        url: `http://192.168.1.20:4333/${hash}`,
        location: {
            hash,
            href: `http://192.168.1.20:4333/${hash}`,
            pathname: '/',
            search: '',
        },
        history: {
            state: { kept: true },
            replaceState: jest.fn((_state, _unused, url?: string) => {
                win.url = `http://192.168.1.20:4333${url}`;
            }),
        },
        localStorage: { setItem: (k, v) => stored.set(k, v) },
        electron,
    };
    return { win, stored };
}

function runtime(on = false, turnsOn = true): SyncRuntime & { calls: number } {
    let enabled = on;
    const value = {
        calls: 0,
        enabled: () => enabled,
        setEnabled: async (next: boolean) => {
            value.calls++;
            if (turnsOn) enabled = next;
        },
    };
    return value;
}

function storage(pending: string | null) {
    const map = new Map<string, string>();
    if (pending !== null) map.set(QR_SYNC_PENDING_KEY, pending);
    return {
        map,
        getItem: (k: string) => map.get(k) ?? null,
        removeItem: (k: string) => void map.delete(k),
    };
}

describe('readQrCode (C237 a)', () => {
    it('reads the code the QR carries, and nothing else', () => {
        expect(readQrCode('#c=AbC-123_xyz')).toBe('AbC-123_xyz');
        expect(readQrCode('#c=a%2Bb%2Fc')).toBe('a+b/c');
        for (const hash of ['', '#', '#c=', '#x=abc', '#c=abc&d=1', '#c=%E0'])
            expect(readQrCode(hash)).toBeNull();
    });
});

describe('pairFromQr (T3, C237 a)', () => {
    it('joins the PC with the code, then drops it from the address and history', async () => {
        const { win, stored } = phone('#c=CODE-20');
        const connect = jest.fn(async () => undefined);
        await expect(pairFromQr(win, '/api', connect)).resolves.toBe(true);
        expect(connect).toHaveBeenCalledWith(
            'http://192.168.1.20:4333/api',
            'CODE-20',
            undefined,
            null
        );
        expect(win.history.replaceState).toHaveBeenCalledWith(
            { kept: true },
            '',
            '/'
        );
        expect(win.url).toBe('http://192.168.1.20:4333/');
        expect(stored.get(QR_SYNC_PENDING_KEY)).toBe('1');
    });

    it('drops the code even when the PC refuses it, and opens the page as before', async () => {
        const { win, stored } = phone('#c=WRONG');
        const connect = jest.fn(async () => {
            throw new Error('SOURCE_SYNC.LOCKED');
        });
        await expect(pairFromQr(win, '/api', connect)).resolves.toBe(false);
        expect(win.url).toBe('http://192.168.1.20:4333/');
        expect(stored.has(QR_SYNC_PENDING_KEY)).toBe(false);
    });

    it('does nothing without a code, and never in the desktop app', async () => {
        const connect = jest.fn(async () => undefined);
        const plain = phone('');
        await expect(pairFromQr(plain.win, '/api', connect)).resolves.toBe(
            false
        );
        expect(plain.win.history.replaceState).not.toHaveBeenCalled();
        const desktop = phone('#c=CODE', {});
        await expect(pairFromQr(desktop.win, '/api', connect)).resolves.toBe(
            false
        );
        expect(connect).not.toHaveBeenCalled();
        expect(desktop.win.url).toBe('http://192.168.1.20:4333/');
    });
});

// Hugo, 1 Dec. 2026 at 14:38: the QR joins, the copied link « me donne pas
// le jeton » — pasted into the tab already open, only the `#` changed.
describe('reloadOnQrCode', () => {
    function tab() {
        const listeners: Array<() => void> = [];
        const win = {
            location: { hash: '', reload: jest.fn() },
            addEventListener: jest.fn((_type: 'hashchange', fn: () => void) => {
                listeners.push(fn);
            }),
        };
        const change = (hash: string) => {
            win.location.hash = hash;
            for (const fn of listeners) fn();
        };
        return { win, change };
    }

    it('loads the page again when a code arrives in the open tab, so it joins as the QR does', () => {
        const { win, change } = tab();
        reloadOnQrCode(win);
        expect(win.addEventListener).toHaveBeenCalledWith(
            'hashchange',
            expect.any(Function)
        );
        expect(win.location.reload).not.toHaveBeenCalled();
        change('#c=112cce1dd3e991a94142');
        expect(win.location.reload).toHaveBeenCalledTimes(1);
    });

    it('leaves any other change of the address alone', () => {
        const { win, change } = tab();
        reloadOnQrCode(win);
        for (const hash of ['', '#', '#/settings', '#c=', '#x=abc', '#c=a&d=1'])
            change(hash);
        expect(win.location.reload).not.toHaveBeenCalled();
    });
});

describe('enableSyncAfterQr (C238 a)', () => {
    it('turns on favourites, history and Continue watching, then forgets the mark', async () => {
        const all = [runtime(), runtime(), runtime()];
        const store = storage('1');
        await expect(
            enableSyncAfterQr(
                store,
                all.map((r) => async () => r)
            )
        ).resolves.toBe(true);
        expect(all.map((r) => r.enabled())).toEqual([true, true, true]);
        expect(store.map.has(QR_SYNC_PENDING_KEY)).toBe(false);
    });

    it('leaves a sync already on alone', async () => {
        const on = runtime(true);
        await enableSyncAfterQr(storage('1'), [async () => on]);
        expect(on.calls).toBe(0);
    });

    it('keeps the mark when one fails, so the next start tries again', async () => {
        const store = storage('1');
        const first = [
            runtime(),
            runtime(false, false),
            runtime(),
        ];
        await expect(
            enableSyncAfterQr(
                store,
                [
                    async () => first[0],
                    async () => first[1],
                    async () => {
                        throw new Error('offline');
                    },
                ]
            )
        ).resolves.toBe(false);
        expect(first[0].enabled()).toBe(true);
        expect(store.map.get(QR_SYNC_PENDING_KEY)).toBe('1');
    });

    it('does nothing without the mark', async () => {
        const r = runtime();
        await expect(
            enableSyncAfterQr(storage(null), [async () => r])
        ).resolves.toBe(false);
        expect(r.calls).toBe(0);
    });
});
