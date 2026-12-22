import { TestBed } from '@angular/core/testing';
import {
    FINGER_PHONE_MEDIA,
    fingerPhone,
    isTouchPhoneAnyWay,
    TOUCH_PHONE_LANDSCAPE_MEDIA,
    TOUCH_PHONE_MEDIA,
    touchPhone,
} from './touch-phone';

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

    it('touched by the finger alone: the same phone, nothing that hovers', () => {
        expect(FINGER_PHONE_MEDIA).toBe(
            `${TOUCH_PHONE_MEDIA} and (any-hover: none)`
        );
        install(true);
        const finger = TestBed.runInInjectionContext(() => fingerPhone());
        expect(asked).toEqual([FINGER_PHONE_MEDIA]);
        expect(finger()).toBe(true);
        // A stylus comes near, or the phone turns.
        query.turn(false);
        expect(finger()).toBe(false);
    });

    it('answers false where there is no matchMedia', () => {
        globalThis.matchMedia = undefined as unknown as typeof matchMedia;
        const phone = TestBed.runInInjectionContext(() => touchPhone());
        expect(phone()).toBe(false);
        const finger = TestBed.runInInjectionContext(() => fingerPhone());
        expect(finger()).toBe(false);
    });

    it('turned on its side, the same phone: its short side, now its height', () => {
        const touch = '(hover: none) and (pointer: coarse)';
        expect(TOUCH_PHONE_MEDIA.startsWith(touch)).toBe(true);
        expect(TOUCH_PHONE_LANDSCAPE_MEDIA.startsWith(touch)).toBe(true);
        const upright = /\(max-width: (\d+)px\)/.exec(TOUCH_PHONE_MEDIA)?.[1];
        expect(upright).toBe('699');
        expect(TOUCH_PHONE_LANDSCAPE_MEDIA).toContain(
            `(max-height: ${upright}px)`
        );
        expect(TOUCH_PHONE_LANDSCAPE_MEDIA).toContain(
            '(orientation: landscape)'
        );
        // A turned phone is wide: never a width.
        expect(TOUCH_PHONE_LANDSCAPE_MEDIA).not.toMatch(/width/);
    });

    it('a phone either way: upright or on its side, one question, read once', () => {
        install(true);
        expect(isTouchPhoneAnyWay()).toBe(true);
        // Either query answers (a media query list: the comma is an « or »).
        expect(asked).toEqual([
            `${TOUCH_PHONE_MEDIA}, ${TOUCH_PHONE_LANDSCAPE_MEDIA}`,
        ]);
        install(false);
        expect(isTouchPhoneAnyWay()).toBe(false);
    });

    it('never a phone where there is no matchMedia', () => {
        globalThis.matchMedia = undefined as unknown as typeof matchMedia;
        expect(isTouchPhoneAnyWay()).toBe(false);
    });
});
