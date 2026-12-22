const mockSetPath = jest.fn();
const mockActivate = jest.fn();

jest.mock('electron', () => ({
    app: {
        getPath: (key: string) =>
            key === 'appData' ? '/synthetic/Roaming' : '/synthetic/Roaming/iptvnator',
        setPath: (...args: unknown[]) => mockSetPath(...args),
    },
}));
jest.mock('@iptvnator/shared/database', () => ({
    getElectronUserDataPath: () => null,
    IPTVNATOR_DATA_DIR_ENV: 'IPTVNATOR_DATA_DIR',
}));
jest.mock('./source-server-config', () => ({
    activateSourceServerProfile: () => mockActivate(process.env.IPTVNATOR_DATA_DIR),
}));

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
        delete process.env.IPTVNATOR_DATA_DIR;
        delete process.env.IPTVNATOR_E2E_DATA_DIR;
    });
    afterEach(() => {
        restore('IPTVNATOR_DATA_DIR', saved.data);
        restore('IPTVNATOR_E2E_DATA_DIR', saved.e2e);
    });

    it('points the data root at Aurora before the source profile creates it, then sets userData', async () => {
        await import('./electron-profile-bootstrap');
        const dataRoot = process.env.IPTVNATOR_DATA_DIR;
        expect(dataRoot).toMatch(/[\\/]\.nouvelle-aurora$/);
        expect(mockActivate).toHaveBeenCalledWith(dataRoot);
        expect(mockSetPath).toHaveBeenCalledTimes(1);
        const [key, userData] = mockSetPath.mock.calls[0];
        expect(key).toBe('userData');
        expect(userData).toMatch(/[\\/]Roaming[\\/]nouvelle-aurora$/);
    });

    it('keeps an operator data dir', async () => {
        process.env.IPTVNATOR_DATA_DIR = '/srv/aurora-data';
        await import('./electron-profile-bootstrap');
        expect(mockActivate).toHaveBeenCalledWith('/srv/aurora-data');
    });
});
