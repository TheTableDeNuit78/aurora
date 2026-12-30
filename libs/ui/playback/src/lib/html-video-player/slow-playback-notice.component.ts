import {
    ChangeDetectionStrategy,
    Component,
    effect,
    input,
    signal,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { measureInternetSpeed } from './internet-speed';
import { type SlowCause, SlowPlaybackWatch } from './slow-playback-watch';

const WORDS: Record<SlowCause, string> = {
    provider: 'PLAYBACK_DIAGNOSTICS.SLOW.PROVIDER',
    internet: 'PLAYBACK_DIAGNOSTICS.SLOW.INTERNET',
    mobile: 'PLAYBACK_DIAGNOSTICS.SLOW.MOBILE',
};

/** Android tells 4G and 5G apart from Wi-Fi; a PC says nothing. */
function onMobileNetwork(): boolean {
    const { connection } = navigator as {
        connection?: { readonly type?: string };
    };
    return connection?.type === 'cellular';
}

/**
 * Idea 198, « C'est ton internet ou ton fournisseur ? »: the word over a film
 * or a channel that stutters, under the round of the shared controls
 * ({@link SlowPlaybackWatch} decides when, and whether it is sure).
 */
@Component({
    selector: 'app-slow-playback-notice',
    template: `
        @if (!quiet() && cause(); as cause) {
            <p class="slow-playback-notice__text">
                {{ words[cause] | translate }}
            </p>
        }
    `,
    styleUrl: './slow-playback-notice.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslateModule],
    host: { role: 'status', 'data-test-id': 'player-slow-notice' },
})
export class SlowPlaybackNoticeComponent {
    readonly video = input.required<HTMLVideoElement>();
    readonly address = input<string>();
    /** Another word is up already: « Reconnexion… », or the failure's card. */
    readonly quiet = input(false);

    protected readonly words = WORDS;
    protected readonly cause = signal<SlowCause | null>(null);

    constructor() {
        effect((onCleanup) => {
            const watch = new SlowPlaybackWatch({
                video: this.video(),
                address: this.address,
                measure: measureInternetSpeed,
                mobile: onMobileNetwork,
                show: (cause) => this.cause.set(cause),
            });
            onCleanup(() => watch.destroy());
        });
    }
}
