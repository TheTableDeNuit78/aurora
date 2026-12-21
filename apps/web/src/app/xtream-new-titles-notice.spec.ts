import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    openXtreamNewTitlesToast,
    type NewTitlesOnScreen,
    type NewTitlesToastDeps,
} from './xtream-new-titles-notice';

/*
 * 3R-NOUVEAUTES-MESSAGE-RESTE (C369 2 B; Hugo, 5 Dec 2026 at 19:51: « go »):
 * the new titles' toast with Material itself — its overlay, its timers, the
 * toast that takes its place —; only the router and the playback are fakes.
 */

const NEW = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';
const translate = {
    instant: (key: string, params?: Record<string, string | number>) =>
        params === undefined ? key : [key, ...Object.values(params)].join('|'),
};
const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('the new titles toast, with Material (3R-NOUVEAUTES-MESSAGE-RESTE)', () => {
    let bar: MatSnackBar;
    let router: { navigateByUrl: jest.Mock };
    let play: () => void;

    const deps = (): NewTitlesToastDeps => ({
        snackBar: { resolve: async () => bar },
        translate,
        router,
        whenPlaying: () =>
            new Promise<void>((resolve) => {
                play = resolve;
            }),
    });
    const words = () =>
        document
            .querySelector('[data-test-id="xtream-new-titles-toast"]')
            ?.textContent?.trim() ?? null;
    const click = (id: string) =>
        (
            document.querySelector(`[data-test-id="${id}"]`) as HTMLElement
        ).click();
    /** Material's enter and exit, without animations: its 200 ms timers. */
    const settle = async () => {
        TestBed.tick();
        await wait(250);
        TestBed.tick();
    };
    /** Whether `gone` has settled yet, and how. */
    const state = (toast: NewTitlesOnScreen) => {
        const seen: { value?: boolean } = {};
        void toast.gone.then((value) => (seen.value = value));
        return seen;
    };

    beforeEach(() => {
        router = { navigateByUrl: jest.fn().mockResolvedValue(true) };
        play = () => undefined;
        bar = TestBed.inject(MatSnackBar);
    });

    afterEach(async () => {
        bar.dismiss();
        await settle();
        TestBed.resetTestingModule();
    });

    it('stays, without a duration; its words follow the passes; its cross closes it, as Hugo did', async () => {
        const toast = await openXtreamNewTitlesToast(deps(), {
            movies: 2,
            series: 0,
        });
        await settle();
        expect(words()).toBe(`${NEW}.MOVIES_MANY|2`);
        expect(
            bar._openedSnackBarRef?.containerInstance.snackBarConfig.duration
        ).toBe(0);

        // A later pass's 3 series: the same toast says them all.
        toast?.say({ movies: 2, series: 3 });
        await settle();
        expect(words()).toBe(
            `${NEW}.BOTH|${NEW}.MOVIES_MANY|2|${NEW}.SERIES_MANY|3`
        );

        click('xtream-new-titles-toast-close');
        await expect(toast?.gone).resolves.toBe(true);
        await settle();
        expect(words()).toBeNull();
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('« Voir » opens the « Nouveautés » page and closes it, as Hugo did', async () => {
        const toast = await openXtreamNewTitlesToast(deps(), {
            movies: 0,
            series: 1,
        });
        await settle();
        click('xtream-new-titles-toast-view');
        await expect(toast?.gone).resolves.toBe(true);
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/new-titles'
        );
    });

    it('another toast of the app takes its place: gone, not by Hugo, once that one is gone', async () => {
        const toast = await openXtreamNewTitlesToast(deps(), {
            movies: 1,
            series: 0,
        });
        await settle();
        const seen = state(toast as NewTitlesOnScreen);

        const other = bar.open('Retiré de l’Accueil', 'Annuler');
        await settle();
        expect(words()).toBeNull();
        expect(seen.value).toBeUndefined();

        other.dismiss();
        await settle();
        expect(seen.value).toBe(false);
    });

    it('a playback that starts closes it at once, not by Hugo', async () => {
        const toast = await openXtreamNewTitlesToast(deps(), {
            movies: 1,
            series: 0,
        });
        await settle();
        play();
        await settle();
        expect(words()).toBeNull();
        await expect(toast?.gone).resolves.toBe(false);
    });
});
