import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import type { DetailIconButtonTone } from './detail-icon-button.component';

/** External-player launch feedback carried by the primary button. */
export type DetailActionButtonState = 'idle' | 'launching' | 'stop';

/**
 * A text action of the details row. `primary` is the light call to action:
 * play icon plus a two-line label ("Continue" / "S02E03 · 18m left"), the
 * same surface as the dashboard hero's primary (`light-primary-button`
 * mixin). `secondary` is the ghost text button beside it ("Trailer").
 *
 * H26 4-5 (Hugo, 26 Nov 2026 at 23:48: « mettre en favoris je le trouve pas
 * […] mettre vu ou autre les trucs vraiment utiles »): a secondary can be a
 * toggle too — « ☆ Favoris », « ✓ Vu », « ✓ Saison vue » — its word always
 * shown, its glyph in the toggle's accent once on (the star's yellow, the
 * watched green), `aria-pressed` set, and its full action (« Retirer des
 * favoris ») as its tooltip — and as its accessible name only when that name
 * holds the shown word (WCAG 2.5.3: « Favoris » in « Ajouter aux favoris »).
 * « Season watched » is not in « Mark season as watched (6) » (« Saison vue »,
 * « Marquer vue »): that one keeps its word as its name and gives the action
 * as `tooltip`, which describes it.
 */
@Component({
    selector: 'app-detail-action-button',
    imports: [MatIcon, MatTooltip],
    templateUrl: './detail-action-button.component.html',
    styleUrl: './detail-action-button.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    // On a phone held upright, the sheet's row gives the primary its whole
    // width and lays the others out as rounds: it reads which is which here.
    host: { '[attr.data-variant]': 'variant()' },
})
export class DetailActionButtonComponent {
    readonly variant = input<'primary' | 'secondary'>('primary');
    readonly label = input.required<string>();
    /** Second, smaller line: episode code, time left, duration. */
    readonly meta = input<string | null>(null);
    /** What the one-line label leaves out (the episode's title), on hover. */
    readonly tooltip = input<string | null>(null);
    readonly icon = input('play_arrow');
    readonly state = input<DetailActionButtonState>('idle');
    readonly disabled = input(false);
    readonly testId = input<string | null>(null);
    /** A toggle's accent once on (H26 4-5). */
    readonly tone = input<DetailIconButtonTone>('none');
    readonly active = input(false);
    /** Set for toggles; `null` leaves `aria-pressed` off a plain action. */
    readonly pressedState = input<boolean | null>(null);
    /**
     * The full action, when the shown word is shorter (« Favoris ») and found
     * in it; otherwise pass the action as `tooltip`.
     */
    readonly ariaLabel = input<string | null>(null);
    readonly pulsing = input(false);
    /** Its answer is on its way (the launch says it by itself). */
    readonly busy = input(false);
    /** The id of the sentence saying why it is greyed. */
    readonly describedBy = input<string | null>(null);

    readonly pressed = output<void>();
}
