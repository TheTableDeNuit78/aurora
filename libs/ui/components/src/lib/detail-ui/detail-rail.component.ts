import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    ElementRef,
    afterNextRender,
    inject,
    input,
    signal,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { DetailSectionHeaderComponent } from './detail-section-header.component';

const SCROLL_STEP_PX = 450;

/**
 * A details-page row: heading, optional count, previous/next buttons and a
 * horizontal scroller with a hidden scrollbar. Hosts project the cards.
 * The arrows only render while the content overflows.
 */
@Component({
    selector: 'app-detail-rail',
    imports: [DetailSectionHeaderComponent, MatIcon, TranslatePipe],
    templateUrl: './detail-rail.component.html',
    styleUrl: './detail-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetailRailComponent {
    readonly title = input.required<string>();
    readonly count = input<number | string | null>(null);
    readonly headingId = input<string | null>(null);

    readonly overflowing = signal(false);

    private readonly scroller =
        viewChild.required<ElementRef<HTMLElement>>('scroller');
    private readonly destroyRef = inject(DestroyRef);
    private readonly changes = inject(ChangeDetectorRef);

    constructor() {
        afterNextRender(() => this.observeOverflow());
    }

    scrollBy(direction: -1 | 1): void {
        this.scroller().nativeElement.scrollBy({
            left: direction * SCROLL_STEP_PX,
        });
    }

    private observeOverflow(): void {
        const element = this.scroller().nativeElement;
        const measure = () =>
            this.overflowing.set(element.scrollWidth > element.clientWidth + 1);
        if (typeof ResizeObserver === 'undefined') {
            measure();
            return;
        }
        // 5-FICHE-PLACES-LUES-AVANT-L-IMAGE-F5: the browser first tells the
        // size once it has laid the page out, before it draws it. Read here,
        // while the sheet is being built, it cost one layout more.
        const observer = new ResizeObserver(() => {
            const before = this.overflowing();
            measure();
            // The arrows in this very image, not in the next one.
            if (this.overflowing() !== before) this.changes.detectChanges();
        });
        observer.observe(element);
        const mutations = new MutationObserver(measure);
        mutations.observe(element, { childList: true, subtree: true });
        this.destroyRef.onDestroy(() => {
            observer.disconnect();
            mutations.disconnect();
        });
    }
}
