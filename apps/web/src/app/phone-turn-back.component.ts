import {
    ChangeDetectionStrategy,
    Component,
    ViewEncapsulation,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';
import { startPhoneBackCloses } from './phone-back-closes';

/**
 * 3R-TEL-VERTICAL-F5 (Hugo, 8 Dec 2026 at 13:04: « pour le téléphone,
 * faudrait verrouiller qu'il soit en vertical, pas d'horizontal, sauf pour le
 * lecteur » ; C411 B, C472 1): a phone turned on its side is asked to stand
 * up again. At the app's root, so it covers every screen: the workspace, the
 * start and the PC's sign-in page alike; fetched by a phone only
 * (`AppComponent.isPhone`). CSS alone shows it, under
 * `TOUCH_PHONE_LANDSCAPE_MEDIA` (its sheet, not encapsulated: its `:has()`
 * hides it under the phone's big player, a film lies down). Hidden from
 * screen readers: the page under it is still the one read. Never in the phone
 * app: Android itself keeps it upright there (`PhoneScreen.java`), and a half
 * of the screen, wider than it is high, is no phone on its side.
 *
 * The one piece a phone alone fetches, so what a phone alone needs starts
 * here too: Android's back closes what is open (`startPhoneBackCloses`).
 */
@Component({
    selector: 'app-phone-turn-back',
    template: `
        <mat-icon class="phone-turn-back__icon" svgIcon="smartphone" />
        <p class="phone-turn-back__title">
            {{ 'LAYOUT.TURN_PHONE_BACK_TITLE' | translate }}
        </p>
        <p class="phone-turn-back__text">
            {{ 'LAYOUT.TURN_PHONE_BACK_TEXT' | translate }}
        </p>
    `,
    styleUrl: './phone-turn-back.component.scss',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { 'aria-hidden': 'true', '[style.display]': 'display' },
    imports: [MatIcon, TranslatePipe],
})
export class PhoneTurnBackComponent {
    readonly display = phoneApp() ? 'none' : null;

    constructor() {
        startPhoneBackCloses();
    }
}
