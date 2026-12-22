import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
    input,
    viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { NavigationEnd, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { filter } from 'rxjs';
import { pageRescueDetail } from './page-rescue-detail';

/**
 * 4-30 (Idée 68 ; Hugo, 9 Dec 2026 at 20:50 : « Si une page plante : un écran
 * avec l'explication, « Réessayer » et « Recharger », au lieu d'une page
 * blanche. ») — what the shell's `@boundary` shows in place of a page whose
 * view threw: the explanation, « Réessayer » (the boundary's `$reset`: a new
 * outlet, which shows the route the router kept), « Recharger l'app » and the
 * technical detail, folded.
 *
 * Better than the old app's ErrorBoundary (whole window, reset on the route
 * key only): the bars and the column stay alive around it, any navigation
 * brings the page back (the router keeps the new route in the outlet's
 * context, a fresh outlet shows it), and a focus the crash dropped on the body
 * comes to the title, never taken from a field.
 *
 * Its look is that card's (C531, RELEVE.md § E n° 3): the amber warning
 * triangle, the title, the words, « Réessayer » as the main button and the
 * detail under them — no more IPTVnator's broken TV.
 */
@Component({
    selector: 'app-workspace-page-rescue',
    imports: [MatIconModule, TranslatePipe],
    templateUrl: './workspace-page-rescue.component.html',
    styleUrl: './workspace-page-rescue.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspacePageRescueComponent {
    /** The boundary's `$error`. */
    readonly error = input<unknown>(null);
    /** The boundary's `$reset`. */
    readonly reset = input.required<() => void>();

    protected readonly detail = computed(() => pageRescueDetail(this.error()));

    private readonly document = inject(DOCUMENT);
    private readonly router = inject(Router);
    private readonly title =
        viewChild.required<ElementRef<HTMLElement>>('rescueTitle');
    /** The address the page crashed at: a navigation elsewhere retries. */
    private readonly crashedAt = this.router.url;

    constructor() {
        this.router.events
            .pipe(
                filter(
                    (event): event is NavigationEnd =>
                        event instanceof NavigationEnd
                ),
                takeUntilDestroyed()
            )
            .subscribe((event) => {
                if (event.urlAfterRedirects !== this.crashedAt) {
                    this.retry();
                }
            });
        afterNextRender(() => {
            const active = this.document.activeElement;
            if (active === null || active === this.document.body) {
                this.title().nativeElement.focus({ preventScroll: true });
            }
        });
    }

    retry(): void {
        this.reset()();
    }

    reload(): void {
        this.document.defaultView?.location.reload();
    }
}
