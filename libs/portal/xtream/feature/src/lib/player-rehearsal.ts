import { DOCUMENT } from '@angular/common';
import {
    ApplicationRef,
    ChangeDetectionStrategy,
    Component,
    type ComponentRef,
    createComponent,
    createEnvironmentInjector,
    EnvironmentInjector,
    type Injector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import {
    HtmlVideoPlayerComponent,
    LivePlayerPhoneChromeComponent,
    LivePlayerPhoneDirective,
    MiniPlayerService,
    playerPhoneMedia,
    provideWebPlayerSharedControls,
    rehearseHls,
} from '@iptvnator/ui/playback';

/**
 * The box nobody sees, as the grid's (`grid-rehearsal.ts`): laid out by the
 * browser, never drawn, out of reach of the keyboard and of a voice. Inert:
 * the player's own keys stay dead in it.
 */
const BOX =
    'position:fixed;top:0;left:0;overflow:hidden;visibility:hidden;contain:strict;pointer-events:none;z-index:-1;';

/** Any player of his: his film, his channel, the one kept in small. */
const HIS_PLAYER = 'app-web-player-view, app-html-video-player';

const nothing = () => undefined;

/**
 * The app's mini-player is never told of a player nobody asked for: it would
 * write its own step in the page's history, and take Android's back.
 */
const NO_MINI = {
    state: signal('off').asReadonly(),
    client: signal(null).asReadonly(),
    box: signal(null).asReadonly(),
    pc: { kept: () => null, gesture: () => null },
    open: nothing,
    release: nothing,
    holdBack: nothing,
    expand: nothing,
    unpark: () => false,
    shrink: () => false,
};

/** A channel's player as a phone has it: the whole screen, its name on top. */
@Component({
    selector: 'app-phone-channel-rehearsal',
    imports: [LivePlayerPhoneChromeComponent, LivePlayerPhoneDirective],
    template: `
        <div appLivePlayerPhone="rehearsal" livePlayerTitle="Aurora">
            <ng-content />
            <app-live-player-phone-chrome />
        </div>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class PhoneChannelRehearsalComponent {}

interface Drawing {
    readonly parent: HTMLElement;
    readonly size: string;
    /** What it puts in its box, the player first. */
    readonly make: (box: HTMLElement) => ComponentRef<unknown>[];
    /** Done while the browser lays it out. */
    readonly meanwhile?: () => void;
}

/**
 * 5-FICHE-PREMIER-FILM-OUVERT-120MS-F5: the first film of a session showed its
 * picture later than the next ones, its player drawn for the first time. So
 * the player is drawn once while nobody waits, with no film in it: nothing is
 * asked of anyone, nothing plays, and no other part of the app is told of it
 * (that is `WebPlayerViewComponent`'s, never drawn here). Whatever goes wrong
 * here is dropped: the click draws the player as before.
 *
 * 5-TEL-OUVRIR-CHAINE-LENT-F5: a phone then draws a channel's too, which has
 * the whole screen, its own sheets and its own row on top. That box stands
 * beside the page's body: the rules that look for a big player in it
 * (`workspace-shell-bottom-bar.component.scss`) never see this one.
 */
export async function rehearsePlayer(
    injector: Injector,
    idle: () => Promise<void>
): Promise<void> {
    const page = injector.get(DOCUMENT);
    const environmentInjector = createEnvironmentInjector(
        [
            provideWebPlayerSharedControls(),
            { provide: MiniPlayerService, useValue: NO_MINI },
        ],
        injector.get(EnvironmentInjector)
    );
    const film: Drawing = {
        parent: page.body,
        size: 'width:960px;height:540px',
        make: (box) => [player(box, environmentInjector, false)],
    };
    const phoneChannel: Drawing = {
        parent: page.documentElement,
        size: 'width:100vw;height:100vh',
        make: (box) => {
            const stage = page.createElement('div');
            stage.style.cssText =
                'flex:1 1 auto;width:100%;height:100%;min-width:0;min-height:0';
            return [
                player(stage, environmentInjector, true),
                createComponent(PhoneChannelRehearsalComponent, {
                    environmentInjector,
                    hostElement: box,
                    projectableNodes: [[stage]],
                }),
            ];
        },
        meanwhile: () => rehearseHls(page),
    };
    const onPhone = runInInjectionContext(
        environmentInjector,
        playerPhoneMedia
    );
    for (const drawing of onPhone() ? [film, phoneChannel] : [film]) {
        if (!(await drawOnce(injector, idle, drawing))) break;
    }
    environmentInjector.destroy();
}

function player(
    hostElement: HTMLElement,
    environmentInjector: EnvironmentInjector,
    isLive: boolean
): ComponentRef<HtmlVideoPlayerComponent> {
    const made = createComponent(HtmlVideoPlayerComponent, {
        environmentInjector,
        hostElement,
    });
    made.setInput('isLive', isLive);
    // Gone, it would take the page's media keys with it, and Android's
    // buttons off what plays (`ControlsMediaKeys`).
    made.setInput('shortcutsEnabled', false);
    return made;
}

/** False once he clicked, or once a player of his is there: no other drawing. */
async function drawOnce(
    injector: Injector,
    idle: () => Promise<void>,
    { parent, size, make, meanwhile = nothing }: Drawing
): Promise<boolean> {
    const app = injector.get(ApplicationRef);
    const page = injector.get(DOCUMENT);
    const box = page.createElement('div');
    box.style.cssText = BOX + size;
    box.setAttribute('inert', '');
    box.dataset['rehearsal'] = '';
    box.setAttribute('aria-hidden', 'true');

    let made: ComponentRef<unknown>[] = [];
    // He clicks: the player he asked for is the only one there.
    let free = true;
    const clicks = injector.get(Router).events.subscribe((event) => {
        if (event instanceof NavigationStart) {
            free = false;
            box.remove();
        }
    });
    try {
        const steps = [
            () => {
                made = make(box);
                parent.append(box);
            },
            () => {
                for (const part of made) app.attachView(part.hostView);
                app.tick();
            },
            // Laid out by the browser meanwhile, then thrown away.
            meanwhile,
        ];
        for (const step of steps) {
            await idle();
            free = free && !page.querySelector(HIS_PLAYER);
            if (!free) break;
            step();
        }
    } catch {
        // Nobody waits for it.
        free = false;
    }
    clicks.unsubscribe();
    for (const part of made) part.destroy();
    // A player never attached would leave its box behind.
    box.remove();
    return free;
}
