import { SettingsHostedServerComponent } from './settings-hosted-server.component';
import { SettingsHostedPhoneCodeComponent } from './settings-hosted-phone-code.component';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import { SettingsHistorySectionComponent } from './settings-history-section.component';
import { SettingsFavoritesSectionComponent } from './settings-favorites-section.component';
import {
    ChangeDetectionStrategy,
    Component,
    EnvironmentInjector,
    effect,
    inject,
    signal,
    viewChild,
    computed,
    type ElementRef,
} from '@angular/core';
import {
    FormControl,
    FormsModule,
    ReactiveFormsModule,
    Validators,
} from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { dialogSize } from '@iptvnator/ui/components/dialog-size';
import {
    SERVER_GUIDES,
    SettingsServerAboutDialogComponent,
} from './settings-server-about-dialog.component';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { SettingsSyncStatusComponent } from './settings-sync-status.component';
import { ServerPhoneLink } from './settings-server-phone-link';
import { MatInputModule } from '@angular/material/input';
import { TranslateModule } from '@ngx-translate/core';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { SettingsActivitySectionComponent } from './settings-activity-section.component';
import { createRandomId, type Playlist } from '@iptvnator/shared/interfaces';
import {
    normalizeSourceServerUrl,
    sourceFromPlaylist,
} from '@iptvnator/shared/interfaces/source-definition';
import {
    SourceSyncService,
    connectBrowserSourceServer,
    disconnectBrowserSourceConnection,
    forgetSavedBrowserSourceConnection,
    readSavedBrowserSourceConnection,
    readLocalSourcesForImport,
    requestSourceServer,
} from '@iptvnator/services/source-sync';
import { SettingChangedDirective } from './setting-changed.directive';
import { CodeFieldRedirect } from '../code-field-redirect';
import { normalizeAccessCode } from './phone-code';
import {
    QR_SYNC_PENDING_KEY,
    enableSyncAfterQr,
    syncLoaders,
} from '../../qr-pairing';

@Component({
    selector: 'app-settings-server-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [provideFormFieldDefaults()],
    imports: [
        SettingChangedDirective,
        SettingsActivitySectionComponent,
        SettingsHostedServerComponent,
        SettingsHostedPhoneCodeComponent,
        SettingsFavoritesSectionComponent,
        SettingsHistorySectionComponent,
        SettingsSyncStatusComponent,
        MatIconModule,
        FormsModule,
        ReactiveFormsModule,
        MatButtonModule,
        MatFormFieldModule,
        MatInputModule,
        TranslateModule,
    ],
    templateUrl: './settings-server-section.component.html',
    styleUrl: './settings-server-section.component.scss',
})
export class SettingsServerSectionComponent {
    private readonly dialog = inject(MatDialog);
    readonly guides = SERVER_GUIDES;
    /** On a phone held upright, the page is « Connexion au PC » (C395 c). */
    protected readonly phone = touchPhone();
    readonly sync = inject(SourceSyncService);
    readonly supportsHosting = inject(RuntimeCapabilitiesService)
        .supportsHostedServer;

    readonly hostedServer = viewChild(SettingsHostedServerComponent);
    readonly localServerUrl = computed(
        () => this.hostedServer()?.status().localUrl
    );
    /** The PC's server runs: its phone code shows (3R-TEL-CODE6). */
    readonly hostedRunning = computed(
        () => this.hostedServer()?.status().state === 'running'
    );
    /** The phone (the page the PC serves), not the desktop app. */
    readonly isPhone = !window.electron;
    private readonly codeField = inject(CodeFieldRedirect);
    private readonly environment = inject(EnvironmentInjector);
    /** Indirection because `location.reload` cannot be stubbed. */
    reloadPage: () => void = () => location.reload();
    private readonly tokenInput =
        viewChild<ElementRef<HTMLInputElement>>('serverToken');
    private codeTaken = false;

