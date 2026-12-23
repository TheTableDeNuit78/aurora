import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { phoneApp } from '@iptvnator/shared/interfaces';
import type { PlaylistType } from '../../add-playlist-menu/playlist-type';
import { WelcomeAccountComponent } from '../welcome-account/welcome-account.component';

export type EmptyStateType =
    'welcome-dashboard' | 'welcome-sources' | 'no-data';

@Component({
    selector: 'app-empty-state',
    templateUrl: './empty-state.component.html',
    styleUrls: [
        './empty-state.component.scss',
        './empty-state.welcome-restore.scss',
        './empty-state.responsive.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        // #2162: the welcome fills its page (empty-state.welcome-restore.scss).
        '[class.empty-state-host--welcome]': "type() !== 'no-data'",
    },
    imports: [
        MatButtonModule,
        MatIcon,
        NgTemplateOutlet,
        RouterLink,
        TranslatePipe,
        WelcomeAccountComponent,
    ],
})
export class EmptyStateComponent {
    /** The phone app takes the backup from Firebase, never a dropped file. */
    readonly isPhoneApp = phoneApp() !== null;

    readonly type = input.required<EmptyStateType>();

    readonly icon = input<string>('inbox');
    readonly titleKey = input<string>('');
    readonly titleParams = input<Record<string, unknown>>();
    readonly descriptionKey = input<string>('');
    readonly primaryActionLabelKey = input<string | null>(null);
    readonly secondaryActionLabelKey = input<string | null>(null);

    readonly addPlaylistClicked = output<PlaylistType | undefined>();
    readonly primaryActionClicked = output<void>();
    readonly secondaryActionClicked = output<void>();

    onAddPlaylist(type?: PlaylistType): void {
        this.addPlaylistClicked.emit(type);
    }

    onPrimaryAction(): void {
        this.primaryActionClicked.emit();
    }

    onSecondaryAction(): void {
        this.secondaryActionClicked.emit();
    }
}
