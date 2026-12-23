import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
    Injector,
    input,
    output,
    signal,
    ViewEncapsulation,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';

/** The last move, for the screen reader: the line and its new place. */
interface OrderMove<Key extends string> {
    readonly key: Key;
    readonly place: number;
}

/**
 * Lines he puts in his own order, each moved by its two arrows, then
 * « Remettre l'ordre d'origine »: the top bar's screens in Appearance (idea
 * 4, 4-20) and the rails of Home in Dashboard (idea 195). It holds no order:
 * the page hands it the staged one and stages the new one, so Discard and
 * the reset show at once.
 */
@Component({
    selector: 'app-settings-order-list',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatTooltipModule,
        TranslateModule,
    ],
    templateUrl: './settings-order-list.component.html',
    styleUrl: './_bar-order.scss',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsOrderListComponent<Key extends string> {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly injector = inject(Injector);

    /** The whole staged order, the lines not shown included. */
    readonly order = input.required<readonly Key[]>();
    /** The lines the list shows, in that order. */
    readonly shown = input.required<readonly Key[]>();
    readonly origin = input.required<readonly Key[]>();
    readonly labelKeys = input.required<Readonly<Record<Key, string>>>();
    /** Before « -list », « -item », « -up-… », « -down-… » and « -reset ». */
    readonly testId = input.required<string>();
    readonly labelledBy = input.required<string>();
    readonly describedBy = input.required<string>();
    readonly orderChange = output<Key[]>();

    readonly moved = signal<OrderMove<Key> | null>(null);
    readonly isOrigin = computed(
        () => JSON.stringify(this.order()) === JSON.stringify(this.origin())
    );

    /**
     * Swaps a line with its shown neighbour (a hidden one — Téléchargements
     * off the PC, a rail switched off — keeps its place), then keeps the
     * keyboard on the moved line: on the same arrow, or the other one once it
     * reached an end.
     */
    move(key: Key, step: -1 | 1): void {
        const shown = this.shown();
        const from = shown.indexOf(key);
        const neighbour = shown[from + step];
        if (from === -1 || neighbour === undefined) return;
        const order = [...this.order()];
        // Both places read before either is written: once the first is,
        // the neighbour's name stands twice and `indexOf` finds the wrong one.
        const at = order.indexOf(key);
        const to = order.indexOf(neighbour);
        order[at] = neighbour;
        order[to] = key;
        this.orderChange.emit(order);
        this.moved.set({ key, place: from + step + 1 });
        afterNextRender(() => this.focusMove(key, step), {
            injector: this.injector,
        });
    }

    reset(): void {
        this.moved.set(null);
        this.orderChange.emit([...this.origin()]);
    }

    private focusMove(key: Key, step: -1 | 1): void {
        const item = this.host.nativeElement.querySelector(
            `[data-order-key="${key}"]`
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
