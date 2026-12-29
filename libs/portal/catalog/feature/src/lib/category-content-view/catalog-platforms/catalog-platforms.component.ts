import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { PortalCatalogPlatforms } from '@iptvnator/portal/shared/util';

/**
 * Idea 65 (Hugo, 22 Dec 2026, #2548): one button per platform under the title
 * of Films and Series; the one chosen keeps what it has in France and the
 * provider has too, the most popular first. The data are JustWatch's, through
 * TMDB: README.md names it, no screen does (Hugo, 28 Dec 2026, #3068).
 * Nothing without TMDB. A phone held upright has a pill and its sheet instead
 * (`catalog-phone-sheets.ts`).
 */
@Component({
    selector: 'app-catalog-platforms',
    imports: [TranslatePipe],
    template: `
        @if (platforms().options().length > 0) {
            @let chosen = platforms().chosen()?.key ?? null;
            <div
                class="catalog-platforms"
                role="group"
                data-test-id="catalog-platforms"
                [attr.aria-label]="'WORKSPACE.PLATFORMS.LABEL' | translate"
            >
                <button
                    type="button"
                    class="catalog-platforms__button"
                    data-platform=""
                    [class.is-on]="chosen === null"
                    [attr.aria-pressed]="chosen === null"
                    (click)="platforms().choose(null)"
                >
                    {{ 'WORKSPACE.PLATFORMS.ALL' | translate }}
                </button>
                @for (platform of platforms().options(); track platform.key) {
                    <button
                        type="button"
                        class="catalog-platforms__button"
                        [attr.data-platform]="platform.key"
                        [class.is-on]="chosen === platform.key"
                        [attr.aria-pressed]="chosen === platform.key"
                        (click)="platforms().choose(platform.key)"
                    >
                        {{ platform.label }}
                    </button>
                }
            </div>
        }
    `,
    styleUrl: './catalog-platforms.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CatalogPlatformsComponent {
    readonly platforms = input.required<PortalCatalogPlatforms>();
}
