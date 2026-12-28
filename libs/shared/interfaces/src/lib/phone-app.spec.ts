import { phoneApp, phoneSaysCopied } from './phone-app';

describe('phoneApp', () => {
    const page = globalThis as { AuroraPhone?: unknown };

    afterEach(() => {
        delete page.AuroraPhone;
    });

    it('is null in a browser, and for a name that is not the app', () => {
        expect(phoneApp()).toBeNull();
        for (const other of [null, 'app', {}, { tell: 'yes' }]) {
            page.AuroraPhone = other;
            expect(phoneApp()).toBeNull();
        }
    });

    it('is the app its own server put in the page, read at each call', () => {
        const tell = jest.fn();
        page.AuroraPhone = { tell };
        phoneApp()?.tell('player', true);
        expect(tell).toHaveBeenCalledWith('player', true);
    });

    it('leaves « Copié » to Android from its version 13, and to us elsewhere', () => {
        expect(phoneSaysCopied()).toBe(false);
        // An app from before says nothing of its Android.
        for (const [android, says] of [
            [undefined, false],
            [32, false],
            [33, true],
            [36, true],
        ]) {
            page.AuroraPhone = { tell: jest.fn(), android };
            expect(phoneSaysCopied()).toBe(says);
        }
    });
});
