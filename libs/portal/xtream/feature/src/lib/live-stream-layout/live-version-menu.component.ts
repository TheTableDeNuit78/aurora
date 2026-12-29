import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import {
    getXtreamCatchupDays,
    isXtreamCatchupAvailable,
} from '@iptvnator/portal/shared/util';
import {
    type LiveLineRow,
    liveTwinKeyOf,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';

/** The version he picked, and the channel's line the menu was opened on. */
export interface LiveVersionChoice {
    readonly line: LiveLineRow;
    readonly row: LiveLineRow;
}

/**
 * Idea 44: the versions of a channel, under the « FHD » of its tile or its row.
 * One menu for a whole list: it opens under the button that asked, on the PC,
 * on a phone and in the fullscreen panel alike.
 */
@Component({
    selector: 'app-live-version-menu',
    imports: [
        MatIcon,
        MatMenuModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        TranslatePipe,
    ],
    template: `
        <div
            aria-hidden="true"
            class="live-version-menu-anchor"
            [style.left.px]="place().left"
            [style.top.px]="place().top"
            [matMenuTriggerFor]="menu"
            [matMenuTriggerRestoreFocus]="false"
            (menuClosed)="backToOpener()"
        ></div>
        <mat-menu
            #menu="matMenu"
            [aria-label]="'CHANNELS.CHOOSE_VERSION' | translate"
        >
            @for (option of options(); track option.row.xtream_id) {
                <button
                    mat-menu-item
                    type="button"
                    data-test-id="live-version-option"
                    [attr.data-live-channel]="played(option.row).xtream_id"
                    [appMenuItemRadio]="isShown(option.row)"
                    (click)="choose(option.row)"
                >
                    <mat-icon appMenuItemRadioCheck svgIcon="check" />
                    <span
                        >{{
                            (option.quality ||
                                ('CHANNELS.VERSION_NO_QUALITY' | translate)) +
                                (option.name ? ' · ' + option.name : '')
                        }}
                        @if (replayDays(option.row); as days) {
                            <span
                                class="live-version-replay"
                                data-test-id="live-version-replay"
                            >
                                <mat-icon
                                    class="live-version-replay-icon"
                                    svgIcon="history"
                                />
                                {{
                                    'CHANNELS.CATCHUP_AVAILABLE_DAYS'
                                        | translate: { days }
                                }}
                            </span>
                        }
                    </span>
                </button>
            }
        </mat-menu>
    `,
    styles: `
        :host {
            display: contents;
        }

        // A zero-size point the menu opens from, under its button.
        .live-version-menu-anchor {
            position: fixed;
            width: 0;
            height: 0;
            opacity: 0;
            pointer-events: none;
        }

        // Under the quality: the replay belongs to that version alone.
        .live-version-replay {
            display: flex;
            align-items: center;
            gap: 5px;
            font-size: 12px;
            line-height: 16px;
            opacity: 0.8;

            .live-version-replay-icon {
                width: 14px;
                height: 14px;
                margin: 0;
                color: inherit;
            }
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveVersionMenuComponent {
    private readonly store = inject(XtreamStore);
    private readonly trigger = viewChild.required(MatMenuTrigger);
    private readonly line = signal<LiveLineRow | null>(null);
    /** What takes the focus back: the button, or the tile around it. */
    private opener: HTMLElement | null = null;

    readonly chosen = output<LiveVersionChoice>();
    protected readonly place = signal({ left: 0, top: 0 });
    protected readonly options = computed(() => {
        const line = this.line();
        return line ? this.store.liveLines().optionsOf(line) : [];
    });

    /** Opens `line`'s versions under `button`. */
    open(line: LiveLineRow, button: HTMLElement): void {
        const { left, bottom } = button.getBoundingClientRect();
        this.place.set({ left, top: bottom + 4 });
        this.line.set(line);
        this.opener = button.closest('button, [tabindex]');
        // The anchor moves with its signal; open after it renders.
        queueMicrotask(() => {
            if (this.options().length > 0) this.trigger().openMenu();
        });
    }

    /** Two rows under one very same name are one version. */
    protected isShown(row: LiveLineRow): boolean {
        const line = this.line();
        return !!line && liveTwinKeyOf(row) === liveTwinKeyOf(line);
    }

    /**
     * How far back its replay goes, 0 without one. The line shows one version:
     * when only a sister has a replay, nothing else would say so.
     */
    protected replayDays(row: object): number {
        return isXtreamCatchupAvailable(row) ? getXtreamCatchupDays(row) : 0;
    }

    /** What a click on `row` plays: the line itself for the version it shows. */
    protected played(row: LiveLineRow): LiveLineRow {
        return (this.isShown(row) && this.line()) || row;
    }

    protected choose(row: LiveLineRow): void {
        const line = this.line();
        if (line) this.chosen.emit({ line, row: this.played(row) });
    }

    protected backToOpener(): void {
        if (this.opener?.isConnected) {
            this.opener.focus({ preventScroll: true });
        }
        this.opener = null;
    }
}
