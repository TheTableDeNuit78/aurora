import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';

/**
 * Green or red for a sync state: the PC's badge below and the phone's dot
 * (settings-server-section, C474 A) read the same lists.
 */
export function syncStateTone(state: string): 'success' | 'error' | null {
    if (['connected', 'ready', 'running'].includes(state)) return 'success';
    if (
        ['offline', 'locked', 'conflict', 'incompatible', 'error'].includes(
            state
        )
    )
        return 'error';
    return null;
}

export function formatSyncTime(timestamp: number, language: string): string {
    return formatIn(language, timestamp, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

/**
 * The last sync in the phone's box (its mock-up, reglages.html:170, « à jour
 * à 03:20 »): its time alone the same day — the day as well before, with
 * `PHONE_UP_TO_DATE_DAY` (« à jour le 9 déc. 2026, 03:20 »).
 */
export function formatSyncMoment(
    timestamp: number,
    language: string,
    now = Date.now()
): { key: string; time: string } {
    const day = new Date(timestamp);
    const today = new Date(now);
    if (
        day.getFullYear() === today.getFullYear() &&
        day.getMonth() === today.getMonth() &&
        day.getDate() === today.getDate()
    ) {
        return {
            key: 'SOURCE_SYNC.PHONE_UP_TO_DATE',
            time: formatIn(language, timestamp, {
                hour: '2-digit',
                minute: '2-digit',
            }),
        };
    }
    return {
        key: 'SOURCE_SYNC.PHONE_UP_TO_DATE_DAY',
        time: formatSyncTime(timestamp, language),
    };
}

function formatIn(
    language: string,
    timestamp: number,
    options: Intl.DateTimeFormatOptions
): string {
    const locale =
        ({ by: 'be', ary: 'ar', zhtw: 'zh-TW' } as Record<string, string>)[
            language
        ] ?? language;
    try {
        return new Intl.DateTimeFormat(locale || 'en', options).format(
            timestamp
        );
    } catch {
        return new Intl.DateTimeFormat('en', options).format(timestamp);
    }
}

@Component({
    selector: 'app-settings-sync-status',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule, TranslateModule],
    template: `
        <div class="sync-summary">
            <span
                class="sync-status"
                [class.sync-status--success]="success()"
                [class.sync-status--error]="error()"
                role="status"
            >
                <mat-icon aria-hidden="true" [svgIcon]="icon()" />
                <span [attr.data-test-id]="testId()">{{
                    stateKey() | translate
                }}</span>
            </span>
            @if (formattedTime(); as time) {
                <span class="sync-time">
                    {{ 'SOURCE_SYNC.LAST_SYNC' | translate }}
                    <time [attr.datetime]="isoTime()">{{ time }}</time>
                </span>
            }
        </div>
    `,
    styleUrl: './settings-sync-status.component.scss',
})
export class SettingsSyncStatusComponent {
    readonly state = input.required<string>();
    readonly stateKey = input.required<string>();
    readonly lastSync = input<number | Date | null>(null);
    readonly testId = input.required<string>();
    private readonly translate = inject(TranslateService);
    private readonly language = toSignal(
        this.translate.onLangChange.pipe(map((event) => event.lang)),
        {
            initialValue: this.translate.currentLang || 'en',
        }
    );
    readonly success = computed(
        () => syncStateTone(this.state()) === 'success'
    );
    readonly error = computed(() => syncStateTone(this.state()) === 'error');
    readonly icon = computed(() => {
        if (this.success()) return 'check_circle';
        if (this.error()) return 'error_outline';
        return this.state() === 'stopped' ? 'remove_circle_outline' : 'sync';
    });
    readonly isoTime = computed(() => {
        const value = this.lastSync();
        const timestamp = value instanceof Date ? value.getTime() : value;
        return timestamp !== null && Number.isFinite(timestamp)
            ? new Date(timestamp).toISOString()
            : null;
    });
    readonly formattedTime = computed(() =>
        this.isoTime()
            ? formatSyncTime(
                  new Date(this.isoTime()!).getTime(),
                  this.language()
              )
            : null
    );
}
