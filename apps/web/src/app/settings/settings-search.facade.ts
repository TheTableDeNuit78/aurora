import {
    afterNextRender,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    Injectable,
    Injector,
    Signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { injectTranslationTick } from '@iptvnator/services';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import {
    SettingsRevealRequest,
    SettingsSearchEntry,
    SettingsSearchService,
} from '@iptvnator/workspace/shell/util/settings-search';
import { map } from 'rxjs';

/** How long a revealed row keeps its highlight. */
export const SETTINGS_REVEAL_HIGHLIGHT_MS = 2400;
export const SETTINGS_REVEALED_CLASS = 'setting-item--revealed';

export interface SettingsRevealBinding {
    /** Section page currently rendered. */
    readonly activeSection: Signal<string>;
    /** True once the form is hydrated, so form-dependent rows exist. */
    readonly ready: Signal<boolean>;
}

/**
 * Settings page side of settings search. The page's own field writes the
 * term to the `q` query param (the bar has no field here, defect #20);
 * this facade turns it into ranked
 * results, publishes per-section match counts to the settings navigation,
 * and scrolls to and highlights a row that search asked
 * `SettingsSearchService` to reveal.
 */
@Injectable()
export class SettingsSearchFacade {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly settingsSearch = inject(SettingsSearchService);
    private readonly settingsCtx = inject(SettingsContextService);
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly injector = inject(Injector);
    private highlightTimeoutId: ReturnType<typeof setTimeout> | null = null;

    private readonly languageTick = injectTranslationTick();

    readonly query = toSignal(
        this.route.queryParamMap.pipe(
            map((params) => (params.get('q') ?? '').trim())
        ),
        { initialValue: '' }
    );
    readonly isSearching = computed(() => this.query().length > 0);
    readonly results = computed(() => {
        this.languageTick();
        return this.settingsSearch.search(this.query());
    });

    /** The rows this device draws (`data-setting-id`). */
    readonly shownRows = computed<ReadonlySet<string>>(
        () => new Set(this.settingsSearch.visibleEntries().map(({ id }) => id))
    );

    constructor() {
        effect(() => {
            if (!this.isSearching()) {
                this.settingsCtx.setMatchCounts(null);
                return;
            }

            const counts: Record<string, number> = {};
            for (const { entry } of this.results()) {
                counts[entry.section] = (counts[entry.section] ?? 0) + 1;
            }
            this.settingsCtx.setMatchCounts(counts);
        });

        // Each section's size, searching or not: rows that appear later
        // (server storage) count once their capability is known.
        effect(() => {
            const sizes: Record<string, number> = {};
            for (const entry of this.settingsSearch.visibleEntries()) {
                sizes[entry.section] = (sizes[entry.section] ?? 0) + 1;
            }
            this.settingsCtx.setSectionSizes(sizes);
        });

        inject(DestroyRef).onDestroy(() => {
            this.settingsCtx.setMatchCounts(null);
            this.settingsCtx.setSectionSizes(null);
            this.clearHighlightTimer();
        });
    }

    select(entry: SettingsSearchEntry): void {
        this.settingsSearch.reveal(entry);
    }

    /**
     * The page's own search fields (the summary's big field, a section's
     * « Chercher dans N réglages ») write the term to `q`, replacing the
     * entry, so Back keeps one entry per page.
     */
    setQuery(value: string): void {
        const term = value.trim();
        if (term === this.query()) {
            return;
        }
        void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { q: term || null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
        });
    }

    /**
     * Enter in the page's field: the best match opens, its row revealed —
     * what the header's field did on Settings before the page took the
     * search over (defect #20, `workspace-shell-search.service.ts`). The
     * reveal drops `q`, which empties the field. With no match, `q` (already
     * written as the person typed) and its results stay.
     */
    openBestMatch(value: string): void {
        const term = value.trim();
        if (!term) {
            return;
        }
        const [best] = this.settingsSearch.search(term, 1);
        if (best) {
            this.settingsSearch.reveal(best.entry);
        }
    }

    /** Starts handling reveal requests once the page can render them. */
    bindReveal({ activeSection, ready }: SettingsRevealBinding): void {
        effect(
            () => {
                const request = this.settingsSearch.pendingReveal();
                if (
                    !request ||
                    !ready() ||
                    this.isSearching() ||
                    activeSection() !== request.section
                ) {
                    return;
                }

                afterNextRender(() => this.revealRow(request), {
                    injector: this.injector,
                });
            },
            { injector: this.injector }
        );
    }

    private revealRow(request: SettingsRevealRequest): void {
        // A request superseded before this render is handled by its successor.
        if (this.settingsSearch.pendingReveal()?.nonce !== request.nonce) {
            return;
        }
        this.settingsSearch.completeReveal(request);

        const row =
            this.findRow(request.id) ??
            (request.fallbackId ? this.findRow(request.fallbackId) : null);
        if (!row) {
            return;
        }

        this.clearHighlight();
        row.scrollIntoView({
            block: 'center',
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
        // Moving focus to the row lets keyboard and screen-reader users
        // continue from the setting they searched for; Tab reaches its
        // control next.
        if (!row.hasAttribute('tabindex')) {
            row.setAttribute('tabindex', '-1');
        }
        row.focus({ preventScroll: true });
        row.classList.add(SETTINGS_REVEALED_CLASS);
        this.highlightTimeoutId = setTimeout(
            () => this.clearHighlight(),
            SETTINGS_REVEAL_HIGHLIGHT_MS
        );
    }

    /** `id` comes from the static registry (`[a-z0-9-]`), never from input. */
    private findRow(id: string): HTMLElement | null {
        return (this.host.nativeElement as HTMLElement).querySelector(
            `[data-setting-id="${id}"]`
        );
    }

    private clearHighlight(): void {
        this.clearHighlightTimer();
        (this.host.nativeElement as HTMLElement)
            .querySelectorAll(`.${SETTINGS_REVEALED_CLASS}`)
            .forEach((element) =>
                element.classList.remove(SETTINGS_REVEALED_CLASS)
            );
    }

    private clearHighlightTimer(): void {
        if (this.highlightTimeoutId !== null) {
            clearTimeout(this.highlightTimeoutId);
            this.highlightTimeoutId = null;
        }
    }
}

function prefersReducedMotion(): boolean {
    return (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
}
