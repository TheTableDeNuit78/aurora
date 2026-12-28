import { TestBed } from '@angular/core/testing';
import { startGuideAgeChecks } from './guide-age-checks';

const HOUR = 60 * 60 * 1000;

describe('startGuideAgeChecks', () => {
    const page = window as unknown as {
        electron?: { whenGameOver: () => Promise<boolean> };
    };
    const originalElectron = page.electron;
    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

    function start() {
        const check = jest.fn();
        TestBed.runInInjectionContext(() => startGuideAgeChecks(check));
        return check;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        page.electron = undefined;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        page.electron = originalElectron;
        jest.useRealTimers();
    });

    it('asks every hour, never at the launch, until destroyed', async () => {
        const check = start();
        await pass(HOUR - 1);
        expect(check).not.toHaveBeenCalled();
        await pass(1);
        expect(check).toHaveBeenCalledTimes(1);
        await pass(HOUR);
        expect(check).toHaveBeenCalledTimes(2);

        TestBed.resetTestingModule();
        await pass(2 * HOUR);
        expect(check).toHaveBeenCalledTimes(2);
    });

    // Idea 148, « Pendant un jeu, Aurora se fait oublier ».
    it('during a game, asks once, at the end of it, then an hour later', async () => {
        let over: (waited: boolean) => void = () => undefined;
        const whenGameOver = jest.fn(
            () => new Promise<boolean>((resolve) => (over = resolve))
        );
        page.electron = { whenGameOver };
        const check = start();
        await pass(3 * HOUR);
        expect(whenGameOver).toHaveBeenCalledTimes(1);
        expect(check).not.toHaveBeenCalled();

        over(true);
        await pass(0);
        expect(check).toHaveBeenCalledTimes(1);
        whenGameOver.mockResolvedValue(false);
        await pass(HOUR - 1);
        expect(check).toHaveBeenCalledTimes(1);
        await pass(1);
        expect(check).toHaveBeenCalledTimes(2);
    });

    it('destroyed during a game, asks nothing at its end', async () => {
        let over: (waited: boolean) => void = () => undefined;
        page.electron = {
            whenGameOver: () =>
                new Promise<boolean>((resolve) => (over = resolve)),
        };
        const check = start();
        await pass(HOUR);
        TestBed.resetTestingModule();
        over(true);
        await pass(0);
        expect(check).not.toHaveBeenCalled();
    });
});
