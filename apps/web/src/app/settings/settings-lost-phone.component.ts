import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';

/**
 * « Téléphone perdu ? » in Settings → Backup, on the PC only (the mobile app,
 * 5.3): what to do, in order, once the phone or the tablet is gone. Closed
 * until asked for: four buttons for an emergency are not for every day.
 *
 * Aurora cannot close the app over there (C646 B): Android locks and wipes the
 * phone, the backup's new password cuts it off within the hour, and only the
 * provider can stop the account already in it. The backup's password comes
 * before the provider's, or the lost phone would be sent the new account.
 */
@Component({
    selector: 'app-settings-lost-phone',
    templateUrl: './settings-lost-phone.component.html',
    styles: `
        :host {
            display: grid;
            gap: 14px;
            justify-items: start;
        }
        .lost-phone__steps {
            display: grid;
            width: 100%;
            margin: 0;
            padding: 0;
            list-style: none;
            counter-reset: lost-phone;
        }
        .lost-phone__step {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 10px 14px;
            padding: 14px 0;
            border-top: 1px solid var(--settings-card-border);
            counter-increment: lost-phone;
        }
        .lost-phone__step:last-child {
            padding-bottom: 0;
        }
        .lost-phone__step::before {
            content: counter(lost-phone);
            flex: none;
            align-self: flex-start;
            width: 24px;
            border-radius: 999px;
            background: var(--settings-chip-bg);
            color: var(--settings-chip-fg);
            font-size: 12.5px;
            font-weight: 600;
            line-height: 24px;
            text-align: center;
        }
        .lost-phone__text {
            flex: 1 1 16rem;
            min-width: 0;
        }
        .lost-phone__text h5 {
            margin: 0;
            color: var(--app-heading-color);
            font-size: 14px;
            font-weight: 600;
            line-height: 24px;
        }
        .lost-phone__text p {
            margin: 2px 0 0;
            color: var(--settings-muted);
            font-size: 12.5px;
            line-height: 1.4;
            text-wrap: pretty;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule, RouterLink, TranslateModule],
})
export class SettingsLostPhoneComponent {
    /** This PC has the backup: its password can be changed from here. */
    readonly canChangePassword = input(false);
    /** The backup's card is at work: its buttons wait, and so does this one. */
    readonly busy = input(false);
    /** « Changer le mot de passe »: the card above has the box. */
    readonly changePassword = output<void>();

    readonly open = signal(false);
}
