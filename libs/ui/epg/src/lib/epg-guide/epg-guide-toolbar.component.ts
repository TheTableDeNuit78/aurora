import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip, MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgDateNavigationDirection } from '../epg-date';
import { EpgGuideCountPipe } from './epg-guide-count.pipe';
import {
    EPG_GUIDE_SPAN_DEFAULT,
    EPG_GUIDE_ZOOM_MAX,
    EPG_GUIDE_ZOOM_MIN,
    EPG_GUIDE_ZOOM_STEP,
    EpgGuideDensity,
    EpgGuideSpan,
} from './epg-guide-layout.util';
import { EpgGuideScope } from './epg-guide-source';

/** C65 A (1): the maquette's spans (`guide-tv.html:273`), in its order. */
const GUIDE_SPAN_OPTIONS: readonly {
    hours: EpgGuideSpan;
    labelKey: string;
}[] = [
    { hours: 1, labelKey: 'EPG.GUIDE.SPAN_1H' },
    { hours: 2.5, labelKey: 'EPG.GUIDE.SPAN_2H30' },
    { hours: 5, labelKey: 'EPG.GUIDE.SPAN_5H' },
];

/** Gives each bar's ids their own number. */
let nextToolbarId = 0;

/**
 * Guide toolbar: day stepper, the time span shown, the one field (channel
 * filter and, when the host supports it, programme search), "Now", and the
 * round « Affichage » menu (scope, "Only with EPG", density).
 * Purely presentational — every control reports through an output and the
 * guide shell owns the state.
 */
