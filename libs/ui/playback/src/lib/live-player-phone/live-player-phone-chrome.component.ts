import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    TemplateRef,
    ViewContainerRef,
    ViewEncapsulation,
    inject,
    viewChild,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { InlinePlayerFullscreen } from '../portal-inline-player/inline-player-fullscreen';
import { InlinePlayerMiniComponent } from '../portal-inline-player/inline-player-mini.component';
import { LivePlayerPhoneDirective } from './live-player-phone.directive';

/**
 * 3R-TEL-LECTEUR-DIRECT-F5 and 3R-TEL-MINI-DIRECT-F5 — what lies over
 * Direct's player on a phone (`LivePlayerPhoneDirective`, on its parent): big,
 * ‹ and the channel's name on top (`lecteur.html:707-709`); small, the mini's
 * layer with the « Direct » pill, without −10 s nor +10 s
 * (`mini-lecteur.html:151`). Nothing on the PC.
 *
 * 3R-TEL-LECTEUR-DIRECT-CADENAS-F5 — the lock in the top row's corner
 * (`lecteur.html:711`), left of the controls' own corner (ⓘ…), as the
 * fiches' (`portal-inline-player.component.html`); locked, a layer over the
 * whole player and its round; in fullscreen, both go inside the fullscreen
 * element (`InlinePlayerFullscreen`, 3R-TEL-CADENAS-PLEIN-ECRAN-F5).
 *
 * Its sheet is global (`ViewEncapsulation.None`): it lays out the parent's
 * element, which belongs to Direct's own template — every rule sits under
 * `.live-player-phone`, inside the phone's two queries.
 */
@Component({
    selector: 'app-live-player-phone-chrome',
    templateUrl: './live-player-phone-chrome.component.html',
    styleUrl: './live-player-phone.scss',
    encapsulation: ViewEncapsulation.None,
    imports: [
        InlinePlayerMiniComponent,
        MatIcon,
        MatIconButton,
        NgTemplateOutlet,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'live-player-phone__chrome' },
})
export class LivePlayerPhoneChromeComponent {
    protected readonly player = inject(LivePlayerPhoneDirective);
    private readonly fullscreenLock =
        viewChild<TemplateRef<unknown>>('fullscreenLock');
    private readonly lockAnchor = viewChild('lockAnchor', {
        read: ViewContainerRef,
    });
    /** In fullscreen, the lock goes in (the controls' fullscreen element). */
    protected readonly fullscreen = new InlinePlayerFullscreen({
        stage: () =>
            this.player.active() && !this.player.mini()
                ? this.player.miniLink.element
                : null,
        template: () => this.fullscreenLock(),
        anchor: () => this.lockAnchor(),
    });
}
