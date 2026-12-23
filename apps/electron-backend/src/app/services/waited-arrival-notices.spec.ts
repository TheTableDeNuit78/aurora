import {
    DOWNLOAD_NOTICE_CLICKED,
    DOWNLOAD_NOTICE_SHOW,
    WAITED_ARRIVAL_NOTICE_CLICKED,
    WAITED_ARRIVAL_NOTICE_CLOSE,
    WAITED_ARRIVAL_NOTICE_SHOW,
} from '@iptvnator/shared/interfaces';
import { ipcMain, Notification } from 'electron';
import {
    declareAppArguments,
    inFrontOfHim,
    noticeActions,
    noticeIconFile,
    noticeText,
    registerWaitedArrivalNotices,
    showsWaitedArrivalNotices,
    type NoticeWindow,
    type ShownNotice,
    WaitedArrivalNotices,
    type WaitedArrivalNoticesDeps,
} from './waited-arrival-notices';

jest.mock('electron', () => ({
    app: {
        getPath: jest.fn(() => 'C:/profil'),
        isPackaged: false,
        getAppPath: jest.fn(() => 'C:/aurora/dist/apps/electron-backend'),
    },
    ipcMain: { handle: jest.fn() },
    Notification: Object.assign(jest.fn(), {
        isSupported: jest.fn(() => true),
    }),
}));

// Aurora's id is never declared to the real Windows from here.
jest.mock('node:child_process', () => ({
    execFile: jest.fn((_file, _args, _options, done) => done(null)),
}));

const DUNE = {
    title: 'Arrivé : Dune',
    body: 'Tu l’attendais : « dune ». Clique pour le voir.',
};

/** A window: in front of him unless a test moves it away. */
class FakeWindow implements NoticeWindow {
    destroyed = false;
    visible = true;
    minimized = false;
    focused = true;
    readonly calls: string[] = [];
    readonly sent: string[] = [];
    /** What went with each of them. */
    readonly told: unknown[][] = [];
    readonly webContents = {
        isDestroyed: () => this.destroyed,
        send: (channel: string, ...args: unknown[]) => {
            this.sent.push(channel);
            this.told.push(args);
        },
    };
    isDestroyed = () => this.destroyed;
    isVisible = () => this.visible;
    isMinimized = () => this.minimized;
    isFocused = () => this.focused;
    restore = () => {
        this.calls.push('restore');
        this.minimized = false;
    };
    show = () => {
        this.calls.push('show');
        this.visible = true;
    };
    focus = () => {
        this.calls.push('focus');
        this.focused = true;
    };
}

class FakeNotice implements ShownNotice {
    readonly listeners = new Map<string, (...args: unknown[]) => void>();
    shown = 0;
    closed = 0;
    constructor(
        readonly options: { title: string; body: string; icon?: string }
    ) {}
    on(event: string, listener: (...args: unknown[]) => void) {
        this.listeners.set(event, listener);
        return this;
    }
    show() {
        this.shown += 1;
    }
    close() {
        this.closed += 1;
    }
    emit(event: string, ...args: unknown[]) {
        this.listeners.get(event)?.(...args);
    }
}

function setup(win: FakeWindow | null = new FakeWindow()) {
    const created: FakeNotice[] = [];
    const deps = {
        window: jest.fn(() => win),
        supported: jest.fn(() => true),
        create: jest.fn((options) => {
            const notice = new FakeNotice(options);
            created.push(notice);
            return notice;
        }),
        declareApp: jest.fn(() => Promise.resolve()),
        icon: jest.fn(() => 'C:/profil/notifications/aurora.png'),
    } satisfies WaitedArrivalNoticesDeps;
    return { win, deps, created, notices: new WaitedArrivalNotices(deps) };
}

describe('inFrontOfHim (the old Aurora’s D1141)', () => {
    it('is the window shown, not minimised and focused — nothing less', () => {
        const win = new FakeWindow();
        expect(inFrontOfHim(win)).toBe(true);
        win.focused = false; // another app in front
        expect(inFrontOfHim(win)).toBe(false);
        win.focused = true;
        win.minimized = true;
        expect(inFrontOfHim(win)).toBe(false);
        win.minimized = false;
        win.visible = false; // hidden in the notification area
        expect(inFrontOfHim(win)).toBe(false);
    });
});

