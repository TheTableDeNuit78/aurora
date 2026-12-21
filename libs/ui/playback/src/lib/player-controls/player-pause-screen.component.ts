import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { PauseScreenView } from './controls-pause-screen';

/**
 * « Tu regardes » (idea 24): the darkened picture of a long pause, with the
 * title, the episode's line or the film's year, and the summary. Adapted
 * from the old player's pause screen (`.phPauseFiche`). It never takes the
 * pointer: a click on the picture still plays.
 */
@Component({
    selector: 'app-player-pause-screen',
    templateUrl: './player-pause-screen.component.html',
    styleUrl: './player-pause-screen.component.scss',
    imports: [TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'player-pause-screen',
        'data-test-id': 'player-pause-screen',
    },
})
export class PlayerPauseScreenComponent {
    readonly view = input.required<PauseScreenView>();
}
