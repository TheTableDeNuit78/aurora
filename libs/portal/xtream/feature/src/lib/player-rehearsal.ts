import { DOCUMENT } from '@angular/common';
import {
    ApplicationRef,
    type ComponentRef,
    createComponent,
    createEnvironmentInjector,
    EnvironmentInjector,
    type Injector,
} from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import {
    HtmlVideoPlayerComponent,
    provideWebPlayerSharedControls,
} from '@iptvnator/ui/playback';

/**
 * The box nobody sees, as the grid's (`grid-rehearsal.ts`): laid out by the
 * browser, never drawn, out of reach of the keyboard and of a voice. Inert:
 * the player's own keys stay dead in it.
 */
const BOX =
    'position:fixed;top:0;left:0;width:960px;height:540px;overflow:hidden;visibility:hidden;contain:strict;pointer-events:none;z-index:-1';

/** Any player of his: his film, his channel, the one kept in small. */
const HIS_PLAYER = 'app-web-player-view, app-html-video-player';

/**
 * 5-FICHE-PREMIER-FILM-OUVERT-120MS-F5: the first film of a session showed its
 * picture later than the next ones, its player drawn for the first time. So
 * the player is drawn once while nobody waits, with no film in it: nothing is
 * asked of anyone, nothing plays, and no other part of the app is told of it
 * (that is `WebPlayerViewComponent`'s, never drawn here). Whatever goes wrong
 * here is dropped: the click draws the player as before.
 */
export async function rehearsePlayer(
    injector: Injector,
    idle: () => Promise<void>
): Promise<void> {
    const app = injector.get(ApplicationRef);
    const page = injector.get(DOCUMENT);
    const environmentInjector = createEnvironmentInjector(
        [provideWebPlayerSharedControls()],
        injector.get(EnvironmentInjector)
    );
    const box = page.createElement('div');
    box.style.cssText = BOX;
    box.setAttribute('inert', '');
    box.dataset['rehearsal'] = '';
    box.setAttribute('aria-hidden', 'true');

    let player: ComponentRef<HtmlVideoPlayerComponent> | undefined;
    // He clicks: the player he asked for is the only one there.
    let clicked = false;
    const clicks = injector.get(Router).events.subscribe((event) => {
        if (event instanceof NavigationStart) {
            clicked = true;
            box.remove();
        }
    });
    try {
        const steps = [
            () => {
                player = createComponent(HtmlVideoPlayerComponent, {
                    environmentInjector,
                    hostElement: box,
                });
                player.setInput('isLive', false);
                // Gone, it would take the page's media keys with it, and
                // Android's buttons off what plays (`ControlsMediaKeys`).
                player.setInput('shortcutsEnabled', false);
                page.body.append(box);
            },
            () => {
                if (player) app.attachView(player.hostView);
                app.tick();
            },
            // Laid out by the browser meanwhile, then thrown away.
            () => undefined,
        ];
        for (const step of steps) {
            await idle();
            if (clicked || page.querySelector(HIS_PLAYER)) break;
            step();
        }
    } catch {
        // Nobody waits for it.
    }
    clicks.unsubscribe();
    player?.destroy();
    // A player never attached would leave its box behind.
    box.remove();
    environmentInjector.destroy();
}
