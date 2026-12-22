import { TestBed } from '@angular/core/testing';
import { TOUCH_PHONE_MEDIA, touchPhone } from './touch-phone';

/** A media query list whose answer the test turns, like a phone rotated. */
class FakeMediaQueryList extends EventTarget {
    constructor(
        readonly media: string,
        public matches: boolean
    ) {
        super();
    }

    turn(matches: boolean): void {
        this.matches = matches;
        this.dispatchEvent(new Event('change'));
    }
}

describe('touchPhone() in the shell util', () => {
    const realMatchMedia = globalThis.matchMedia;
    let asked: string[];
    let query: FakeMediaQueryList;

    function install(matches: boolean): void {
        asked = [];
        query = new FakeMediaQueryList(TOUCH_PHONE_MEDIA, matches);
        globalThis.matchMedia = ((media: string) => {
            asked.push(media);
            return query as unknown as MediaQueryList;
        }) as typeof globalThis.matchMedia;
    }

    afterEach(() => {
        globalThis.matchMedia = realMatchMedia;
        TestBed.resetTestingModule();
    });

    it('asks the phone held upright, a mouse never answering it', () => {
        expect(TOUCH_PHONE_MEDIA).toBe(
            '(hover: none) and (pointer: coarse) and (max-width: 699px)'
        );
        install(true);
        const phone = TestBed.runInInjectionContext(() => touchPhone());
        expect(asked).toEqual([TOUCH_PHONE_MEDIA]);
        expect(phone()).toBe(true);
    });

    it('follows the phone when it turns, and stops listening with its owner', () => {
        install(false);
        const phone = TestBed.runInInjectionContext(() => touchPhone());
        expect(phone()).toBe(false);
        query.turn(true);
        expect(phone()).toBe(true);
        TestBed.resetTestingModule();
        query.turn(false);
        expect(phone()).toBe(true);
    });

    it('answers false where there is no matchMedia', () => {
        globalThis.matchMedia = undefined as unknown as typeof matchMedia;
        const phone = TestBed.runInInjectionContext(() => touchPhone());
        expect(phone()).toBe(false);
    });
});
