import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs/operators';

/** A live channel as the header counts it. */
export interface LivePageHeaderChannel {
    readonly epg_channel_id?: string | null;
}

/** Grouped as the language does ("20 979"); a code Intl refuses, plain. */
export function formatLiveCount(count: number, language?: string): string {
    try {
        return new Intl.NumberFormat(language || undefined).format(count);
    } catch {
        return String(count);
    }
}

/** How many channels name a guide channel: the old « avec programme ». */
export function countChannelsWithGuide(
    channels: readonly LivePageHeaderChannel[]
): number {
    let count = 0;
    for (const channel of channels) {
        if (channel.epg_channel_id?.trim()) count++;
    }
    return count;
}

/**
 * The old Aurora's Direct header (T12 D2, `notes/ecrans-ancien/direct.md`
 * § 1, `LivePage.tsx:51-73`, capture `125224.png`): « Direct » 28px/600,
 * under it « 20 979 chaînes · 5 265 avec programme » in grey, and « · 12
 * dans tes favoris » in blue while there are any. The counts are the list the
 * grid shows (the old `CatalogBrowser` reported its filtered list); « avec
 * programme » counts the channels naming a guide channel (`epgChannelId`
 * there, `epg_channel_id` here).
 */
@Component({
    selector: 'app-live-page-header',
    imports: [TranslatePipe],
    template: `
        <h1 class="live-page-title" data-test-id="live-page-title">
            {{ 'WORKSPACE.SHELL.BAR.LIVE' | translate }}
        </h1>
        <p class="live-page-counts" data-test-id="live-page-counts">
            {{
                (counts().guide === null
                    ? 'WORKSPACE.LIVE_HEADER.TOTAL'
                    : 'WORKSPACE.LIVE_HEADER.CHANNELS'
                ) | translate: counts()
            }}
            @if (favorites() > 0) {
                <span
                    class="live-page-favorites"
                    data-test-id="live-page-favorites"
                    >{{
                        'WORKSPACE.LIVE_HEADER.FAVORITES'
                            | translate: { count: format(favorites()) }
                    }}</span
                >
            }
        </p>
    `,
    styleUrl: './live-page-header.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LivePageHeaderComponent {
    readonly channels = input.required<readonly LivePageHeaderChannel[]>();
    /**
     * The channels with a guide; undefined: those naming one, counted here;
     * null: the account cannot tell (a Stalker portal), and nothing says it.
     */
    readonly guideCount = input<number | null | undefined>(undefined);
    /** The account's favourite channels, counted by its own page. */
    readonly favorites = input(0);

    private readonly translate = inject(TranslateService);
    private readonly language = toSignal(
        this.translate.onLangChange.pipe(map((event) => event.lang)),
        {
            initialValue:
                this.translate.currentLang || this.translate.defaultLang,
        }
    );

    readonly counts = computed(() => {
        const channels = this.channels();
        const guide = this.guideCount();
        return {
            total: this.format(channels.length),
            guide:
                guide === null
                    ? null
                    : this.format(guide ?? countChannelsWithGuide(channels)),
        };
    });

    format(count: number): string {
        return formatLiveCount(count, this.language());
    }
}
