import { Language } from '@iptvnator/shared/interfaces';
import {
    getInitialLanguage,
    PREFERRED_LANGUAGE_STORAGE_KEY,
    rememberLanguage,
} from './app-language-preference';

describe('cold-start language preference', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY);
    });

    it('opens in French when the hint names a language Aurora no longer ships', () => {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, 'pt');
        expect(getInitialLanguage()).toBe(Language.FRENCH);
    });

    it('preserves French on the next cold start', () => {
        rememberLanguage(Language.FRENCH);
        expect(getInitialLanguage()).toBe(Language.FRENCH);
    });

    it('preserves English on the next cold start', () => {
        rememberLanguage(Language.ENGLISH);
        expect(getInitialLanguage()).toBe(Language.ENGLISH);
    });

    // Choice C33 A (Hugo, 16 Nov 2026): a first start opens in French.
    it('opens in French on a first start, with no hint', () => {
        expect(getInitialLanguage()).toBe(Language.FRENCH);
    });

    it('opens in French when browser storage cannot be read', () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('Storage disabled');
        });
        expect(getInitialLanguage()).toBe(Language.FRENCH);
    });

    it('does not prevent a language switch when browser storage is full', () => {
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('Quota exceeded');
        });
        expect(() =>
            rememberLanguage(Language.FRENCH)
        ).not.toThrow();
    });
});