describe('showsWaitedArrivalNotices', () => {
    it('shows on Windows only, never under the Electron E2E', () => {
        expect(showsWaitedArrivalNotices('win32', {})).toBe(true);
        expect(
            showsWaitedArrivalNotices('win32', {
                IPTVNATOR_E2E_DATA_DIR: 'C:/e2e',
            })
        ).toBe(false);
        expect(
            showsWaitedArrivalNotices('win32', { IPTVNATOR_E2E_DATA_DIR: ' ' })
        ).toBe(true);
        expect(showsWaitedArrivalNotices('linux', {})).toBe(false);
        expect(showsWaitedArrivalNotices('darwin', {})).toBe(false);
    });
});

describe('noticeText', () => {
    it('keeps a title and a body, trimmed', () => {
        expect(noticeText({ title: ' Arrivé : Dune ', body: ' x ' })).toEqual({
            title: 'Arrivé : Dune',
            body: 'x',
        });
        expect(noticeText({ title: 'Arrivé : Dune', body: '' })).toEqual({
            title: 'Arrivé : Dune',
            body: '',
        });
    });

    it('refuses what is not a notice', () => {
        for (const bad of [
            null,
            'Dune',
            {},
            { title: '  ', body: 'x' },
            { title: 3, body: 'x' },
            { title: 'x', body: null },
            { title: 'x'.repeat(301), body: 'x' },
            { title: 'x', body: 'x'.repeat(301) },
        ]) {
            expect(noticeText(bad)).toBeNull();
        }
    });
});

describe('WaitedArrivalNotices', () => {
    it('says nothing while he is in the app: the toast says it alone', async () => {
        const { deps, notices } = setup();

        await expect(notices.show(DUNE)).resolves.toBe(false);

        expect(deps.create).not.toHaveBeenCalled();
        expect(deps.declareApp).not.toHaveBeenCalled();
    });

    it.each([
        ['hidden in the notification area', { visible: false }],
        ['minimised', { minimized: true }],
        ['behind another app', { focused: false }],
    ])('shows Windows’ notification when Aurora is %s', async (_, away) => {
        const { win, deps, created, notices } = setup();
        Object.assign(win as FakeWindow, away);

        await expect(notices.show(DUNE)).resolves.toBe(true);

        expect(deps.declareApp).toHaveBeenCalledTimes(1);
        expect(created).toHaveLength(1);
        expect(created[0].options).toEqual({
            ...DUNE,
            icon: 'C:/profil/notifications/aurora.png',
        });
        expect(created[0].shown).toBe(1);
    });

    it('declares Aurora to Windows before its first notification, once', async () => {
        const { win, deps, created, notices } = setup();
        (win as FakeWindow).visible = false;
        const order: string[] = [];
        deps.declareApp.mockImplementation(async () => {
            order.push('declared');
        });
        deps.create.mockImplementation((options) => {
            order.push('created');
            const notice = new FakeNotice(options);
            created.push(notice);
            return notice;
        });

        await notices.show(DUNE);
        await notices.show(DUNE);

        expect(order).toEqual(['declared', 'created', 'created']);
    });

    it('shows nothing without a live window, or where Windows cannot', async () => {
        await expect(setup(null).notices.show(DUNE)).resolves.toBe(false);

        const gone = setup();
        Object.assign(gone.win as FakeWindow, {
            visible: false,
            destroyed: true,
        });
        await expect(gone.notices.show(DUNE)).resolves.toBe(false);

        const unsupported = setup();
        (unsupported.win as FakeWindow).visible = false;
        unsupported.deps.supported.mockReturnValue(false);
        await expect(unsupported.notices.show(DUNE)).resolves.toBe(false);
        expect(unsupported.deps.create).not.toHaveBeenCalled();
    });

    it('shows nothing when the renderer sends no notice', async () => {
        const { win, deps, notices } = setup();
        (win as FakeWindow).visible = false;

        await expect(notices.show({ title: '' })).resolves.toBe(false);

        expect(deps.create).not.toHaveBeenCalled();
    });

    it('says nothing when he came back while Windows was being told', async () => {
        const { win, deps, notices } = setup();
        (win as FakeWindow).focused = false;
        deps.declareApp.mockImplementation(async () => {
            (win as FakeWindow).focused = true;
        });

        await expect(notices.show(DUNE)).resolves.toBe(false);

        expect(deps.create).not.toHaveBeenCalled();
    });

    it('replaces the notification still shown with the newer one', async () => {
        const { win, created, notices } = setup();
        (win as FakeWindow).visible = false;

        await notices.show(DUNE);
        await notices.show({
            title: '2 titres que tu attendais sont arrivés',
            body: 'Dune, Alien',
        });

        expect(created.map((notice) => notice.closed)).toEqual([1, 0]);
    });

    it('brings the window back in front on its click, then tells the page', async () => {
        const { win, created, notices } = setup();
        Object.assign(win as FakeWindow, { visible: false, minimized: true });
        await notices.show(DUNE);

        created[0].emit('click');

        expect((win as FakeWindow).calls).toEqual(['restore', 'show', 'focus']);
        expect((win as FakeWindow).sent).toEqual([
            WAITED_ARRIVAL_NOTICE_CLICKED,
        ]);
        // Clicked, it is gone: the toast answered next closes nothing.
        notices.close();
        expect(created[0].closed).toBe(0);
    });

    it('tells no page whose window is gone', async () => {
        const { win, created, notices } = setup();
        (win as FakeWindow).visible = false;
        await notices.show(DUNE);
        (win as FakeWindow).destroyed = true;

        created[0].emit('click');

        expect((win as FakeWindow).sent).toEqual([]);
    });

    it('takes the notification away once its toast is answered in the app', async () => {
        const { win, created, notices } = setup();
        (win as FakeWindow).visible = false;
        await notices.show(DUNE);

        notices.close();
        notices.close();

        expect(created[0].closed).toBe(1);
    });

    it('says when Windows did not show it, and forgets it', async () => {
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const { win, created, notices } = setup();
        (win as FakeWindow).visible = false;
        await notices.show(DUNE);

        created[0].emit('failed', {}, 'Toast Notification was dropped');

        expect(error).toHaveBeenCalledWith(
            '[WaitedArrivalNotices] Windows did not show the notification:',
            'Toast Notification was dropped'
        );
        notices.close();
        expect(created[0].closed).toBe(0);
        error.mockRestore();
    });
});

