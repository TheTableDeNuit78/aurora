import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    ChangeDetectionStrategy,
    Component,
    EnvironmentInjector,
    inject,
    signal,
} from '@angular/core';
import { SettingsSyncStatusComponent } from './settings-sync-status.component';
import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslateModule } from '@ngx-translate/core';
import { formatTime } from '@iptvnator/playback/util';
import { activityConsentKey } from '../services/activity-consent';
import { loadActivityRuntime } from '../services/activity-sync.providers';
import {
    activityAddressKey,
    type ActivityAddress,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { ActivitySyncRuntime } from '../services/activity-sync-runtime';

@Component({
    selector: 'app-settings-activity-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        SettingsSyncStatusComponent,
        MatButtonModule,
        MatSlideToggleModule,
        TranslateModule,
    ],
    templateUrl: './settings-activity-section.component.html',
    styleUrl: './settings-sync-block.scss',
})
export class SettingsActivitySectionComponent {
    readonly addressKey = activityAddressKey;
    readonly runtime = signal<ActivitySyncRuntime | null>(null);
    readonly failed = signal(false);
    readonly busy = signal(false);
    readonly preview = signal<
        { sourceId: string; items: PlaybackPositionData[] }[] | null
    >(null);
    readonly unresolved = signal(0);
    readonly count = () =>
        this.preview()?.reduce(
            (count, source) => count + source.items.length,
            0
        ) ?? 0;
    /**
     * One side of a conflict, as the player writes a time: « 20:34 », « Vu »
     * for a title marked as watched, both when it was started again since.
     */
    whereLeft(
        watched: boolean | undefined,
        seconds: number | undefined,
        watchedLabel: string
    ): string {
        if (!watched) return formatTime(seconds);
        return seconds
            ? `${watchedLabel}, ${formatTime(seconds)}`
            : watchedLabel;
    }
    constructor() {
        if (!activityConsentKey()) return;
        void loadActivityRuntime(inject(EnvironmentInjector))
            .then((service) => this.runtime.set(service))
            .catch(() => this.failed.set(true));
    }
    async setActivityEnabled(change: {
        checked: boolean;
        source: { checked: boolean };
    }): Promise<void> {
        const activity = this.runtime();
        if (!activity) return;
        this.failed.set(false);
        try {
            await activity.setEnabled(change.checked);
        } catch {
            this.failed.set(true);
        } finally {
            change.source.checked = activity.enabled();
            this.preview.set(null);
        }
    }
    async previewImport(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.failed.set(false);
        try {
            this.preview.set(await this.runtime()!.previewImport());
        } catch {
            this.failed.set(true);
        } finally {
            this.busy.set(false);
        }
    }
    async importPositions(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.failed.set(false);
        try {
            this.unresolved.set(
                await this.runtime()!.importPositions(this.preview() ?? [])
            );
            this.preview.set(null);
        } catch {
            this.failed.set(true);
        } finally {
            this.busy.set(false);
        }
    }

    async refresh(): Promise<void> {
        await this.runAction(() => this.runtime()!.refresh());
    }
    async resolve(address: ActivityAddress, local: boolean): Promise<void> {
        await this.runAction(() => this.runtime()!.resolve(address, local));
    }
    async parked(send: boolean): Promise<void> {
        await this.runAction(() => this.runtime()!.parked(send));
    }
    private async runAction(action: () => Promise<unknown>): Promise<void> {
        if (this.busy() || !this.runtime() || this.runtime()!.busy()) return;
        this.busy.set(true);
        this.failed.set(false);
        try {
            await action();
        } catch {
            this.failed.set(true);
        } finally {
            this.busy.set(false);
        }
    }
}
