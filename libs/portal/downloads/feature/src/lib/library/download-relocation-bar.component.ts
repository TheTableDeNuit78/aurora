import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { injectByteSizeText } from '@iptvnator/services';
import type { ElectronDownloadRelocationProgress } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * A copy to another disk under way (idea 145): the film on its way, the bytes
 * of the whole lot, « Arrêter ». A move on one disk is instant and never shows
 * it. Not a live region: it is told four times a second.
 */
@Component({
    selector: 'app-download-relocation-bar',
    imports: [TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <div class="relocation" data-test-id="downloads-relocation">
            <span class="relocation__title" id="downloads-relocation-title">{{
                'DOWNLOADS.RELOCATE.MOVING' | translate: { title: title() }
            }}</span>
            <span
                class="relocation__bytes"
                data-test-id="downloads-relocation-bytes"
                >{{ 'DOWNLOADS.BYTES_OF' | translate: bytes() }}</span
            >
            <button
                type="button"
                class="relocation__stop"
                data-test-id="downloads-relocation-stop"
                (click)="stopped.emit()"
            >
                {{ 'DOWNLOADS.RELOCATE.STOP' | translate }}
            </button>
            <span
                class="relocation__gauge"
                role="progressbar"
                aria-labelledby="downloads-relocation-title"
                aria-valuemin="0"
                aria-valuemax="100"
                [attr.aria-valuenow]="percent()"
            >
                <span
                    class="relocation__fill"
                    [style.transform]="'scaleX(' + ratio() + ')'"
                ></span>
            </span>
        </div>
    `,
    styles: `
        .relocation {
            position: relative;
            display: flex;
            flex: none;
            align-items: center;
            gap: 14px;
            margin: 0 var(--downloads-gutter, 24px) 16px;
            padding: 10px 12px 12px 16px;
            overflow: hidden;
            border: 1px solid var(--app-downloads-line, var(--app-separator));
            border-radius: 12px;
            background: var(--app-downloads-row-bg, var(--app-widget-bg));
            color: var(--app-downloads-ink, var(--app-heading-color));
            font-size: 14px;
        }

        .relocation__title {
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .relocation__bytes {
            margin-left: auto;
            color: var(--app-downloads-dim, var(--app-muted-color));
            font-size: 13px;
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
        }

        .relocation__stop {
            flex: none;
            padding: 5px 9px;
            border: 1px solid var(--app-downloads-line, var(--app-separator));
            border-radius: 9px;
            background: transparent;
            color: inherit;
            cursor: pointer;
            font: inherit;
            font-size: 13px;
        }

        .relocation__stop:hover {
            background: var(--app-downloads-hover, var(--app-card-hover-bg));
        }

        .relocation__gauge {
            position: absolute;
            right: 0;
            bottom: 0;
            left: 0;
            height: 3px;
            background: var(--app-downloads-line, var(--app-separator));
        }

        .relocation__fill {
            display: block;
            height: 100%;
            background: var(--app-downloads-accent, var(--app-selection-color));
            transform-origin: left;
        }
    `,
})
export class DownloadRelocationBarComponent {
    readonly progress = input.required<ElectronDownloadRelocationProgress>();
    readonly title = input('');
    readonly stopped = output<void>();

    private readonly sizeText = injectByteSizeText();
    protected readonly bytes = computed(() => {
        const { movedBytes, totalBytes } = this.progress();
        return {
            done: this.sizeText(movedBytes),
            total: this.sizeText(totalBytes),
        };
    });
    protected readonly ratio = computed(() => {
        const { movedBytes, totalBytes } = this.progress();
        return totalBytes > 0 ? Math.min(movedBytes / totalBytes, 1) : 0;
    });
    protected readonly percent = computed(() => Math.floor(this.ratio() * 100));
}