/** Idea 150: the end of the downloads, with buttons. */
describe('its buttons', () => {
    const FILM = {
        title: 'Ton film est téléchargé',
        body: 'Dune',
        actions: [
            { label: 'Regarder', front: true },
            { label: 'Ouvrir le dossier', front: false },
        ],
    };

    /** Shown while he is away, on the downloads' own channel. */
    async function showFilm(notice: unknown = FILM) {
        const { win, deps, created } = setup();
        const notices = new WaitedArrivalNotices(deps, DOWNLOAD_NOTICE_CLICKED);
        Object.assign(win as FakeWindow, { visible: false });
        await notices.show(notice);
        return { win: win as FakeWindow, deps, created };
    }

    it('gives them to Windows, and none to a notice without any', async () => {
        const { created } = await showFilm();
        expect(created[0].options).toEqual({
            title: 'Ton film est téléchargé',
            body: 'Dune',
            icon: 'C:/profil/notifications/aurora.png',
            actions: [
                { type: 'button', text: 'Regarder' },
                { type: 'button', text: 'Ouvrir le dossier' },
            ],
        });

        const plain = await showFilm(DUNE);
        expect(plain.created[0].options).not.toHaveProperty('actions');
        expect(plain.created[0].listeners.has('action')).toBe(false);
    });

    it('says which one was pressed, and brings the window back only for the one that needs it', async () => {
        const watched = await showFilm();
        watched.created[0].emit('action', { actionIndex: 0 });
        expect(watched.win.calls).toEqual(['show', 'focus']);
        expect(watched.win.sent).toEqual([DOWNLOAD_NOTICE_CLICKED]);
        expect(watched.win.told).toEqual([[0]]);

        const found = await showFilm();
        found.created[0].emit('action', { actionIndex: 1 });
        expect(found.win.calls).toEqual([]);
        expect(found.win.told).toEqual([[1]]);

        const beside = await showFilm();
        beside.created[0].emit('click');
        expect(beside.win.calls).toEqual(['show', 'focus']);
        expect(beside.win.told).toEqual([[null]]);
    });

    it('keeps two at most, each with a word of its own', () => {
        expect(noticeActions(FILM)).toEqual(FILM.actions);
        expect(
            noticeActions({
                actions: [
                    null,
                    { label: ' ' },
                    { label: 3, front: true },
                    { label: 'x'.repeat(301) },
                    { label: 'Voir' },
                    { label: 'Réessayer', front: 'yes' },
                    { label: 'Fermer' },
                ],
            })
        ).toEqual([
            { label: 'Voir', front: false },
            { label: 'Réessayer', front: false },
        ]);
        for (const none of [null, 'x', {}, { actions: 'Voir' }]) {
            expect(noticeActions(none)).toEqual([]);
        }
    });
});

