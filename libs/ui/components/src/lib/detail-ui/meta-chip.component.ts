import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type MetaChipVariant = 'default' | 'rating' | 'status' | 'language';

/**
 * Pill meta chip shared by the VOD details hero and the dashboard hero
 * ("2026", "1 h 52 min", "★ 7.3", "Season 2", "Returning").
 *
 * A chip the keyboard can reach (the age rating, whose tooltip explains
 * it) projects a `<button class="meta-chip__facet">`; several values in one chip
 * (« Drama, Thriller ») are one run of text, `.meta-chip__list`.
 */
@Component({
    selector: 'app-meta-chip',
    template: '<ng-content />',
    styleUrl: './meta-chip.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'meta-chip',
        '[class.meta-chip--rating]': 'variant() === "rating"',
        '[class.meta-chip--status]': 'variant() === "status"',
        '[class.meta-chip--language]': 'variant() === "language"',
    },
})
export class MetaChipComponent {
    readonly variant = input<MetaChipVariant>('default');
}
