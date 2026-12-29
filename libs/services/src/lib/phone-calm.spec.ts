import { TestBed } from '@angular/core/testing';
import { oncePhoneRests, PHONE_CALM } from './phone-calm';

describe('PHONE_CALM', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    /** As `phone.js`: the state first, then the word. */
    const say = (order: string, calm: boolean) => {
        page.AuroraPhone = { tell: jest.fn(), calm };
        window.dispatchEvent(
            new CustomEvent('aurora:app', { detail: { order, args: [calm] } })
        );
    };

    afterEach(() => {
        TestBed.resetTestingModule();
        delete page.AuroraPhone;
    });

    it('is what the app said before the page’s code came, then follows it', () => {
        page.AuroraPhone = { tell: jest.fn(), calm: true };
        const calm = TestBed.inject(PHONE_CALM);
        expect(calm()).toBe(true);
        say('calm', false);
        expect(calm()).toBe(false);
        // Another order says nothing of it.
        say('media', true);
        expect(calm()).toBe(false);
        say('calm', true);
        expect(calm()).toBe(true);

        TestBed.resetTestingModule();
        say('calm', false);
        expect(calm()).toBe(true);
    });

    it('is never so in a browser', () => {
        const calm = TestBed.inject(PHONE_CALM);
        expect(calm()).toBe(false);
        say('calm', true);
        expect(calm()).toBe(false);
    });

    // The mobile app, 4.76.
    it('lets what can wait run at once, or once the phone rests, one time', () => {
        const run = jest.fn();
        // A browser, then a phone at rest.
        oncePhoneRests(run);
        say('calm', false);
        oncePhoneRests(run);
        expect(run).toHaveBeenCalledTimes(2);

        say('calm', true);
        oncePhoneRests(run);
        say('calm', true);
        // Only its own word tells it.
        say('media', false);
        expect(run).toHaveBeenCalledTimes(2);
        say('calm', false);
        expect(run).toHaveBeenCalledTimes(3);
        say('calm', true);
        say('calm', false);
        expect(run).toHaveBeenCalledTimes(3);
    });
});