describe('declareAppArguments', () => {
    it('declares Aurora’s name and icon under its id, for the user only', () => {
        const key = 'HKCU\\Software\\Classes\\AppUserModelId\\com.hugo.aurora';
        expect(
            declareAppArguments('C:/profil/notifications/aurora.png')
        ).toEqual([
            [
                'add',
                key,
                '/v',
                'DisplayName',
                '/t',
                'REG_EXPAND_SZ',
                '/d',
                'Aurora',
                '/f',
            ],
            [
                'add',
                key,
                '/v',
                'IconUri',
                '/t',
                'REG_EXPAND_SZ',
                '/d',
                'C:/profil/notifications/aurora.png',
                '/f',
            ],
        ]);
        expect(declareAppArguments(undefined)).toHaveLength(1);
    });
});

describe('noticeIconFile', () => {
    it('copies the icon out of the package, or gives none', () => {
        const written = new Map<string, Buffer>();
        const files = {
            read: jest.fn(() => Buffer.from('png')),
            write: jest.fn((path: string, data: Buffer) =>
                written.set(path, data)
            ),
        };
        expect(
            noticeIconFile('app.asar/icon.png', 'C:/profil/aurora.png', files)
        ).toBe('C:/profil/aurora.png');
        expect(written.get('C:/profil/aurora.png')?.toString()).toBe('png');

        files.read.mockImplementation(() => {
            throw new Error('ENOENT');
        });
        expect(
            noticeIconFile('app.asar/icon.png', 'C:/profil/aurora.png', files)
        ).toBeUndefined();
    });
});

describe('registerWaitedArrivalNotices', () => {
    const handle = ipcMain.handle as jest.Mock;

    function handler(channel: string) {
        const call = handle.mock.calls.find(([name]) => name === channel);
        return call?.[1] as (...args: unknown[]) => unknown;
    }

    beforeEach(() => {
        handle.mockClear();
        (Notification as unknown as jest.Mock).mockClear();
    });

    it('answers the page without any notification under the Electron E2E', async () => {
        const win = new FakeWindow();
        win.visible = false;

        const notices = registerWaitedArrivalNotices(
            () => win as unknown as Electron.BrowserWindow,
            'win32',
            { IPTVNATOR_E2E_DATA_DIR: 'C:/e2e' }
        );

        expect(notices).toBeNull();
        expect(await handler(WAITED_ARRIVAL_NOTICE_SHOW)({}, DUNE)).toBe(false);
        expect(handler(WAITED_ARRIVAL_NOTICE_CLOSE)({})).toBeUndefined();
        expect(await handler(DOWNLOAD_NOTICE_SHOW)({}, DUNE)).toBe(false);
        expect(Notification).not.toHaveBeenCalled();
    });

    it('answers the page without any notification outside Windows', async () => {
        const notices = registerWaitedArrivalNotices(() => null, 'linux', {});

        expect(notices).toBeNull();
        expect(await handler(WAITED_ARRIVAL_NOTICE_SHOW)({}, DUNE)).toBe(false);
    });

    it('serves its commands on Windows', () => {
        const notices = registerWaitedArrivalNotices(() => null, 'win32', {});

        expect(notices).toBeInstanceOf(WaitedArrivalNotices);
        expect(handle.mock.calls.map(([name]) => name)).toEqual([
            WAITED_ARRIVAL_NOTICE_SHOW,
            WAITED_ARRIVAL_NOTICE_CLOSE,
            DOWNLOAD_NOTICE_SHOW,
        ]);
    });

    it('keeps the arrivals’ notification and the downloads’ apart, each with its own click', async () => {
        const win = new FakeWindow();
        win.visible = false;
        const created: FakeNotice[] = [];
        (Notification as unknown as jest.Mock).mockImplementation((options) => {
            const notice = new FakeNotice(options);
            created.push(notice);
            return notice;
        });
        registerWaitedArrivalNotices(
            () => win as unknown as Electron.BrowserWindow,
            'win32',
            {}
        );

        expect(await handler(WAITED_ARRIVAL_NOTICE_SHOW)({}, DUNE)).toBe(true);
        expect(
            await handler(DOWNLOAD_NOTICE_SHOW)(
                {},
                { title: 'Le téléchargement a échoué', body: 'Alien' }
            )
        ).toBe(true);

        expect(created.map(({ closed }) => closed)).toEqual([0, 0]);
        created[1].emit('click');
        created[0].emit('click');
        expect(win.sent).toEqual([
            DOWNLOAD_NOTICE_CLICKED,
            WAITED_ARRIVAL_NOTICE_CLICKED,
        ]);
    });
});
