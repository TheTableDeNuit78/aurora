import { NgTemplateOutlet } from '@angular/common';
import {
    Component,
    TemplateRef,
    computed,
    input,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';

/**
 * Watch-state metadata block ("About the show / movie"). Rendered by
 * PortalDetailShellComponent below the episodes slot so the hero metadata
 * stays reachable while the player occupies the hero position.
 *
 * Degradation rule: anything missing simply is not rendered — no "N/A"
 * placeholders. A poster URL that fails to load counts as missing. Chips and credits are stamped from the host-provided
 * *appDetailTags / *appDetailMeta templates, so the host's own @if guards apply.
 */
@Component({
    selector: 'app-content-about',
    standalone: true,
    imports: [NgTemplateOutlet, TranslateModule],
    template: `
        <section class="about">
            <h3 class="about__heading">{{ 'PORTALS.ABOUT' | translate }}</h3>
            <div class="about__body">
                @if (visiblePosterUrl(); as poster) {
                    <img
                        class="about__poster"
                        [src]="poster"
                        [alt]="title() ?? ''"
                        loading="lazy"
                        (error)="failedPosterUrl.set(poster)"
                    />
                }
                <div class="about__info">
                    @if (title()) {
                        <div class="about__title-line">
                            <h4 class="about__title">{{ title() }}</h4>
                            &ngsp;
                            @if (titleSuffixTemplate(); as suffix) {
                                <ng-container [ngTemplateOutlet]="suffix" />
                            }
                        </div>
                    }
                    @if (tagsTemplate(); as tags) {
                        <div class="about__tags details__tags">
                            <ng-container [ngTemplateOutlet]="tags" />
                        </div>
                    }
                    @if (description()) {
                        <p class="about__description">{{ description() }}</p>
                    }
                    @if (creditsTemplate(); as credits) {
                        <div class="about__credits details__credits">
                            <ng-container [ngTemplateOutlet]="credits" />
                        </div>
                    }
                    @if (metaTemplate(); as meta) {
                        <div class="about__meta details__meta">
                            <ng-container [ngTemplateOutlet]="meta" />
                        </div>
                    }
                </div>
            </div>
        </section>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrls: ['./content-about.component.scss'],
})
export class ContentAboutComponent {
    readonly title = input<string>();
    readonly posterUrl = input<string>();
    readonly description = input<string>();
    /** What follows the title on its line, e.g. « (2026) ». */
    readonly titleSuffixTemplate = input<TemplateRef<unknown> | null>(null);
    readonly tagsTemplate = input<TemplateRef<unknown> | null>(null);
    /** « Réalisation : … » / « Avec : … », between the summary and the meta. */
    readonly creditsTemplate = input<TemplateRef<unknown> | null>(null);
    readonly metaTemplate = input<TemplateRef<unknown> | null>(null);

    // Keyed by URL so a different poster gets its own load attempt.
    protected readonly failedPosterUrl = signal<string | undefined>(undefined);
    protected readonly visiblePosterUrl = computed(() => {
        const url = this.posterUrl();
        return url && url !== this.failedPosterUrl() ? url : undefined;
    });
}
