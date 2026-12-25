import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
    viewChild,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenu, MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import {
    injectMenuAtPointer,
    type MenuPoint,
} from '../../menu-at-pointer/menu-at-pointer';

/** The pointer position a context menu opens at. */
export type ChannelContextMenuPoint = MenuPoint;

/**
 * The right-click menu of a channel row, shared by every channel list (M3U
 * views, Xtream and Stalker live lists, unified favorites and recents).
 *
 * The host keeps the channel the menu was opened for and its own handlers;
 * this component owns the anchor, the menu and its rows, which always come
 * in one order: Map EPG, Show details, View in a playlist, Hide this channel,
 * and Remove from history as a destructive row after a divider.
 */
@Component({
    selector: 'app-channel-context-menu',
    imports: [MatDividerModule, MatIconModule, MatMenuModule, TranslatePipe],
    templateUrl: './channel-context-menu.component.html',
    styleUrl: './channel-context-menu.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelContextMenuComponent {
    readonly showMapEpg = input(false);
    readonly showDetails = input(false);
    /**
     * The playlist to offer "View in …" for; no row while null. An empty
     * name (a playlist saved without one) still shows the row.
     */
    readonly openInPlaylistName = input<string | null>(null);
    /** « Masquer cette chaîne » (C704 A): Direct's tiles and its column. */
    readonly showHide = input(false);
    readonly showRemoveFromHistory = input(false);

    readonly mapEpg = output<void>();
    readonly details = output<void>();
    readonly openInPlaylist = output<void>();
    readonly hideChannel = output<void>();
    readonly removeFromHistory = output<void>();

    protected readonly hasLeadingRows = computed(
        () =>
            this.showMapEpg() ||
            this.showDetails() ||
            this.openInPlaylistName() !== null ||
            this.showHide()
    );

    private readonly trigger = viewChild.required(MatMenuTrigger);
    private readonly menu = viewChild.required(MatMenu);
    /** Near an edge it stays at the pointer, as a card's menu (C83 B). */
    private readonly atPointer = injectMenuAtPointer(this.trigger, this.menu);
    protected readonly position = this.atPointer.position;

    /** Opens the menu at the pointer, replacing a menu that is still open. */
    open(point: ChannelContextMenuPoint): void {
        this.atPointer.open(point);
    }

    close(): void {
        this.trigger().closeMenu();
    }
}
