import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    inject,
    Injector,
    input,
    output,
    signal,
    ViewEncapsulation,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    BAR_SCREEN_DEFAULT_ORDER,
    type BarScreenKey,
    CoverSize,
    normalizeBarOrder,
} from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { fingerPhone, touchPhone } from '@iptvnator/workspace/shell/util';
import { CoverSizeOption } from './settings.models';
import { markSectionForCheckOnFormEvents } from './settings-section-form-render';
import { SettingChangedDirective } from './setting-changed.directive';

/** Each screen of the top bar by the name the bar writes. */
export const BAR_SCREEN_LABEL_KEYS: Readonly<Record<BarScreenKey, string>> = {
    home: 'WORKSPACE.SHELL.BAR.HOME',
    movies: 'WORKSPACE.SHELL.BAR.MOVIES',
    series: 'WORKSPACE.SHELL.BAR.SERIES',
    live: 'WORKSPACE.SHELL.BAR.LIVE',
    favorites: 'WORKSPACE.SHELL.BAR.FAVORITES',
    downloads: 'WORKSPACE.SHELL.BAR.DOWNLOADS',
    history: 'WORKSPACE.SHELL.BAR.HISTORY',
};

/** The last move, for the screen reader: the screen and its new place. */
interface BarScreenMove {
    readonly key: BarScreenKey;
    readonly place: number;
}

@Component({
    selector: 'app-settings-appearance-section',
    imports: [
        SettingChangedDirective,
        ReactiveFormsModule,
        MatButtonModule,
        MatFormFieldModule,
        MatIconModule,
        MatSelectModule,
        MatSlideToggleModule,
        MatTooltipModule,
        TranslateModule,
        RadioGroupDirective,
        RadioOptionDirective,
    ],
    // The phone's cover-size select is a <mat-form-field>: the app's defaults
    // per component, never in the root injector (ui:form-field-defaults).
    providers: [provideFormFieldDefaults()],
    templateUrl: './settings-appearance-section.component.html',
    styleUrls: ['./_theme-picker.scss', './_bar-order.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { style: 'display: contents' },
})
export class SettingsAppearanceSectionComponent {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly injector = inject(Injector);
    private readonly runtime = inject(RuntimeCapabilitiesService);

    readonly form = input.required<FormGroup>();
    readonly coverSizeOptions = input.required<CoverSizeOption[]>();
    readonly selectCoverSize = output<CoverSize>();
    /** The top bar's new order (idea 4, 4-20), staged by the facade. */
    readonly barOrderChange = output<BarScreenKey[]>();

    readonly barScreenLabelKeys = BAR_SCREEN_LABEL_KEYS;
    readonly barScreenMoved = signal<BarScreenMove | null>(null);

    /**
     * A phone held upright shows the size and a chevron, its four steps
     * hidden (the phone's mock-up, reglages.html:130-134, `.cache-tel`): the
     * choice opens from the line, like the other choices there. Its bottom
     * bar keeps the mock-up's four screens: no order to choose there.
     */
    readonly phone = touchPhone();
    /**
     * That phone without a stylus nor a mouse: the titles always stay under
     * the covers there (`CoverTitlesService`), so their switch would change
     * nothing (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c).
     */
    readonly fingerPhone = fingerPhone();

    constructor() {
        markSectionForCheckOnFormEvents(this.form);
    }

    /** The chosen notch of the cover-size slider (0 = the smallest); the
     * section re-renders on every form event, so this follows Discard. */
    coverSizeStep(): number {
        const value = this.form().value.coverSize;
        return Math.max(
            0,
            this.coverSizeOptions().findIndex(
                (option) => option.value === value
            )
        );
    }

    /**
     * The screens the list shows, in the staged order: « Téléchargements »
     * only where the bar has it (the PC app). The section re-renders on
     * every form event, so this follows Discard and the reset.
     */
    barScreens(): BarScreenKey[] {
        return normalizeBarOrder(this.form().value.barOrder).filter(
            (key) => key !== 'downloads' || this.runtime.supportsDownloads
        );
    }

    isDefaultBarOrder(): boolean {
        return (
            JSON.stringify(normalizeBarOrder(this.form().value.barOrder)) ===
            JSON.stringify(BAR_SCREEN_DEFAULT_ORDER)
        );
    }

    /**
     * Swaps a screen with its shown neighbour (a hidden one, Téléchargements
     * off the PC, keeps its place), then keeps the keyboard on the moved
     * screen: on the same arrow, or the other one once it reached an end.
     */
    moveBarScreen(key: BarScreenKey, step: -1 | 1): void {
        const shown = this.barScreens();
        const from = shown.indexOf(key);
        const neighbour = shown[from + step];
        if (from === -1 || neighbour === undefined) return;
        const order = normalizeBarOrder(this.form().value.barOrder);
        // Both places read before either is written: once the first is,
        // the neighbour's name stands twice and `indexOf` finds the wrong one.
        const at = order.indexOf(key);
        const to = order.indexOf(neighbour);
        order[at] = neighbour;
        order[to] = key;
        this.barOrderChange.emit(order);
        this.barScreenMoved.set({ key, place: from + step + 1 });
        afterNextRender(() => this.focusMove(key, step), {
            injector: this.injector,
        });
    }

    resetBarOrder(): void {
        this.barScreenMoved.set(null);
        this.barOrderChange.emit([...BAR_SCREEN_DEFAULT_ORDER]);
    }

    private focusMove(key: BarScreenKey, step: -1 | 1): void {
        const item = this.host.nativeElement.querySelector(
            `[data-bar-screen="${key}"]`
        );
        const same = item?.querySelector<HTMLButtonElement>(
            `[data-move="${step < 0 ? 'up' : 'down'}"]`
        );
        const other = item?.querySelector<HTMLButtonElement>(
            `[data-move="${step < 0 ? 'down' : 'up'}"]`
        );
        (same && !same.disabled ? same : other)?.focus();
    }
}
