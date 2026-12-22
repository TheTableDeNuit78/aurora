import { EpgPreferencesService } from '@iptvnator/services';
import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialog,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    getM3uArchiveDays,
    isM3uCatchupPlaybackSupported,
} from '@iptvnator/shared/m3u-utils';
import { Channel } from '@iptvnator/shared/interfaces';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { DialogShellComponent } from '../../dialog-shell/dialog-shell.component';
import { dialogSize } from '../../dialog-shell/dialog-size';
import { DialogFooterDirective } from '../../dialog-shell/dialog-shell.directives';

interface ChannelDetail {
    readonly labelKey: string;
    readonly value?: string;
    /** A value Aurora says in words, in place of `value`. */
    readonly valueKey?: string;
    readonly params?: Record<string, number>;
    readonly copyable?: boolean;
}

interface ChannelDetailSection {
    readonly titleKey: string;
    readonly details: ChannelDetail[];
}

const TEXT = 'CHANNELS.DETAILS_DIALOG';

@Component({
    selector: 'app-channel-details-dialog',
    templateUrl: './channel-details-dialog.component.html',
    styleUrls: ['./channel-details-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        ClipboardModule,
        MatButtonModule,
        MatDialogModule,
        TranslatePipe,
    ],
})
export class ChannelDetailsDialogComponent {
    private readonly epgPreferences = inject(EpgPreferencesService);
    readonly channel = inject<Channel>(MAT_DIALOG_DATA);

    /** Opens the dialog with the size every entry point shares. */
    static open(
        dialog: MatDialog,
        channel: Channel
    ): MatDialogRef<ChannelDetailsDialogComponent> {
        return dialog.open(ChannelDetailsDialogComponent, {
            ...dialogSize('md'),
            data: channel,
        });
    }
    private readonly dialog = inject(MatDialog);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    get supportsEpgMapping(): boolean {
        return (
            this.epgPreferences.enabled() && this.epgBridge.supportsEpgMapping
        );
    }

    readonly group = this.channel.group?.title?.trim();
    readonly logoFailed = signal(false);
    readonly logo = computed(() =>
        this.logoFailed() ? '' : this.channel.tvg?.logo?.trim()
    );

    /** Whether the last « Copier » worked; null before the first. */
    readonly copied = signal<boolean | null>(null);
    readonly copyKey = computed(() => {
        const copied = this.copied();
        if (copied === null) return `${TEXT}.COPY`;
        return copied ? `${TEXT}.COPIED` : `${TEXT}.COPY_FAILED`;
    });

    /** What the list says of the channel; what it leaves out is not shown. */
    readonly sections: ChannelDetailSection[] = [
        {
            titleKey: `${TEXT}.ADDRESSES`,
            details: [
                ...this.said('STREAM', this.channel.url, { copyable: true }),
                ...this.said('LOGO', this.channel.tvg?.logo),
            ],
        },
        {
            titleKey: `${TEXT}.GUIDE`,
            details: [
                ...this.said('GUIDE_ID', this.channel.tvg?.id),
                ...this.said('GUIDE_NAME', this.channel.tvg?.name),
                ...this.said('GUIDE_URL', this.channel.tvg?.url),
                ...this.said('GUIDE_PARAMS', this.channel.epgParams),
            ],
        },
        {
            titleKey: `${TEXT}.REPLAY`,
            details: [
                ...this.replayWindow(),
                ...this.said('REPLAY_KIND', this.channel.catchup?.type),
                ...this.said('REPLAY_URL', this.channel.catchup?.source),
            ],
        },
        {
            titleKey: `${TEXT}.SENT`,
            details: [
                ...this.said('HTTP_ORIGIN', this.channel.http?.origin),
                ...this.said('HTTP_REFERRER', this.channel.http?.referrer),
                ...this.said(
                    'HTTP_USER_AGENT',
                    this.channel.http?.['user-agent']
                ),
            ],
        },
    ].filter((section) => section.details.length > 0);

    /**
     * The days of replay, whichever of its three names the list gives them,
     * and when Aurora cannot play them.
     */
    private replayWindow(): ChannelDetail[] {
        const count = getM3uArchiveDays(this.channel);
        if (count <= 0) return [];
        const days: ChannelDetail = {
            labelKey: `${TEXT}.REPLAY_WINDOW`,
            valueKey: count === 1 ? `${TEXT}.DAYS_ONE` : `${TEXT}.DAYS_OTHER`,
            params: { count },
        };
        return isM3uCatchupPlaybackSupported(this.channel)
            ? [days]
            : [
                  days,
                  {
                      labelKey: `${TEXT}.REPLAY_PLAYBACK`,
                      valueKey: `${TEXT}.REPLAY_UNPLAYABLE`,
                  },
              ];
    }

    private said(
        key: string,
        value: string | null | undefined,
        more: Partial<ChannelDetail> = {}
    ): ChannelDetail[] {
        const text = value?.trim();
        return text
            ? [{ labelKey: `${TEXT}.${key}`, value: text, ...more }]
            : [];
    }

    openEpgMapping(): void {
        const channelKey = resolveChannelEpgLookupKey(this.channel);
        if (!channelKey) {
            return;
        }

        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: this.channel.name ?? channelKey,
        });
    }
}
