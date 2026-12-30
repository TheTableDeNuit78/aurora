const mockSetPath = jest.fn();
const mockHasSwitch = jest.fn();
const mockAppendSwitch = jest.fn();
const mockGetSwitchValue = jest.fn();
const mockSetFlags = jest.fn();
const mockStatfs = jest.fn();

jest.mock('electron', () => ({
    app: {
        getPath: (key: string) =>
            key === 'appData'
                ? '/synthetic/Roaming'
                : '/synthetic/Roaming/iptvnator',
        setPath: (...args: unknown[]) => mockSetPath(...args),
        commandLine: {
            hasSwitch: (...args: unknown[]) => mockHasSwitch(...args),
            appendSwitch: (...args: unknown[]) => mockAppendSwitch(...args),
            getSwitchValue: (...args: unknown[]) => mockGetSwitchValue(...args),
        },
    },
}));
jest.mock('node:v8', () => ({
    ...jest.requireActual('node:v8'),
    setFlagsFromString: (...args: unknown[]) => mockSetFlags(...args),
}));
jest.mock('node:fs', () => ({
    ...jest.requireActual('node:fs'),
    statfsSync: (...args: unknown[]) => mockStatfs(...args),
}));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getElectronUserDataPath: () => null,
    IPTVNATOR_DATA_DIR_ENV: 'IPTVNATOR_DATA_DIR',
}));

/** What `statfsSync` says of a disk with that many GiB free. */
const freeGiB = (gib: number) => ({ bavail: gib * 256 * 1024, bsize: 4096 });

/** Every value the bootstrap gives Chromium for this switch. */
const given = (name: string) =>
    mockAppendSwitch.mock.calls
        .filter(([known]) => known === name)
        .map(([, value]) => value);

describe('Electron profile bootstrap (Aurora)', () => {
    const saved = {
        data: process.env.IPTVNATOR_DATA_DIR,
        e2e: process.env.IPTVNATOR_E2E_DATA_DIR,
    };
    const restore = (key: string, value: string | undefined) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    };
    beforeEach(() => {
        jest.resetModules();
        jest.clearAllMocks();
        mockHasSwitch.mockReturnValue(false);
        mockGetSwitchValue.mockReturnValue('');
        mockStatfs.mockReturnValue(freeGiB(400));
        delete process.env.IPTVNATOR_DATA_DIR;
        delete process.env.IPTVNATOR_E2E_DATA_DIR;
    });
    afterEach(() => {
        restore('IPTVNATOR_DATA_DIR', saved.data);
        restore('IPTVNATOR_E2E_DATA_DIR', saved.e2e);
    });

    it('points the data root at Aurora, then sets userData', async () => {
        await import('./electron-profile-bootstrap');
        const dataRoot = process.env.IPTVNATOR_DATA_DIR;
        expect(dataRoot).toMatch(/[\\/]\.nouvelle-aurora$/);
        expect(mockSetPath).toHaveBeenCalledTimes(1);
        const [key, userData] = mockSetPath.mock.calls[0];
        expect(key).toBe('userData');
        expect(userData).toMatch(/[\\/]Roaming[\\/]nouvelle-aurora$/);
        // DEFAUT-LOCALSTORAGE-FERMETURE-F3: and what the page keeps is written
        // there at once (xtream-selection-process-exit.e2e.ts kills Aurora).
        expect(mockAppendSwitch).toHaveBeenCalledWith(
            'enable-aggressive-domstorage-flushing'
        );
    });

    it('keeps an operator data dir', async () => {
        process.env.IPTVNATOR_DATA_DIR = '/srv/aurora-data';
        await import('./electron-profile-bootstrap');
        expect(process.env.IPTVNATOR_DATA_DIR).toBe('/srv/aurora-data');
    });

    // Idea 169: « Les images déjà vues restent sur ton PC ».
    it('keeps 1.5 GiB of seen images, in the profile of Aurora', async () => {
        mockStatfs.mockReturnValue(freeGiB(15));
        await import('./electron-profile-bootstrap');
        expect(mockStatfs).toHaveBeenCalledTimes(1);
        expect(mockStatfs.mock.calls[0][0]).toBe(mockSetPath.mock.calls[0][1]);
        expect(given('disk-cache-size')).toEqual(['1610612736']);
    });

    it.each<[string, () => unknown]>([
        ['the disk is short of room', () => freeGiB(14.9)],
        [
            'nobody can say how much room is left',
            () => {
                throw new Error('ENOENT');
            },
        ],
    ])('leaves the size to Chromium when %s', async (_when, disk) => {
        mockStatfs.mockImplementation(disk);
        await import('./electron-profile-bootstrap');
        expect(mockSetPath).toHaveBeenCalledTimes(1);
        expect(given('disk-cache-size')).toEqual([]);
    });

    it('keeps the size given on the command line', async () => {
        mockHasSwitch.mockImplementation(
            (name: string) => name === 'disk-cache-size'
        );
        await import('./electron-profile-bootstrap');
        expect(given('disk-cache-size')).toEqual([]);
    });

    // 5-CODE-JETE-APRES-3-MIN-F7: V8 threw away the code of any screen left
    // for three minutes, and compiled it again under the next click.
    // 5-ACTEUR-1RE-FOIS-55MS-F3: and collected the page's small memory under
    // the first clicks; the pages alone get more of it.
    it.each([
        ['', '--no-flush-bytecode --initial-old-space-size=256'],
        [
            '--expose-gc',
            '--no-flush-bytecode --initial-old-space-size=256 --expose-gc',
        ],
    ])(
        'keeps the compiled code, the pages\' and its own, and gives the pages room (asked: "%s")',
        async (asked, flags) => {
            mockGetSwitchValue.mockImplementation((name: string) =>
                name === 'js-flags' ? asked : ''
            );
            await import('./electron-profile-bootstrap');
            expect(given('js-flags')).toEqual([flags]);
            expect(mockSetFlags.mock.calls).toEqual([['--no-flush-bytecode']]);
        }
    );

    it('leaves the compiled code to the command line that names it', async () => {
        mockGetSwitchValue.mockReturnValue('--flush-bytecode');
        await import('./electron-profile-bootstrap');
        expect(given('js-flags')).toEqual([]);
        expect(mockSetFlags).not.toHaveBeenCalled();
    });
});
