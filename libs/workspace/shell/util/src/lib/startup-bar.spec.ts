import { keepStartupBar, readStartupBar } from './startup-bar';

// 3R-DEMARRAGE-ET-SECOURS-TROP-DE-VIDE-F5 (C588 B; Hugo, 19 Dec 2026, « 57B »):
// the startup screen draws his bar before the settings are read.
describe('the startup screen’s bar', () => {
    const LAST_PATH = 'workspace-last-restorable-route-v1';
    const BAR = 'workspace-startup-bar-v1';
    const FIRST_START = {
        tabs: ['home', 'movies', 'series', 'live'],
        opensHome: true,
    };

    beforeEach(() => localStorage.clear());
    afterEach(() => jest.restoreAllMocks());

    it('draws the welcome’s four screens at the first start', () => {
        expect(readStartupBar()).toEqual(FIRST_START);
    });

    it('draws the bar as it was last kept, in its order', () => {
        keepStartupBar(['live', 'home', 'favorites', 'accounts'], false);
        expect(readStartupBar()).toEqual({
            tabs: ['live', 'home', 'favorites', 'accounts'],
            opensHome: true,
        });
    });

    it('opens elsewhere without an Accueil', () => {
        keepStartupBar(['movies', 'accounts'], false);
        expect(readStartupBar().opensHome).toBe(false);
    });

    it.each([
        ['the Accueil', '/workspace/dashboard', true],
        ['another screen', '/workspace/global-favorites', false],
        ['no screen yet', null, true],
    ])('restoring the last view, %s', (_label, path, opensHome) => {
        if (path) localStorage.setItem(LAST_PATH, path);
        keepStartupBar(['home', 'movies'], true);
        expect(readStartupBar().opensHome).toBe(opensHome);
    });

    it('ignores the last view when the app always opens on its first screen', () => {
        localStorage.setItem(LAST_PATH, '/workspace/global-favorites');
        keepStartupBar(['home', 'movies'], false);
        expect(readStartupBar().opensHome).toBe(true);
    });

    it.each([
        ['not JSON', '{'],
        ['null', 'null'],
        ['no list', '{"tabs":"home"}'],
        ['no known screen', '{"tabs":["guide",4,null]}'],
    ])('falls back on the first start’s for %s', (_label, kept) => {
        localStorage.setItem(BAR, kept);
        expect(readStartupBar()).toEqual(FIRST_START);
    });

    it('drops a screen it does not know', () => {
        keepStartupBar(['home', 'm3u', 'history'], false);
        expect(readStartupBar().tabs).toEqual(['home', 'history']);
    });

    it('never throws when the storage refuses', () => {
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('full');
        });
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('refused');
        });
        expect(() => keepStartupBar(['home'], false)).not.toThrow();
        expect(readStartupBar()).toEqual(FIRST_START);
    });
});
