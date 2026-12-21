import { Injectable, computed, inject, signal } from '@angular/core';
import { normalizeHost } from '@iptvnator/shared/interfaces';
import {
    EpgPreferencesService,
    SettingsStore,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import {
    EpgImportProgress,
    EpgRuntimeBridgeService,
} from './epg-runtime-bridge.service';

@Injectable({ providedIn: 'root' })
export class EpgProgressService {
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly sources = inject(EpgSourceSettingsService);
    private readonly importsMap = signal<Map<string, EpgImportProgress>>(
        new Map()
    );
    private initialized = false;

    readonly imports = computed(() => Array.from(this.importsMap().values()));
    /**
     * The sources that could not be loaded, for Réglages ▸ EPG: nothing else
     * reports them (IPTVnator's import panel left on 19 Dec 2026).
     */
    readonly failures = computed(() =>
        this.epgPreferences.enabled()
            ? this.imports().filter((item) => item.status === 'error')
            : []
    );

    constructor() {
        this.initializeListener();
    }

    dismiss(url: string): void {
        this.removeImport(url);
    }

    async retry(url: string): Promise<void> {
        const progress = this.importsMap().get(url);
        if (
            progress?.status !== 'error' ||
            !this.epgBridge.supportsDataManagement
        )
            return;
        // A settings save may already be retiring this row. Never bypass its
        // ownership reconciliation by starting a new force-fetch generation.
        await this.sources.waitForReconciliation();
        if (this.importsMap().get(url) !== progress) return;
        this.removeImport(url);
        await this.epgBridge.forceFetchEpg(
            url,
            this.settingsStore.getTrustOptions()
        );
    }

    async trustPrivateNetworkSourceAndRetry(url: string): Promise<void> {
        const progress = this.importsMap().get(url);
        if (progress?.status !== 'error') return;
        const settings = this.settingsStore.getSettings();
        const trustedUrls = new Set(
            settings.trustedPrivateNetworkEpgUrls ?? []
        );
        trustedUrls.add(url.trim());

        await this.settingsStore.updateSettings({
            trustedPrivateNetworkEpgUrls: Array.from(trustedUrls),
        });
        if (this.importsMap().get(url) === progress) await this.retry(url);
    }

    async trustInsecureTlsHostAndRetry(
        url: string,
        host?: string
    ): Promise<void> {
        const progress = this.importsMap().get(url);
        if (progress?.status !== 'error') return;
        const trustedHost = host ?? this.getHostname(url);
        if (!trustedHost) {
            return;
        }

        const settings = this.settingsStore.getSettings();
        const trustedHosts = new Set(
            (settings.trustedInsecureTlsHosts ?? []).map((item) =>
                normalizeHost(item)
            )
        );
        trustedHosts.add(normalizeHost(trustedHost));

        await this.settingsStore.updateSettings({
            trustedInsecureTlsHosts: Array.from(trustedHosts),
        });
        if (this.importsMap().get(url) === progress) await this.retry(url);
    }

    private initializeListener(): void {
        if (this.initialized) {
            return;
        }
        this.initialized = true;

        if (this.epgBridge.supportsProgress) {
            this.epgBridge.onProgress((data) => {
                this.updateProgress(data);
            });
        }
    }

    private updateProgress(progress: EpgImportProgress): void {
        const current = this.importsMap().get(progress.url);
        if ((progress.generation ?? 0) < (current?.generation ?? 0)) return;
        if (progress.status === 'cancelled') {
            this.removeImport(progress.url);
            return;
        }
        this.importsMap.update((current) => {
            const updated = new Map(current);
            updated.set(progress.url, progress);
            return updated;
        });

        // A failure stays until it is settled: a retry, a later import of the
        // same source, its removal or the close button.
        if (progress.status === 'complete') {
            setTimeout(() => {
                if (this.importsMap().get(progress.url) === progress)
                    this.removeImport(progress.url);
            }, 5000);
        }
    }

    private getHostname(url: string): string | undefined {
        try {
            return new URL(url).hostname;
        } catch {
            return undefined;
        }
    }

    private removeImport(url: string): void {
        this.importsMap.update((current) => {
            const updated = new Map(current);
            updated.delete(url);
            return updated;
        });
    }
}
