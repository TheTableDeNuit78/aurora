import { leavePc } from './app/leave-pc';
import {
    QR_SYNC_PENDING_KEY,
    enableSyncAfterQr,
    pairFromQr,
    readQrCode,
    reloadOnQrCode,
    type PairingWindow,
    type SyncRuntime,
} from './qr-pairing';

function phone(hash: string, electron?: unknown, pathname = '/', search = '') {
    const stored = new Map<string, string>();
    const win: PairingWindow & { url: string } = {
        url: `http://192.168.1.20:4333${pathname}${search}${hash}`,
        location: {
            hash,
            href: `http://192.168.1.20:4333${pathname}${search}${hash}`,
            pathname,
            search,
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

// 3R-TEL-ADRESSE-CODE (Hugo, 3 Dec. 2026 at 19:10: « quand j'ai du taper
// l'adresse il m'a dit de mettre le jeton »): the address typed by hand, the
// code read off the PC's screen (« 746 918 »), joins as the QR does.
describe('readQrCode, the address typed by hand (3R-TEL-ADRESSE-CODE)', () => {
    it('reads the 6 digits typed as the PC shows them, with a capital C or a stray end', () => {
        for (const hash of [
            '#c=746%20918',
            '#c=746 918',
            '#c=746%C2%A0918',
            '#C=746918',
            '#c=746918/',
            '#c=746918&',
            '#c=746.918',
            '#c=746-918',
            '#c=%20746918%20',
        ])
            expect(readQrCode(hash)).toBe('746918');
    });

    it('keeps any other code as the QR carries it, and still reads nothing else', () => {
        expect(readQrCode('#C=AbC-123_xyz')).toBe('AbC-123_xyz');
        expect(readQrCode('#c=qr%20secret%2F%2B')).toBe('qr secret/+');
        for (const hash of [
            '#C=',
            '#c=746918&d=1',
            '#cc=746918',
            '#x=746918',
            '#c=&',
        ])
            expect(readQrCode(hash)).toBeNull();
    });
});

describe('pairFromQr, from the code field (3R-TEL-ADRESSE-CODE)', () => {
    const CODE_FIELD = '/workspace/settings/server';

    it('joined on the code field it was sent to, the phone leaves it for its films, as with the QR', async () => {
        const { win, stored } = phone('#c=746%20918', undefined, CODE_FIELD);
        const connect = jest.fn(async () => undefined);
        await expect(pairFromQr(win, '/api', connect)).resolves.toBe(true);
        expect(connect).toHaveBeenCalledWith(
            'http://192.168.1.20:4333/api',
            '746918',
            undefined,
            null
        );
        expect(win.url).toBe('http://192.168.1.20:4333/');
        expect(stored.get(QR_SYNC_PENDING_KEY)).toBe('1');
    });

    it('under a sub-path, it leaves for that sub-path', async () => {
        const { win } = phone('#c=746918', undefined, `/aurora${CODE_FIELD}/`);
        await expect(
            pairFromQr(
                win,
                '/api',
                jest.fn(async () => undefined)
            )
        ).resolves.toBe(true);
        expect(win.url).toBe('http://192.168.1.20:4333/aurora/');
    });

    it('refused there, it stays on the code field, without the code', async () => {
        const { win } = phone('#c=111111', undefined, CODE_FIELD);
        const connect = jest.fn(async () => {
            throw new Error('SOURCE_SYNC.LOCKED');
        });
        await expect(pairFromQr(win, '/api', connect)).resolves.toBe(false);
        expect(win.url).toBe(`http://192.168.1.20:4333${CODE_FIELD}`);
    });

    it('joined on any other page, it stays on that page', async () => {
        const { win } = phone(
            '#c=746918',
            undefined,
            '/workspace/movies',
            '?view=grid'
        );
        await expect(
            pairFromQr(
                win,
                '/api',
                jest.fn(async () => undefined)
            )
        ).resolves.toBe(true);
        expect(win.url).toBe(
            'http://192.168.1.20:4333/workspace/movies?view=grid'
        );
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

    it('also for the code typed by hand as the PC shows it (3R-TEL-ADRESSE-CODE)', () => {
        const { win, change } = tab();
        reloadOnQrCode(win);
        change('#c=746%20918');
        change('#C=746918/');
        expect(win.location.reload).toHaveBeenCalledTimes(2);
    });

    it('leaves any other change of the address alone', () => {
        const { win, change } = tab();
        reloadOnQrCode(win);
        for (const hash of ['', '#', '#/settings', '#c=', '#x=abc', '#c=a&d=1'])
            change(hash);
        expect(win.location.reload).not.toHaveBeenCalled();
    });
});

describe('leavePc (the mobile app, 4.52)', () => {
    it('stops each sync left on, a failed one too, and loads no other', async () => {
        const last = runtime(true);
        const failing = jest.fn(async () => {
            throw new Error('storage');
        });
        const off = jest.fn(async () => runtime());
        await expect(
            leavePc(
                [failing, off, async () => last],
                [() => true, () => false, () => true]
            )
        ).resolves.toBeUndefined();
        expect(failing).toHaveBeenCalledTimes(1);
        expect(off).not.toHaveBeenCalled();
        expect(last.enabled()).toBe(false);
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
        const first = [runtime(), runtime(false, false), runtime()];
        await expect(
            enableSyncAfterQr(store, [
                async () => first[0],
                async () => first[1],
                async () => {
                    throw new Error('offline');
                },
            ])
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
