import { join } from 'node:path';

// The process entry runs before electron-profile-bootstrap.ts sets Aurora's
// userData. Packaged, app.getPath('userData') is then %APPDATA%\IPTVnator (an
// installed IPTVnator's folder): the V8 compile cache must never land there
// (seen by window 5, 17 Nov 2026 at 00:08).
const mockAppData = join('/fake', 'AppData', 'Roaming');
const mockGetPath = jest.fn((name: string) =>
    name === 'appData' ? mockAppData : join(mockAppData, 'IPTVnator')
);
jest.mock('electron', () => ({ app: { getPath: mockGetPath } }));

const mockEnable = jest.fn((_options: unknown) => ({ status: 'enabled' }));
const mockPublish = jest.fn();
jest.mock('./app/services/compile-cache', () => ({
    enableStartupCompileCache: mockEnable,
    publishCompileCacheOutcome: mockPublish,
}));

const requireBundle = jest.fn();

describe('process entry', () => {
    beforeAll(() => {
        (globalThis as Record<string, unknown>)['__non_webpack_require__'] =
            requireBundle;
        jest.isolateModules(() => {
            require('./main.entry');
        });
    });

    afterAll(() => {
        delete (globalThis as Record<string, unknown>)['__non_webpack_require__'];
    });

    it("puts the compile cache in Aurora's own profile, never IPTVnator's", () => {
        expect(mockEnable).toHaveBeenCalledTimes(1);
        const [options] = mockEnable.mock.calls[0] as [
            { userDataPath: () => string },
        ];

        expect(options.userDataPath()).toBe(join(mockAppData, 'nouvelle-aurora'));
        expect(mockGetPath).not.toHaveBeenCalledWith('userData');
    });

    it('enables the cache before loading the application bundle', () => {
        expect(mockPublish).toHaveBeenCalledWith({ status: 'enabled' });
        expect(requireBundle).toHaveBeenCalledWith('./main.app.js');
        expect(mockEnable.mock.invocationCallOrder[0]).toBeLessThan(
            requireBundle.mock.invocationCallOrder[0]
        );
    });
});
