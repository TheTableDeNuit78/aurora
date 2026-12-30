import { DatePipe, NgTemplateOutlet } from '@angular/common';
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
import { InlinePlayerMiniDesktopComponent } from '../portal-inline-player/inline-player-mini-desktop.component';
import { LivePlayerPhoneDirective } from './live-player-phone.directive';

/**
 * 3R-TEL-LECTEUR-DIRECT-F5 and 3R-TEL-MINI-DIRECT-F5 — what lies over
 * Direct's player on a phone (`LivePlayerPhoneDirective`, on its parent): big,
 * ‹ and the channel's name on top (`lecteur.html:707-709`), under it what is
 * on and what comes next (APK-MOBILE.md, 3.35); small, the mini's
 * layer with the « Direct » pill, without −10 s nor +10 s
 * (`mini-lecteur.html:151`). On the PC, nothing while the channel plays in
 * its page; the PC's mini once the page is left (4b-1,
 * `InlinePlayerMiniDesktopComponent`).
 *
 * 3R-TEL-LECTEUR-DIRECT-CADENAS-F5 — the lock in the top row's corner
 * (`lecteur.html:711`), left of the controls' own corner, as the
 * fiches' (`portal-inline-player.component.html`); locked, a layer over the
 * whole player and its round; in fullscreen, both go inside the fullscreen
 * element (`InlinePlayerFullscreen`, 3R-TEL-CADENAS-PLEIN-ECRAN-F5).
 *
 * Its sheets are global (`ViewEncapsulation.None`): they lay out the
 * parent's element, which belongs to Direct's own template — the phone's
 * rules all sit under `.live-player-phone`, inside the phone's two queries;
 * the PC mini's (4b-1) under `.live-player-desktop--mini`, in their own sheet.
 */
@Component({
    selector: 'app-live-player-phone-chrome',
    templateUrl: './live-player-phone-chrome.component.html',
    styleUrls: ['./live-player-phone.scss', './live-player-desktop.scss'],
    encapsulation: ViewEncapsulation.None,
    imports: [
        DatePipe,
        InlinePlayerMiniComponent,
        InlinePlayerMiniDesktopComponent,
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
