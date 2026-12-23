import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule } from '@ngx-translate/core';

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1: over a film the app brings back after a cut,
 * from the wait to its first picture — the round of the shared controls, same
 * place and size, and « Reconnexion… » under it. The controls' own round
 * keeps quiet meanwhile (`.web-player-view--reconnecting`): never two.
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
            {{ 'PLAYBACK_DIAGNOSTICS.CUT_RESTART.RECONNECTING' | translate }}
        </p>
    `,
    styleUrl: './web-player-reconnecting.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatProgressSpinnerModule, TranslateModule],
    host: { role: 'status', 'data-test-id': 'player-reconnecting' },
})
export class WebPlayerReconnectingComponent {}
