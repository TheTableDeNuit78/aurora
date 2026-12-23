import {
    ChangeDetectionStrategy,
    Component,
    type ComponentRef,
    createComponent,
    type EnvironmentInjector,
    signal,
} from '@angular/core';
import type {
    ContentCertification,
    TmdbEnrichedCastMember,
} from '@iptvnator/shared/interfaces';
import {
    AgeRatingChipComponent,
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailCreditsTemplateDirective,
    DetailTagsTemplateDirective,
    DetailTitleSuffixTemplateDirective,
    MetaChipComponent,
    PortalDetailShellComponent,
    SimilarRailComponent,
    type SimilarRailItem,
    VodMoreMenuComponent,
    type VodMoreMenuSection,
} from '@iptvnator/ui/components';

/** One transparent pixel, in the address itself: nothing is asked for. */
const NO_PICTURE =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** The head, then its buttons, then the rows under it. */
export const SHEET_REHEARSAL_STEPS = 3;

/**
 * What a film's sheet draws, with made-up words, for `rehearseSheet` alone:
 * no route leads here and nobody ever sees it. It has no Back of its own and
 * does not claim the page's top (`backAvailable`, `underBar`).
 */
@Component({
    selector: 'app-sheet-rehearsal',
    imports: [
        AgeRatingChipComponent,
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailActionsTemplateDirective,
        DetailCreditsComponent,
        DetailCreditsTemplateDirective,
        DetailTagsTemplateDirective,
        DetailTitleSuffixTemplateDirective,
        MetaChipComponent,
        PortalDetailShellComponent,
        SimilarRailComponent,
        VodMoreMenuComponent,
    ],
    template: `
        <app-portal-detail-shell
            title="Aurora"
            kindLabel="Aurora"
            description="Aurora"
            contentKey="rehearsal"
            [posterUrl]="picture"
            [backdropUrl]="picture"
            [progress]="50"
            [backAvailable]="false"
            [underBar]="false"
        >
            <ng-template appDetailTitleSuffix>
                <span class="details__year">(2026)</span>
            </ng-template>
            <ng-template appDetailTags>
                <app-meta-chip variant="language">FR</app-meta-chip>
                <app-meta-chip variant="rating">8</app-meta-chip>
                <app-age-rating-chip [certifications]="certifications" />
            </ng-template>
            <ng-template appDetailCredits>
                <app-detail-credits [cast]="names" [directors]="names" />
            </ng-template>
            <ng-template appDetailActions>
                @if (step() > 1) {
                    <app-detail-action-button label="Aurora" meta="Aurora" />
                    <app-detail-action-button
                        variant="secondary"
                        icon="star_border"
                        tone="favorite"
                        label="Aurora"
                        [pressedState]="false"
                    />
                    <app-vod-more-menu label="Aurora" [sections]="sections" />
                }
            </ng-template>
            <div detail-extras>
                @if (step() > 2) {
                    <app-similar-rail title="Aurora" [items]="titles" />
                    <app-cast-crew-row
                        [headingId]="null"
                        [cast]="people"
                        [directors]="people"
                    />
                }
            </div>
        </app-portal-detail-shell>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SheetRehearsalComponent {
    /** How much of the sheet is drawn, from 1 to `SHEET_REHEARSAL_STEPS`. */
    readonly step = signal(1);

    protected readonly picture = NO_PICTURE;
    protected readonly names: readonly string[] = ['A', 'B', 'C', 'D'];
    protected readonly certifications: readonly ContentCertification[] = [
        { value: '12', countryCode: 'FR', source: 'tmdb' },
    ];
    protected readonly sections: readonly VodMoreMenuSection[] = [
        { items: [{ id: 'rehearsal', labelKey: 'CLOSE' }] },
    ];
    protected readonly titles: readonly SimilarRailItem[] = [
        {
            key: 'with-poster',
            title: 'FR - Aurora (2026)',
            posterUrl: NO_PICTURE,
            year: 2026,
        },
        { key: 'without', title: 'Aurora', posterUrl: null, year: null },
    ];
    protected readonly people: readonly TmdbEnrichedCastMember[] = [
        {
            name: 'Aurora',
            character: 'Aurora',
            profileUrl: NO_PICTURE,
            tmdbPersonId: 1,
        },
        { name: 'Aurora B', profileUrl: null },
    ];
}

type WhenIdle = (run: () => void) => void;

type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

const atNextIdle: WhenIdle = (run) => {
    const idle = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    if (idle) idle(run, { timeout: 5000 });
    else setTimeout(run);
};

/**
 * 3R-VERROUS-VITESSE-APRES-G22-F4 (Hugo, 23 Dec 2026 at 03:25: « Termine
 * impérativement la série 3. »): the first sheet of a session took 64 to 87
 * ms to show, the next ones 32 to 44. Its code was there already
 * (`warmXtreamSheets`), but none of it had run: about 800 functions were
 * prepared one by one between the click and the title (27 to 31 ms, trace of
 * the exe), and each template was drawn for the first time.
 *
 * So the sheet is drawn once with made-up words while nobody waits, outside
 * the page (never attached: nothing to see, to focus or to read aloud), then
 * thrown away. One idle moment per step, so that no step holds the page long.
 * Whatever goes wrong here is dropped: the click draws the sheet as before.
 */
export function rehearseSheet(
    environmentInjector: EnvironmentInjector,
    whenIdle: WhenIdle = atNextIdle
): void {
    let sheet: ComponentRef<SheetRehearsalComponent> | undefined;
    const drawNext = () => {
        try {
            if (sheet) {
                sheet.instance.step.update((step) => step + 1);
            } else {
                sheet = createComponent(SheetRehearsalComponent, {
                    environmentInjector,
                });
            }
            sheet.changeDetectorRef.detectChanges();
            if (sheet.instance.step() < SHEET_REHEARSAL_STEPS) {
                whenIdle(drawNext);
                return;
            }
        } catch {
            // Nobody waits for it.
        }
        sheet?.destroy();
    };
    whenIdle(drawNext);
}
