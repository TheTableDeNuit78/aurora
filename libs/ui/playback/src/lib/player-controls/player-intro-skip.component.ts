import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { ControlsIntro } from './controls-intro';

/**
 * « Passer le générique » during a known opening, and « Revoir le générique »
 * for a few seconds after the player skipped it by itself (idea 16). A frank
 * button, in the corner the "Up next" card takes at the end of the episode.
 * A short episode shows the card from its start: the button then stands
 * above the card instead of under it. Like the card, it stays while idle
 * controls fade.
 */
@Component({
    selector: 'app-player-intro-skip',
    templateUrl: './player-intro-skip.component.html',
    styleUrl: './player-intro-skip.component.scss',
    imports: [TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'player-intro-skip',
        '[class.player-intro-skip--compact]': 'compact()',
        '[class.player-intro-skip--above-card]': 'aboveCard()',
    },
})
export class PlayerIntroSkipComponent {
    readonly intro = input.required<ControlsIntro>();
    readonly compact = input(false);
    /** The "Up next" card shares the corner. */
    readonly aboveCard = input(false);
}
