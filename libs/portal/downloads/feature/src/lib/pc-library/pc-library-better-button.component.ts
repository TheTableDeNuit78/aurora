import {
    ChangeDetectionStrategy,
    Component,
    effect,
    inject,
    input,
    linkedSignal,
} from '@angular/core';
import { Router } from '@angular/router';
import { CrossPortalSimilarService } from '@iptvnator/services';
import { DetailActionButtonComponent } from '@iptvnator/ui/components';
import { TranslatePipe } from '@ngx-translate/core';
import type {
    PcLibraryBetter,
    PcLibraryWanted,
} from './pc-library-better-quality';
import { PcLibraryBetterQualityService } from './pc-library-better-quality.service';

/**
 * « En 4K chez ton fournisseur », on the sheet of a film of his disk, whether
 * Aurora downloaded it or not. Put it last in its row: it comes later, and so
 * moves no button.
 */
@Component({
    selector: 'app-pc-library-better-button',
    imports: [DetailActionButtonComponent, TranslatePipe],
    template: `
        @if (better(); as found) {
            <app-detail-action-button
                class="better"
                variant="secondary"
                icon="auto_awesome"
                testId="pc-library-better"
                [label]="
                    (found.stated
                        ? 'DOWNLOADS.PC_FILE_SHEET.BETTER_STATED'
                        : 'DOWNLOADS.PC_FILE_SHEET.BETTER_ANNOUNCED'
                    ) | translate: { quality: found.quality }
                "
                [tooltip]="
                    'DOWNLOADS.PC_FILE_SHEET.BETTER_HINT'
                        | translate: { file: quality() }
                "
                (pressed)="open(found)"
            />
        }
    `,
    styles: `
        :host {
            display: contents;
        }

        /* On the phone, four rounds to a row, each its name under it: this
           name is long, and the row has two places left after « Vu » and
           « ⋯ ». */
        .better {
            grid-column: span 2;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcLibraryBetterButtonComponent {
    private readonly betterQuality = inject(PcLibraryBetterQualityService);
    private readonly accounts = inject(CrossPortalSimilarService);
    private readonly router = inject(Router);

    /** The film whose sheet is open: another one starts anew. */
    readonly film = input.required<number | string>();
    /** Null while its picture or its page is read, or when it is the best. */
    readonly wanted = input.required<PcLibraryWanted | null>();
    /** What his file is, « 1080p ». */
    readonly quality = input.required<string | null>();

    /** His provider's copy, once it is found. */
    protected readonly better = linkedSignal<
        number | string,
        PcLibraryBetter | null
    >({
        source: this.film,
        computation: () => null,
    });

    constructor() {
        effect((onCleanup) => {
            // Two files of one film may be looked for alike.
            this.film();
            const wanted = this.wanted();
            if (!wanted) return;
            let left = false;
            onCleanup(() => (left = true));
            void this.betterQuality.offer(wanted).then((better) => {
                if (!left) this.better.set(better);
            });
        });
    }

    /** Its sheet plays it, downloads it, and lists the other copies. */
    protected open(better: PcLibraryBetter): void {
        void this.router.navigate(this.accounts.buildLink(better), {
            state: { returnUrl: this.router.url },
        });
    }
}
