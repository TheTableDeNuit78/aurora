import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';

/** Which accent an active icon button takes. */
export type DetailIconButtonTone = 'favorite' | 'watched' | 'done' | 'none';

/**
 * `row`: the 38 px square of the action row. `title`: a series' star under
 * its title, the old `.titleFav` — 30 px, and no hover of its own.
 */
export type DetailIconButtonPlacement = 'row' | 'title';

/**
 * 44px ghost icon button of the details action row (Favorites, Mark as
 * watched, Download, More). The label is both the tooltip and the accessible
 * name. A projected `[glyph]` (the download progress ring) replaces the icon.
 */
@Component({
    selector: 'app-detail-icon-button',
    imports: [MatIcon, MatTooltip],
    templateUrl: './detail-icon-button.component.html',
    styleUrl: './detail-icon-button.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetailIconButtonComponent {
    readonly label = input.required<string>();
    /**
     * Shown under it on a phone held upright, where no pointer ever brings the
     * tooltip: it is then a round with its word, as the row's others. Found in
     * the label, which stays its name (WCAG 2.5.3).
     */
    readonly word = input<string | null>(null);
    readonly icon = input<string | null>(null);
    readonly active = input(false);
    readonly tone = input<DetailIconButtonTone>('none');
    readonly placement = input<DetailIconButtonPlacement>('row');
    /** Set for toggles; `null` leaves `aria-pressed` off a plain action. */
    readonly pressedState = input<boolean | null>(null);
    readonly disabled = input(false);
    readonly pulsing = input(false);
    readonly testId = input<string | null>(null);

    readonly pressed = output<void>();
}
