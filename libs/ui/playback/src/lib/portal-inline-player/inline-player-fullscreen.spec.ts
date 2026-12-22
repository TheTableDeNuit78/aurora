import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { InlinePlayerFullscreen } from './inline-player-fullscreen';

/**
 * `InlinePlayerFullscreen` alone (3R-TEL-CADENAS-PLEIN-ECRAN-F5; Stryker on
 * L, 8 Dec 2026: nothing proved that the player, once gone, stops following
 * `fullscreenchange` on the document — a listener left behind would keep a
 * dead player's signals alive and run on every fullscreen of the app).
 *
 * jsdom has no Fullscreen API: the document lends a `fullscreenElement` and
 * `fullscreenchange` is fired by hand, as Chrome does on the document.
 */
describe('InlinePlayerFullscreen alone', () => {
    let fullscreenElement: Element | null = null;
    let stage: HTMLElement;
    let inStage: HTMLElement;

    beforeAll(() => {
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: (): Element | null => fullscreenElement,
        });
    });

    afterAll(() => {
        delete (document as { fullscreenElement?: Element | null })
            .fullscreenElement;
    });

    beforeEach(() => {
        fullscreenElement = null;
        stage = document.createElement('div');
        inStage = document.createElement('div');
        stage.appendChild(inStage);
        document.body.appendChild(stage);
    });

    afterEach(() => {
        stage.remove();
        fullscreenElement = null;
    });

    function fullscreen(element: Element | null): void {
        fullscreenElement = element;
        document.dispatchEvent(new Event('fullscreenchange'));
    }

    /** Made in its own injector, which the test destroys as the player's. */
    function make(): {
        player: InlinePlayerFullscreen;
        injector: EnvironmentInjector;
    } {
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        const player = runInInjectionContext(
            injector,
            () =>
                new InlinePlayerFullscreen({
                    stage: () => stage,
                    template: () => undefined,
                    anchor: () => undefined,
                })
        );
        return { player, injector };
    }

    it('follows the fullscreen element while it sits in the stage', () => {
        const { player, injector } = make();

        fullscreen(inStage);
        expect(player.host()).toBe(inStage);

        fullscreen(null);
        expect(player.host()).toBeNull();
        injector.destroy();
    });

    it('a fullscreen outside the stage: no host', () => {
        const { player, injector } = make();
        const elsewhere = document.createElement('div');
        document.body.appendChild(elsewhere);

        fullscreen(elsewhere);

        expect(player.host()).toBeNull();
        elsewhere.remove();
        injector.destroy();
    });

    it('destroyed: fullscreen is no longer followed', () => {
        const { player, injector } = make();
        fullscreen(inStage);
        expect(player.host()).toBe(inStage);

        injector.destroy();
        fullscreen(null);

        // Still the last element seen: the document's listener is gone.
        expect(player.host()).toBe(inStage);
    });
});
