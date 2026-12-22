import {
    inject,
    signal,
    type Signal,
    type WritableSignal,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { DialogService } from '@iptvnator/ui/components';
import {
    SourceSyncService,
    disconnectBrowserSourceConnection,
    forgetSavedBrowserSourceConnection,
} from '@iptvnator/services/source-sync';
import {
    formatSyncMoment,
    syncStateTone,
} from './settings-sync-status.component';

/** What the server section lends its phone's « Ton PC » box. */
export interface ServerPhoneSection {
    readonly phone: Signal<boolean>;
    readonly busy: WritableSignal<boolean>;
    readonly checking: Signal<boolean>;
    readonly connecting: Signal<boolean>;
    readonly message: Signal<string>;
    readonly preview: Signal<unknown[] | null>;
    reload(): void;
    showError(error: unknown): void;
}

/**
 * A phone held upright and linked to a PC sees its mock-up's box
 * (reglages.html:168-176, C474 A): « Ton PC », its state, address and last
 * sync, « Vérifier » and « Importer », then « Chercher un autre PC » and
 * « Oublier ce PC » — the form only on demand. The PC, and a phone not
 * linked, keep the form. Built in the section's field initializer (an
 * injection context), as the inline player's mini link.
 */
export class ServerPhoneLink {
    private readonly sync = inject(SourceSyncService);
    private readonly translate = inject(TranslateService);
    private readonly dialogs = inject(DialogService);

    /**
     * « Chercher un autre PC » (reglages.html:174): the address and code,
     * folded away while the phone is linked.
     */
    readonly searchOther = signal(false);

    constructor(private readonly section: ServerPhoneSection) {}

    linked(): boolean {
        return (
            this.section.phone() &&
            !!this.sync.connection &&
            !this.searchOther()
        );
    }

    /**
     * « 192.168.1.20 », the PC as its mock-up names it (reglages.html:170):
     * its whole address stays in the form, behind « Chercher un autre PC ».
     */
    host(): string {
        const apiUrl = this.sync.connection?.apiUrl ?? '';
        try {
            return new URL(apiUrl).hostname;
        } catch {
            return apiUrl;
        }
    }

    /**
     * Linked, the form's section holds only the import's preview and the
     * messages: with neither, out of the page's column (no empty gap), its
     * live message still read aloud when it comes.
     */
    quiet(): boolean {
        return (
            this.linked() &&
            !this.section.preview() &&
            !this.section.connecting() &&
            !this.section.message()
        );
    }

    /**
     * The dot before its state: green or red as the PC's badge
     * (`syncStateTone`), red too for an error kept from the last request;
     * grey while « Vérifier » asks the PC.
     */
    dot(): 'success' | 'error' | null {
        if (this.section.checking()) return null;
        return this.sync.errorKey()
            ? 'error'
            : syncStateTone(this.sync.state());
    }

    /** « à jour à 03:20 » the same day, « à jour le … » before; none yet. */
    syncMoment(): { key: string; time: string } | null {
        const timestamp = this.sync.lastSync();
        return timestamp !== null && Number.isFinite(timestamp)
            ? formatSyncMoment(timestamp, this.translate.currentLang)
            : null;
    }

    /**
     * « Oublier ce PC »: after a question (the library changes), the phone
     * disconnects and forgets the address and code at once — two steps on
     * the PC (« Déconnecter », then « Oublier le serveur », offered only once
     * disconnected). The disconnection first: it keeps the connection for
     * « Se reconnecter », which the forgetting then clears.
     */
    forget(): void {
        if (this.section.busy()) return;
        void this.dialogs.openConfirmDialog({
            title: this.translate.instant('SOURCE_SYNC.PHONE_FORGET_TITLE'),
            message: this.translate.instant('SOURCE_SYNC.PHONE_FORGET_MESSAGE'),
            confirmLabel: this.translate.instant('SOURCE_SYNC.PHONE_FORGET'),
            tone: 'destructive',
            onConfirm: () => void this.disconnectAndForget(),
        });
    }

    private async disconnectAndForget(): Promise<void> {
        this.section.busy.set(true);
        try {
            if (window.electron?.sourceSyncDisconnect) {
                await window.electron.sourceSyncDisconnect();
                await window.electron.sourceSyncForget?.();
            } else {
                if (!disconnectBrowserSourceConnection())
                    throw new Error('SOURCE_SYNC.REQUEST_FAILED');
                forgetSavedBrowserSourceConnection();
                this.section.reload();
            }
        } catch (error) {
            this.section.showError(error);
        } finally {
            this.section.busy.set(false);
        }
    }
}