@Component({
    selector: 'app-epg-guide-toolbar',
    imports: [
        DatePipe,
        EpgGuideCountPipe,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './epg-guide-toolbar.component.html',
    styleUrl: './epg-guide-toolbar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EpgGuideToolbarComponent {
    readonly dayMs = input.required<number>();
    readonly isToday = input(false);
    readonly currentLocale = input('en');
    readonly scopes = input<EpgGuideScope[]>([]);
    readonly scopeId = input('');
    readonly onlyWithEpg = input(false);
    readonly coverageLoaded = input(false);
    readonly coverageStatus = input<'idle' | 'loading' | 'error'>('idle');
    readonly density = input<EpgGuideDensity>('comfortable');
    // IPTVnator's zoom slider (`zoom`, `zoomChange`, `zoomMin/Max/Step`,
    // `onZoomInput`) is no longer drawn since C65 A (1) — the spans below
    // replace it — and kept: nothing is deleted (Hugo, 15 Nov 2026 at 05:17).
    readonly zoom = input(EPG_GUIDE_ZOOM_MIN);
    readonly spanHours = input<EpgGuideSpan>(EPG_GUIDE_SPAN_DEFAULT);
    readonly filter = input('');
    readonly searchEnabled = input(false);
    readonly searchQuery = input('');
    readonly shownCount = input(0);
    readonly totalCount = input(0);

    readonly stepDay = output<EpgDateNavigationDirection>();
    readonly jumpNow = output<void>();
    readonly scopeChange = output<string>();
    readonly onlyWithEpgChange = output<boolean>();
    readonly densityChange = output<EpgGuideDensity>();
    readonly zoomChange = output<number>();
    readonly spanChange = output<EpgGuideSpan>();
    readonly filterChange = output<string>();
    readonly searchQueryChange = output<string>();

    readonly zoomMin = EPG_GUIDE_ZOOM_MIN;
    readonly zoomMax = EPG_GUIDE_ZOOM_MAX;
    readonly zoomStep = EPG_GUIDE_ZOOM_STEP;
    readonly spanOptions = GUIDE_SPAN_OPTIONS;

    readonly scopeLabel = computed(
        () =>
            this.scopes().find((scope) => scope.id === this.scopeId())?.label ??
            ''
    );
    // IPTVnator's round density button (`densityIcon`, `densityLabelKey`) is
    // no longer drawn since C65 A (3) — « Affichage » holds a « Compact
    // rows » switch — and kept: nothing is deleted.
    readonly densityIcon = computed(() =>
        this.density() === 'comfortable' ? 'density_medium' : 'density_small'
    );
    readonly densityLabelKey = computed(() =>
        this.density() === 'comfortable'
            ? 'EPG.GUIDE.DENSITY_COMPACT'
            : 'EPG.GUIDE.DENSITY_COMFORTABLE'
    );
    /** The coverage's loading or failure, as the bar used to show it. */
    readonly coverageStatusKey = computed(() =>
        this.coverageStatus() === 'loading' ? 'EPG.FETCH_EPG' : 'EPG.ERROR'
    );
    /**
     * Under « Only with EPG », and its description: what it does, the bar's
     * old tooltip, or the coverage's loading or failure while it is off.
     */
    readonly onlyWithEpgNoteKey = computed(() =>
        this.coverageStatus() === 'idle'
            ? 'EPG.GUIDE.ONLY_WITH_EPG_HINT'
            : this.coverageStatusKey()
    );
    readonly onlyWithEpgNoteId = `guide-toolbar-epg-note-${nextToolbarId++}`;

    // `mat-icon-button` makes the button a component: read its element.
    private readonly displayButton = viewChild.required('displayButton', {
        read: ElementRef<HTMLButtonElement>,
    });
    private readonly displayTrigger = viewChild.required('displayButton', {
        read: MatMenuTrigger,
    });
    private readonly displayTooltip = viewChild.required('displayButton', {
        read: MatTooltip,
    });
    private stopWakingDisplayTooltip: (() => void) | null = null;
    /**
     * The quiet below, bound in the template with the trigger's `menuOpen`
     * (`[matTooltipDisabled]`): the binding never turns the tooltip back on
     * behind it, and `a11y:menu-tooltips` reads the menu's silence there.
     */
    protected readonly displayTooltipQuiet = signal(false);

    constructor() {
        inject(DestroyRef).onDestroy(() => this.stopWakingDisplayTooltip?.());
    }

    /**
     * TESTS.md, Guide TV, « Échap deux fois » (seen in the app on 20 Nov 2026
     * at 01:05): the menu hands the focus back to « Affichage » as it closes
     * and, the pointer resting there, Chrome sends the button a `mouseenter`
     * but no `mousemove` (measured at 01:07). Its tooltip came back and took
     * the next Escape — MatTooltip prevents and stops it —, so closing the
     * guide took three. It stays quiet from the menu opening until, the menu
     * closed, the pointer really moves on the button (it then shows, as a
     * hover does), leaves it, or the focus does. The listeners live only that
     * long: a template `(mousemove)` would run change detection on every move.
     */
    quietDisplayTooltip(): void {
        if (this.stopWakingDisplayTooltip) return;
        const tooltip = this.displayTooltip();
        const button = this.displayButton().nativeElement;
        const events = ['mousemove', 'mouseleave', 'focusout'] as const;
        const wake = (event: Event) => {
            // The menu's backdrop covering the button and the focus going
            // into its panel do not count.
            if (this.displayTrigger().menuOpen) return;
            this.stopWakingDisplayTooltip?.();
            this.displayTooltipQuiet.set(false);
            tooltip.disabled = false;
            if (event.type === 'mousemove') tooltip.show();
        };
        this.displayTooltipQuiet.set(true);
        tooltip.disabled = true;
        for (const type of events) button.addEventListener(type, wake);
        this.stopWakingDisplayTooltip = () => {
            for (const type of events) button.removeEventListener(type, wake);
            this.stopWakingDisplayTooltip = null;
        };
    }

    toggleDensity(): void {
        this.densityChange.emit(
            this.density() === 'comfortable' ? 'compact' : 'comfortable'
        );
    }

    /**
     * C65 A (3): the two switches of « Affichage ». Their click stops before
     * the menu panel's, which closes it (`MatMenu`, `(click)` on its panel),
     * so the switch is seen moving and the other one stays at hand.
     */
    switchOnlyWithEpg(event: Event): void {
        event.stopPropagation();
        this.onlyWithEpgChange.emit(!this.onlyWithEpg());
    }

    switchDensity(event: Event): void {
        event.stopPropagation();
        this.toggleDensity();
    }

    onZoomInput(event: Event): void {
        this.zoomChange.emit((event.target as HTMLInputElement).valueAsNumber);
    }

    onFilterInput(event: Event): void {
        this.filterChange.emit((event.target as HTMLInputElement).value);
    }

    onSearchInput(event: Event): void {
        this.searchQueryChange.emit((event.target as HTMLInputElement).value);
    }

    /**
     * C65 A (2): the maquette's one field (`guide-tv.html:274`) — its words
     * filter the channels by name and, when the host can, search the
     * programmes. The two fields' handlers above stay (nothing is deleted).
     */
    onFieldInput(event: Event): void {
        this.emitField((event.target as HTMLInputElement).value);
    }

    onFieldEscape(event: Event): void {
        this.onEscape(event, this.filter() || this.searchQuery(), (value) =>
            this.emitField(value)
        );
    }

    clearField(): void {
        this.emitField('');
    }

    private emitField(value: string): void {
        this.filterChange.emit(value);
        if (this.searchEnabled()) {
            this.searchQueryChange.emit(value);
        }
    }

    /**
     * The guide's keyboard controller ignores keys typed into inputs, so Esc
     * is handled here: it first clears a non-empty field, and only blurs an
     * already-empty one so the next Esc reaches the guide and closes it.
     */
    onFilterEscape(event: Event): void {
        this.onEscape(event, this.filter(), (value) =>
            this.filterChange.emit(value)
        );
    }

    onSearchEscape(event: Event): void {
        this.onEscape(event, this.searchQuery(), (value) =>
            this.searchQueryChange.emit(value)
        );
    }

    private onEscape(
        event: Event,
        value: string,
        clear: (value: string) => void
    ): void {
        if (value.length > 0) {
            event.stopPropagation();
            clear('');
            return;
        }
        (event.target as HTMLElement | null)?.blur();
    }
}
