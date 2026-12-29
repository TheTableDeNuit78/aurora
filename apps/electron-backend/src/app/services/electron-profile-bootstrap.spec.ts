const mockSetPath = jest.fn();
const mockHasSwitch = jest.fn();
const mockAppendSwitch = jest.fn();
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
        },
    },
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
        expect(mockAppendSwitch.mock.calls).toEqual([
            ['disk-cache-size', '1610612736'],
        ]);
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
        expect(mockAppendSwitch).not.toHaveBeenCalled();
    });

    it('keeps the size given on the command line', async () => {
        mockHasSwitch.mockImplementation(
            (name: string) => name === 'disk-cache-size'
        );
        await import('./electron-profile-bootstrap');
        expect(mockAppendSwitch).not.toHaveBeenCalled();
    });
});
