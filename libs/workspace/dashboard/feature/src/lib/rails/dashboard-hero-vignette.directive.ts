import { DOCUMENT } from '@angular/common';
import {
    computed,
    DestroyRef,
    Directive,
    inject,
    input,
    linkedSignal,
    output,
    signal,
} from '@angular/core';
import { dashboardHeroVignetteUrl } from './dashboard-image-quality';

/**
 * A showcase thumbnail's picture at the size it is drawn: a title's wide TMDB
 * image asks for TMDB's small rendition of the same file — w300, sharp up to
 * 300 / 116 ≈ 2.586 device pixels per CSS pixel, w780 on a denser screen,
 * followed live (Windows' scale and another monitor change it) —, not
 * the `original` (2880 to 3840 px, 29 Nov 2026,
 * `notes/fenetre-5-travail/s2-14/sonde-2.json`) or `w1280` its backdrop draws.
 * A poster, a channel's logo or a provider's address is drawn as it is, only
 * trimmed.
 *
 * Should the small rendition fail, the thumbnail draws the picture itself —
 * the backdrop's, often already decoded — without reporting it: only the
 * picture's own failure is, so a missing small rendition never takes the
 * backdrop away.
 */
@Directive({
    selector: 'img[libHeroVignette]',
    host: {
        '[src]': 'src()',
        '(error)': 'onError()',
    },
})
export class DashboardHeroVignetteDirective {
    /** The slide's picture, as its backdrop draws it (trimmed). */
    readonly picture = input.required<string, string>({
        alias: 'libHeroVignette',
        transform: (picture: string) => picture.trim(),
    });
    /** Whether that picture is the title's wide image (not its poster). */
    readonly libHeroVignetteWide = input(false);
    /** The picture itself failed to load. */
    readonly libHeroVignetteFailed = output<void>();

    private readonly view = inject(DOCUMENT).defaultView;
    private readonly devicePixelRatio = signal(
        this.view?.devicePixelRatio || 1
    );
    private stopWatchingDensity: (() => void) | null = null;

    /** The small rendition failed; forgotten when the picture changes. */
    private readonly smallFailed = linkedSignal({
        source: this.picture,
        computation: () => false,
    });

    protected readonly src = computed(() => {
        const picture = this.picture();
        if (!this.libHeroVignetteWide() || this.smallFailed()) return picture;
        return (
            dashboardHeroVignetteUrl(picture, this.devicePixelRatio()) ??
            picture
        );
    });

    constructor() {
        this.watchDensity();
        inject(DestroyRef).onDestroy(() => this.stopWatchingDensity?.());
    }

    /**
     * Ends when the screen leaves its current density (Windows' scale, another
     * monitor), then watches the new one: a query matches one density.
     */
    private watchDensity(): void {
        const view = this.view;
        if (typeof view?.matchMedia !== 'function') return;
        const query = view.matchMedia(
            `(resolution: ${view.devicePixelRatio || 1}dppx)`
        );
        if (typeof query?.addEventListener !== 'function') return;
        const onChange = () => {
            query.removeEventListener('change', onChange);
            this.devicePixelRatio.set(view.devicePixelRatio || 1);
            this.watchDensity();
        };
        query.addEventListener('change', onChange);
        this.stopWatchingDensity = () =>
            query.removeEventListener('change', onChange);
    }

    protected onError(): void {
        if (this.src() !== this.picture()) {
            this.smallFailed.set(true);
            return;
        }
        this.libHeroVignetteFailed.emit();
    }
}
