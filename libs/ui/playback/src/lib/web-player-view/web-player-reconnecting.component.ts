import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule } from '@ngx-translate/core';

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1: over a film the app brings back after a cut,
 * from the wait to its first picture — the round of the shared controls, same
 * place and size, and « Reconnexion… » under it. The controls' own round
 * keeps quiet meanwhile (`.web-player-view--reconnecting`): never two.
 *
 * IDEE-46: over a channel the provider lost, « La chaîne est coupée, je
 * réessaie », and « Arrêter » once the app itself asks for it again. On a
 * phone without a network, what Direct says of a channel started then.
 */
@Component({
    selector: 'app-web-player-reconnecting',
    template: `
        <mat-spinner
            class="web-player-reconnecting__round"
            aria-hidden="true"
            diameter="48"
        />
        <p class="web-player-reconnecting__text">
            {{ words() | translate }}
        </p>
        @if (stoppable()) {
            <button
                type="button"
                class="web-player-reconnecting__stop"
                data-test-id="player-reconnecting-stop"
                (click)="stopRequested.emit()"
            >
                {{ 'PLAYBACK_DIAGNOSTICS.CUT_RESTART.STOP' | translate }}
            </button>
        }
    `,
    styleUrl: './web-player-reconnecting.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatProgressSpinnerModule, TranslateModule],
    host: {
        role: 'status',
        'data-test-id': 'player-reconnecting',
        '[class.web-player-reconnecting--channel]': 'channelDown()',
    },
})
export class WebPlayerReconnectingComponent {
    /** A channel, not a film: its own words. */
    readonly channelDown = input(false);
    readonly channelOffline = input(false);
    readonly stoppable = input(false);
    readonly stopRequested = output<void>();
    protected readonly words = computed(() => {
        if (this.channelOffline()) return 'XTREAM.LIVE_START.OFFLINE';
        return this.channelDown()
            ? 'PLAYBACK_DIAGNOSTICS.CUT_RESTART.CHANNEL_DOWN'
            : 'PLAYBACK_DIAGNOSTICS.CUT_RESTART.RECONNECTING';
    });
}
