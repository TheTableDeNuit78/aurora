import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    inject,
    computed,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { SettingsLastStatus } from './settings-last-status.service';
import { SettingsSyncStatusComponent } from './settings-sync-status.component';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { TranslateModule } from '@ngx-translate/core';
import { QRCodeComponent } from 'angularx-qrcode';
import type {
    HostedServerCommand,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { timer } from 'rxjs';

/** `<address>#c=<code>`: opened on a phone, it joins this computer alone. */
export function pairingAddress(address: string, code: string): string {
    const url = new URL(address);
    url.hash = `c=${encodeURIComponent(code)}`;
    return url.toString();
}

@Component({
    selector: 'app-settings-hosted-server',
    providers: [provideFormFieldDefaults()],
    imports: [
        SettingsSyncStatusComponent,
        MatIconModule,
        MatButtonModule,
        MatCheckboxModule,
        MatFormFieldModule,
        MatSelectModule,
        TranslateModule,
        QRCodeComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './settings-hosted-server.component.html',
    styleUrl: './settings-server-section.component.scss',
})
export class SettingsHostedServerComponent {
    readonly stateKeys = {
        unavailable: '',
        stopped: 'HOSTED_SERVER.STATE_stopped',
        starting: 'HOSTED_SERVER.STATE_starting',
        running: 'HOSTED_SERVER.STATE_running',
        stopping: 'HOSTED_SERVER.STATE_stopping',
        error: 'HOSTED_SERVER.STATE_error',
    } satisfies Record<HostedServerStatus['state'], string>;
    readonly errorKeys = {
        port: 'HOSTED_SERVER.ERROR_port',
        startup: 'HOSTED_SERVER.ERROR_startup',
    };
    private readonly last = inject(SettingsLastStatus);
    readonly status = signal<HostedServerStatus>(
        this.last.server ?? { state: 'unavailable' }
    );
    readonly busy = signal(false);
    readonly lanChoice = signal<boolean | null>(null);
    readonly addressChoice = signal('');
    readonly shareLan = computed(
        () => this.lanChoice() ?? !!this.status().lanAddress
    );
    readonly addresses = computed(() => this.status().availableAddresses ?? []);
    readonly address = computed(() => {
        const selected = this.addressChoice() || this.status().lanAddress;
        return selected && this.addresses().includes(selected)
            ? selected
            : this.addresses()[0];
    });
    /**
     * The code the phone's QR carries (T3, C237 a), read each time it opens.
     * The code itself shows once, big, below the card (`app-settings-hosted-
     * phone-code`): the card's own « Afficher le code d'accès » and its line
     * went (Hugo, 3 Dec 2026 at 15:08: « il y a 2 fois le code »).
     */
    readonly qrCode = signal('');
    /** `<address>#c=<code>`: the phone joins this computer on its own. */
    readonly qrData = computed(() => {
        const address = this.status().lanUrl;
        const code = this.qrCode();
        if (!address || !code) return '';
        return pairingAddress(address, code);
    });
    /**
     * 3R-TEL-ADRESSE-CHANGE: the address the phone still opens, the box
     * having given this computer another one — told while shared and running.
     */
    readonly previousAddress = computed(() => {
        const { state, lanUrl, lanAddress, previousLanAddress } = this.status();
        return state === 'running' &&
            lanUrl &&
            previousLanAddress !== lanAddress
            ? (previousLanAddress ?? '')
            : '';
    });
    readonly feedback = signal('');
    private transition = 0;
    /** The main process answered once since the page opened. */
    private heard = false;
    private readonly clipboard = inject(Clipboard);
    private readonly destroyRef = inject(DestroyRef);

    constructor() {
        timer(0, 3000)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                if (!this.busy()) void this.readStatus();
            });
    }

    private async readStatus(): Promise<void> {
        const transition = this.transition;
        try {
            const status = await window.electron.hostedServerControl!('status');
            if (transition !== this.transition) return;
            this.answered(status);
            if (status.state !== 'running') this.qrCode.set('');
        } catch {
            if (transition === this.transition)
                this.status.set({ state: 'error', error: 'startup' });
        }
    }

    /**
     * What the main process answered; the next visit opens on it. The first
     * answer of a visit says « stopped »: the server gets ready at once, for
     * a click that comes with the pointer (5-REGLAGES-DEMARRER-SERVEUR-314MS-F8).
     * Never later in the visit: stopped on purpose, nothing starts again.
     */
    private answered(status: HostedServerStatus): void {
        const first = !this.heard;
        this.heard = true;
        this.last.server = status;
        this.status.set(status);
        if (first && status.state === 'stopped') this.prepare();
    }

    async control(
        command: Exclude<
            HostedServerCommand,
            'status' | 'prepare' | 'forget-previous-address'
        >
    ): Promise<void> {
        if (this.busy()) return;
        this.transition++;
        this.busy.set(true);
        this.qrCode.set('');
        this.feedback.set('');
        this.status.update((current) => ({
            ...current,
            state: command === 'stop' ? 'stopping' : 'starting',
            error: undefined,
        }));
        try {
            this.answered(await window.electron.hostedServerControl!(command));
        } catch {
            this.status.set({ state: 'error', error: 'startup' });
        } finally {
            this.busy.set(false);
        }
    }

    /**
     * « C’est fait »: the notice goes for good. Neither a start nor a stop —
     * the server keeps its state and the message stays; while it runs, the
     * QR stays too. `transition++` only drops a status read in flight, which
     * still carries the old address. A failure keeps the notice; an answer
     * that is no longer running drops the QR code, as `readStatus` does.
     */
    async forgetPreviousAddress(): Promise<void> {
        if (this.busy()) return;
        this.transition++;
        this.busy.set(true);
        try {
            const status = await window.electron.hostedServerControl!(
                'forget-previous-address'
            );
            this.answered(status);
            if (status.state !== 'running') this.qrCode.set('');
        } catch {
            /* The notice stays. */
        } finally {
            this.busy.set(false);
        }
    }

    /**
     * The pointer or the keyboard is on « Démarrer », or the press begins:
     * the server gets ready, and nothing shows it; the click then only lets
     * it listen (5-REGLAGES-DEMARRER-SERVEUR-314MS-F8).
     */
    prepare(): void {
        if (this.busy()) return;
        window.electron.hostedServerControl!('prepare').catch(() => undefined);
    }

    start(): void {
        const address = this.shareLan() ? this.address() : '';
        if (address === undefined) return;
        void this.control(
            address ? { start: true, lanAddress: address } : { start: true }
        );
    }

    /**
     * Hugo, 1 Dec 2026 at 13:23: « quand on copie l'adresse faudrait qu'il se
     * connecte automatiquement » — the copied address carries the code, as
     * the QR does (`#c=<code>`, C237 a): opened on the phone, it joins alone.
     * Without the code (the bridge failed), the bare address, as before.
     */
    async copyAddress(address: string): Promise<void> {
        let text = address;
        try {
            text = pairingAddress(
                address,
                await window.electron.hostedServerAccessCode!()
            );
        } catch {
            /* The bare address. */
        }
        this.feedback.set(
            this.clipboard.copy(text)
                ? 'HOSTED_SERVER.ADDRESS_COPIED'
                : 'HOSTED_SERVER.COPY_FAILED'
        );
    }

    async showQr(): Promise<void> {
        if (this.qrCode()) {
            this.qrCode.set('');
            return;
        }
        try {
            this.qrCode.set(await window.electron.hostedServerAccessCode!());
        } catch {
            this.feedback.set('HOSTED_SERVER.CODE_FAILED');
        }
    }
}