    constructor() {
        // 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:57): on a phone its server
        // refuses, the code field is taken at once — unless one is typed in.
        effect(() => {
            const input = this.tokenInput()?.nativeElement;
            if (!this.isPhone || !input || this.codeTaken) return;
            if (this.sync.state() !== 'locked') return;
            this.codeTaken = true;
            const active = input.ownerDocument.activeElement;
            if (active?.matches('input, textarea, select')) return;
            input.focus();
        });
    }

    showAbout(): void {
        this.dialog.open(SettingsServerAboutDialogComponent, dialogSize('md'));
    }

    async connectHosted(url: string): Promise<void> {
        if (this.busy()) return;
        try {
            const code = await window.electron.hostedServerAccessCode!();
            this.urlControl.setValue(url);
            this.token = code;
            await this.connect();
        } catch {
            this.message.set('HOSTED_SERVER.CODE_FAILED');
        } finally {
            this.token = '';
        }
    }
    readonly busy = signal(false);
    readonly checking = signal(false);
    readonly connecting = signal(false);
    readonly message = signal('');
    readonly preview = signal<Playlist[] | null>(null);
    /** A phone held upright and linked to its PC: its mock-up's box. */
    readonly pc = new ServerPhoneLink({
        phone: this.phone,
        busy: this.busy,
        checking: this.checking,
        connecting: this.connecting,
        message: this.message,
        preview: this.preview,
        reload: () => this.reloadPage(),
        showError: (error) => this.showError(error),
    });
    readonly savedConnection = signal(
        this.sync.connection || this.sync.connectionReadFailed
            ? null
            : window.electron?.sourceSyncConfigure
              ? (window.electron.sourceSyncSavedConnection?.() ?? null)
              : readSavedBrowserSourceConnection()
    );
    readonly urlControl = new FormControl(
        this.sync.connection?.apiUrl ?? this.savedConnection()?.apiUrl ?? '',
        {
            nonNullable: true,
            validators: [
                Validators.required,
                (control) => {
                    try {
                        normalizeSourceServerUrl(control.value.trim());
                        return null;
                    } catch {
                        return { serverUrl: true };
                    }
                },
            ],
        }
    );
    token = '';

    isCurrentServer(): boolean {
        return this.matchesAddress(this.sync.connection?.apiUrl);
    }

    isSavedServer(): boolean {
        return this.matchesAddress(this.savedConnection()?.apiUrl);
    }

    private matchesAddress(apiUrl?: string): boolean {
        if (!apiUrl) return false;
        const input = this.urlControl.value.trim().replace(/\/+$/, '');
        try {
            return (
                input === apiUrl || normalizeSourceServerUrl(input) === apiUrl
            );
        } catch {
            return false;
        }
    }

    async refresh(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.checking.set(true);
        this.message.set('');
        try {
            await this.sync.refresh();
        } catch (error) {
            this.showError(error);
        } finally {
            this.checking.set(false);
            this.busy.set(false);
        }
    }

