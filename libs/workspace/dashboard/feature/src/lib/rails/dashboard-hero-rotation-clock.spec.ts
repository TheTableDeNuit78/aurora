import {
    HERO_CLOCK_LAG_MS,
    HeroRotationClock,
    heroClockCatchUp,
} from './dashboard-hero-rotation-clock';

describe('HeroRotationClock', () => {
    it('counts the time since the title came, its pauses left out', () => {
        let now = 1000;
        const clock = new HeroRotationClock(() => now);

        now = 3000;
        expect(clock.elapsed()).toBe(2000);
        clock.setPaused(true);
        now = 13000;
        expect(clock.elapsed()).toBe(2000);
        clock.setPaused(false);
        now = 14000;
        expect(clock.elapsed()).toBe(3000);

        clock.restart(false);
        now = 14500;
        expect(clock.elapsed()).toBe(500);
    });

    it('starts a title shown while paused at zero, and keeps it there', () => {
        let now = 0;
        const clock = new HeroRotationClock(() => now);
        clock.restart(true);
        now = 5000;
        expect(clock.elapsed()).toBe(0);
        clock.setPaused(false);
        now = 6000;
        expect(clock.elapsed()).toBe(1000);
    });

    it('ignores a pause or a resume said twice', () => {
        let now = 0;
        const clock = new HeroRotationClock(() => now);
        clock.setPaused(true);
        now = 1000;
        clock.setPaused(true);
        now = 2000;
        clock.setPaused(false);
        clock.setPaused(false);
        now = 2500;
        expect(clock.elapsed()).toBe(500);
    });
});

describe('heroClockCatchUp', () => {
    it('moves a fill that fell behind to the time really spent', () => {
        // The title measured on 18 Nov 2026: 5 912 ms of fill at 7 109 ms.
        expect(heroClockCatchUp(4000, 2500, 6000)).toBe(4000);
        expect(heroClockCatchUp(7109, 5912, 6000)).toBe(6000);
    });

    it('ends a title whose time is up, however little fill is left', () => {
        expect(heroClockCatchUp(6010, 5990, 6000)).toBe(6000);
        expect(heroClockCatchUp(6000, 6000, 6000)).toBeNull();
    });

    it('leaves a fill on time, a frame or two behind, or ahead', () => {
        expect(heroClockCatchUp(3000, 3000, 6000)).toBeNull();
        expect(
            heroClockCatchUp(3000, 3000 - HERO_CLOCK_LAG_MS, 6000)
        ).toBeNull();
        expect(heroClockCatchUp(3000, 3400, 6000)).toBeNull();
    });

    it('does nothing without a fill time or an end', () => {
        expect(heroClockCatchUp(3000, null, 6000)).toBeNull();
        expect(heroClockCatchUp(3000, 1000, null)).toBeNull();
        expect(
            heroClockCatchUp(3000, 1000, Number.POSITIVE_INFINITY)
        ).toBeNull();
    });
});
