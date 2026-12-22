import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { ControlsResume } from './controls-resume';

/**
 * « Reprise à 1:23:45 », « Recommencer depuis le début » and ×, for 10 s
 * when the player resumed a title (C143 a) — the old player's bandeau, low on
 * the left above the dock, where nothing else of the controls stands. Like
 * « Passer le générique », it stays while idle controls fade.
 */
@Component({
    selector: 'app-player-resume-offer',
    templateUrl: './player-resume-offer.component.html',
    styleUrl: './player-resume-offer.component.scss',
    imports: [MatIconModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'player-resume-offer',
        role: 'status',
        'data-test-id': 'player-resume-offer',
        '[class.player-resume-offer--compact]': 'compact()',
    },
})
export class PlayerResumeOfferComponent {
    readonly resume = input.required<ControlsResume>();
    readonly compact = input(false);
}