    async connect(): Promise<void> {
        if (this.busy()) return;
        this.message.set('');
        this.urlControl.markAsTouched();
        if (this.urlControl.invalid) return;
        if (this.isCurrentServer() && !this.token) {
            await this.refresh();
            return;
        }
        this.busy.set(true);
        this.connecting.set(true);
        try {
            // « 123 456 » typed as the PC shows it: the 6 digits (3R-TEL-CODE6).
            this.token = normalizeAccessCode(this.token);
            const input = this.urlControl.value.trim().replace(/\/+$/, '');
            const saved = this.isSavedServer() ? this.savedConnection() : null;
            const reuse = this.token ? null : saved;
            const apiUrl =
                input === this.sync.connection?.apiUrl ||
                input === saved?.apiUrl
                    ? input
                    : normalizeSourceServerUrl(input);
            if (window.electron?.sourceSyncConfigure) {
                await window.electron.sourceSyncConfigure(
                    apiUrl,
                    this.token,
                    !this.isCurrentServer(),
                    reuse?.instanceId
                );
                this.token = '';
                if (this.isCurrentServer()) await this.sync.refresh();
            } else {
                await connectBrowserSourceServer(
                    apiUrl,
                    this.token,
                    this.isCurrentServer()
                        ? this.sync.connection?.instanceId
                        : undefined,
                    reuse
                );
                // C278 a (Hugo, 1 Dec 2026 18:31): a code typed by hand turns
                // on favourites, history and Continue watching with the PC, as
                // the QR does — `main.ts` after the reload, here on the same
                // server. Not a reconnection with the saved code.
                const typed = this.token !== '';
                this.token = '';
                if (typed) this.markSyncPending();
                if (this.isCurrentServer()) {
                    await this.sync.refresh();
                    // Sent here for the code: back to the films.
                    if (this.sync.state() === 'connected') {
                        // Not awaited: each one asks the PC; the mark stays
                        // until all three are on, for the next start.
                        if (typed)
                            void enableSyncAfterQr(
                                localStorage,
                                syncLoaders(this.environment)
                            );
                        this.codeField.returnAfterCode();
                    }
                } else this.reloadPage();
            }
        } catch (error) {
            this.showError(error, 'SOURCE_SYNC.CONNECTION_FAILED');
        } finally {
            this.busy.set(false);
            this.connecting.set(false);
        }
    }

    async forgetServer(urlInput: HTMLInputElement): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.message.set('');
        try {
            if (window.electron?.sourceSyncForget)
                await window.electron.sourceSyncForget();
            else forgetSavedBrowserSourceConnection();
            if (this.isSavedServer()) {
                this.urlControl.reset('');
                this.token = '';
            }
            this.savedConnection.set(null);
            urlInput.focus();
        } catch (error) {
            this.showError(error);
        } finally {
            this.busy.set(false);
        }
    }

    async disconnect(): Promise<void> {
        this.busy.set(true);
        try {
            if (window.electron?.sourceSyncDisconnect)
                await window.electron.sourceSyncDisconnect();
            else {
                if (!disconnectBrowserSourceConnection())
                    throw new Error('SOURCE_SYNC.REQUEST_FAILED');
                location.reload();
            }
        } catch (error) {
            this.showError(error);
        } finally {
            this.busy.set(false);
        }
    }

    async previewImport(): Promise<void> {
        this.busy.set(true);
        try {
            this.preview.set(await readLocalSourcesForImport());
        } catch (error) {
            this.showError(error);
        } finally {
            this.busy.set(false);
        }
    }

    async importSources(): Promise<void> {
        this.busy.set(true);
        this.message.set('');
        try {
            for (const playlist of this.preview() ?? []) {
                const source = {
                    ...sourceFromPlaylist(playlist),
                    id: createRandomId(),
                };
                const response = await requestSourceServer({
                    operation: 'create',
                    id: source.id,
                    source,
                });
                if (response.status >= 400)
                    throw new Error('SOURCE_SYNC.IMPORT_FAILED');
            }
            await this.sync.refresh();
            this.preview.set(null);
            this.message.set('SOURCE_SYNC.IMPORTED');
        } catch (error) {
            this.showError(error);
        } finally {
            this.busy.set(false);
        }
    }

    /** The mark `enableSyncAfterQr` reads, here and at the next start. */
    private markSyncPending(): void {
        try {
            localStorage.setItem(QR_SYNC_PENDING_KEY, '1');
        } catch {
            // Storage refused: joined all the same, the syncs stay as they are.
        }
    }

    private showError(
        error: unknown,
        fallback = 'SOURCE_SYNC.REQUEST_FAILED'
    ): void {
        const key =
            error instanceof Error
                ? error.message.match(/SOURCE_SYNC\.[A-Z_]+/)?.[0]
                : undefined;
        this.message.set(
            fallback === 'SOURCE_SYNC.CONNECTION_FAILED' &&
                (!key ||
                    key === 'SOURCE_SYNC.OFFLINE' ||
                    key === 'SOURCE_SYNC.REQUEST_FAILED')
                ? fallback
                : (key ?? fallback)
        );
    }
}
