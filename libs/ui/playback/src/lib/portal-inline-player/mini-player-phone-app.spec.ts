import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { historySettled } from './history.spec-helpers';
import { MiniPlayerClient, MiniPlayerService } from './mini-player.service';

function player(desktop = false): MiniPlayerClient {
    const element = document.createElement('app-portal-inline-player');
    element.appendChild(document.createElement('video'));
    document.body.appendChild(element);
    return {
        element,
        desktop: () => desktop,
        close: jest.fn(),
        seekBy: jest.fn(),
        togglePlay: jest.fn(),
    };
}

// The app turns the phone and hides the time on this word alone.
describe('MiniPlayerService in the phone app', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    let tell: jest.Mock;

    const start = (): MiniPlayerService => {
        TestBed.configureTestingModule({ providers: [provideRouter([])] });
        return TestBed.inject(MiniPlayerService);
    };
    const settled = () => TestBed.inject(ApplicationRef).tick();

    beforeEach(() => {
        tell = jest.fn();
        page.AuroraPhone = { tell };
    });

    afterEach(async () => {
        await historySettled();
        TestBed.inject(MiniPlayerService).close();
        await historySettled();
        TestBed.resetTestingModule();
        document.body.replaceChildren();
        delete page.AuroraPhone;
    });

    it('tells the app each time the big player comes and goes, once', () => {
        const mini = start();
        settled();
        expect(tell).not.toHaveBeenCalled();

        mini.open(player());
        settled();
        settled();
        expect(tell.mock.calls).toEqual([['player', true]]);

        // Small, the page is on screen again: upright, the time in sight.
        mini.shrink();
        settled();
        expect(tell.mock.calls.slice(1)).toEqual([['player', false]]);

        mini.expand();
        settled();
        mini.close();
        settled();
        expect(tell.mock.calls.slice(2)).toEqual([
            ['player', true],
            ['player', false],
        ]);
    });

    // C417: the lock holds Back whole. The app asks before the gesture, so
    // the history does not move, where a browser has to put the entry back.
    it('locked, gives Back to the lock alone, until it opens or its player goes', () => {
        /** Android's Back (`phone.js`); true: the page took it. */
        const back = () =>
            !window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    cancelable: true,
                    detail: { order: 'takeBack', args: [] },
                })
            );
        const mini = start();
        const big = player();
        mini.open(big);
        const { length, state } = history;
        const blocked = jest.fn();
        mini.holdBack(big, blocked);

        expect(back()).toBe(true);
        expect(back()).toBe(true);
        expect(blocked).toHaveBeenCalledTimes(2);
        expect(mini.state()).toBe('full');
        expect(history.length).toBe(length);
        expect(history.state).toEqual(state);

        mini.holdBack(big, null);
        expect(back()).toBe(false);

        mini.holdBack(big, blocked);
        mini.release(big);
        expect(back()).toBe(false);
        expect(blocked).toHaveBeenCalledTimes(2);
    });

    it('says nothing when a player takes the place of another', () => {
        const mini = start();
        mini.open(player());
        settled();
        mini.open(player());
        settled();
        expect(tell.mock.calls).toEqual([['player', true]]);
    });

    it('says nothing of a player in its page (a mouse), nor in a browser', () => {
        const mini = start();
        mini.open(player(true));
        settled();
        expect(mini.state()).toBe('full');
        expect(tell).not.toHaveBeenCalled();

        mini.close();
        TestBed.resetTestingModule();
        delete page.AuroraPhone;
        const browser = start();
        browser.open(player());
        settled();
        expect(browser.state()).toBe('full');
        expect(tell).not.toHaveBeenCalled();
    });
});
