/** @jest-environment jsdom */
import { keepPhoneAppPlace, phoneAppPlaceIn } from './phone-app-place';

describe('the place kept with a history entry', () => {
    const page = globalThis as { AuroraPhone?: unknown };

    beforeEach(() => {
        page.AuroraPhone = { tell: jest.fn() };
        history.replaceState({ navigationId: 3 }, '');
    });

    afterEach(() => delete page.AuroraPhone);

    it('keeps each place beside the others, and what the router wrote', () => {
        keepPhoneAppPlace('shell', { top: 40 });
        keepPhoneAppPlace('list', { top: 900 });
        keepPhoneAppPlace('shell', { top: 50 });

        expect(history.state.navigationId).toBe(3);
        expect(phoneAppPlaceIn(history.state, 'shell')).toEqual({ top: 50 });
        expect(phoneAppPlaceIn(history.state, 'list')).toEqual({ top: 900 });
    });

    it('starts from an entry with no state, and finds none in it', () => {
        history.replaceState(null, '');
        expect(phoneAppPlaceIn(history.state, 'list')).toBeNull();
        keepPhoneAppPlace('list', { top: 1 });
        expect(phoneAppPlaceIn(history.state, 'list')).toEqual({ top: 1 });
    });

    it('neither keeps nor finds anything in a browser', () => {
        keepPhoneAppPlace('list', { top: 1 });
        const { state } = history;
        delete page.AuroraPhone;
        expect(phoneAppPlaceIn(state, 'list')).toBeNull();
        keepPhoneAppPlace('list', { top: 2 });
        expect(history.state).toEqual(state);
    });
});
