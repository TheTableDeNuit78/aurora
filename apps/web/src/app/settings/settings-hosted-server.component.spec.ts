import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
    HostedServerCommand,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsHostedServerComponent } from './settings-hosted-server.component';

const address = '192.168.40.5';
const otherAddress = '192.168.40.6';
const localUrl = 'http://127.0.0.1:4334';
const lanUrl = `http://${address}:4334`;

describe('hosted server settings', () => {
    const originalElectron = window.electron;
    const control = jest.fn<
        Promise<HostedServerStatus>,
        [HostedServerCommand]
    >();
    const accessCode = jest.fn<Promise<string>, []>();
    const copy = jest.fn();
    let fixture: ComponentFixture<SettingsHostedServerComponent>;
    let component: SettingsHostedServerComponent;

    beforeEach(() => {
        jest.resetAllMocks();
        jest.useFakeTimers();
        window.electron = {
            hostedServerControl: control,
            hostedServerAccessCode: accessCode,
        } as unknown as typeof window.electron;
        control.mockResolvedValue({
            state: 'stopped',
            availableAddresses: [address, otherAddress],
        });
        TestBed.configureTestingModule({
            imports: [SettingsHostedServerComponent, TranslateModule.forRoot()],
            providers: [{ provide: Clipboard, useValue: { copy } }],
        });
        fixture = TestBed.createComponent(SettingsHostedServerComponent);
        component = fixture.componentInstance;
    });

    afterEach(() => {
        fixture.destroy();
        window.electron = originalElectron;
        jest.useRealTimers();
    });

    it('starts without exposing the server to the LAN unless the user opts in', async () => {
        await jest.advanceTimersByTimeAsync(0);
        expect(component.address()).toBe(address);
        expect(component.shareLan()).toBe(false);
        control.mockResolvedValueOnce({ state: 'running', localUrl });
        component.start();
        component.start();
        expect(control.mock.calls).toEqual([['status'], [{ start: true }]]);
        await jest.advanceTimersByTimeAsync(0);
        expect(component.status()).toMatchObject({
            state: 'running',
            localUrl,
        });
    });

    it('uses the chosen address for LAN hosting and waits for an interface to be available', async () => {
        control.mockResolvedValueOnce({
            state: 'stopped',
            availableAddresses: [],
        });
        await jest.advanceTimersByTimeAsync(0);
        component.lanChoice.set(true);
        component.start();
        expect(control.mock.calls).toEqual([['status']]);
        await jest.advanceTimersByTimeAsync(3000);
        component.addressChoice.set(otherAddress);
        control.mockResolvedValueOnce({
            state: 'running',
            lanAddress: otherAddress,
        });
        component.start();
        expect(control).toHaveBeenLastCalledWith({
            start: true,
            lanAddress: otherAddress,
        });
        await jest.advanceTimersByTimeAsync(0);
        expect(component.status()).toMatchObject({
            state: 'running',
            lanAddress: otherAddress,
        });
    });

    it('ignores a late poll after starting and clears the QR code after the server goes offline', async () => {
        let resolveOldStatus!: (status: HostedServerStatus) => void;
        control.mockReturnValueOnce(
            new Promise((resolve) => {
                resolveOldStatus = resolve;
            })
        );
        await jest.advanceTimersByTimeAsync(0);
        control.mockResolvedValueOnce({ state: 'running', localUrl, lanUrl });
        await component.control({ start: true });
        resolveOldStatus({ state: 'stopped' });
        await jest.advanceTimersByTimeAsync(0);
        expect(component.status().state).toBe('running');
        accessCode.mockResolvedValueOnce('synthetic-code');
        await component.showQr();
        expect(component.qrCode()).toBe('synthetic-code');
        control.mockResolvedValueOnce({ state: 'stopped' });
        await jest.advanceTimersByTimeAsync(3000);
        expect(component.status().state).toBe('stopped');
        expect(component.qrCode()).toBe('');
    });

    // Hugo, 3 Dec 2026 at 15:08: « il y a 2 fois le code donc soit sup le
    // fait d'afficher ou masque le code acces ou sup le truc juste en
    // dessous » — the big « Code du téléphone » below (3R-TEL-CODE6, his
    // choice of 1 Dec) stays; the card's own show/hide and its line go.
    it('shows the code once: no « Afficher le code d’accès » nor its line on the card', async () => {
        control.mockResolvedValue({ state: 'running', localUrl, lanUrl });
        accessCode.mockResolvedValue('746918');
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        const host: HTMLElement = fixture.nativeElement;
        const labels = Array.from(host.querySelectorAll('button')).map(
            (button) => button.textContent?.trim()
        );
        expect(labels).toEqual([
            'HOSTED_SERVER.COPY_ADDRESS',
            'HOSTED_SERVER.SHOW_QR',
            'HOSTED_SERVER.STOP',
        ]);
        expect(host.querySelector('#hosted-server-code')).toBeNull();
        expect(host.textContent).not.toContain('746918');
        expect(accessCode).not.toHaveBeenCalled();
    });

    it('shows the phone QR as the address with its code, and clears it when the server stops (T3, C237 a)', async () => {
        control.mockResolvedValueOnce({ state: 'running', localUrl, lanUrl });
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        const host: HTMLElement = fixture.nativeElement;
        expect(
            host.querySelector('[data-test-id="hosted-server-qr"]')
        ).toBeNull();
        accessCode.mockResolvedValueOnce('synthetic code/+');
        (
            host.querySelector(
                '[data-test-id="hosted-server-show-qr"]'
            ) as HTMLButtonElement
        ).click();
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(component.qrData()).toBe(
            `${lanUrl}/#c=synthetic%20code%2F%2B`
        );
        expect(
            host.querySelector('[data-test-id="hosted-server-qr"] qrcode')
        ).not.toBeNull();
        // The code itself is never written as text beside the QR.
        expect(host.textContent).not.toContain('synthetic code/+');
        await component.showQr();
        expect(component.qrData()).toBe('');
        expect(accessCode).toHaveBeenCalledTimes(1);

        accessCode.mockResolvedValueOnce('synthetic-code');
        await component.showQr();
        expect(component.qrData()).toBe(`${lanUrl}/#c=synthetic-code`);
        control.mockResolvedValueOnce({ state: 'stopped' });
        await jest.advanceTimersByTimeAsync(3000);
        expect(component.qrCode()).toBe('');
        expect(component.qrData()).toBe('');

        accessCode.mockRejectedValueOnce(new Error('synthetic bridge error'));
        await component.showQr();
        expect(component.feedback()).toBe('HOSTED_SERVER.CODE_FAILED');
    });

    it('reports IPC errors and recovers on a later poll', async () => {
        control.mockRejectedValueOnce(new Error('synthetic bridge error'));
        await jest.advanceTimersByTimeAsync(0);
        expect(component.status()).toEqual({
            state: 'error',
            error: 'startup',
        });
        control.mockRejectedValueOnce(new Error('synthetic start failure'));
        await component.control({ start: true });
        expect(component.busy()).toBe(false);
        expect(component.status()).toEqual({
            state: 'error',
            error: 'startup',
        });
        await jest.advanceTimersByTimeAsync(3000);
        expect(component.status().state).toBe('stopped');
    });

    it('copies the address with its code and reports failures without exposing details', async () => {
        // Hugo, 1 Dec 2026 at 13:23: the copied address joins the phone
        // alone — it carries the code, as the QR does.
        accessCode.mockResolvedValue('synthetic code/1');
        copy.mockReturnValueOnce(true).mockReturnValueOnce(false);
        await component.copyAddress(lanUrl);
        expect(copy).toHaveBeenLastCalledWith(
            `${lanUrl}/#c=synthetic%20code%2F1`
        );
        expect(component.feedback()).toBe('HOSTED_SERVER.ADDRESS_COPIED');
        await component.copyAddress(lanUrl);
        expect(component.feedback()).toBe('HOSTED_SERVER.COPY_FAILED');
        // The bridge fails: the bare address, as before.
        accessCode.mockRejectedValueOnce(new Error('synthetic bridge error'));
        copy.mockReturnValueOnce(true);
        await component.copyAddress(lanUrl);
        expect(copy).toHaveBeenLastCalledWith(lanUrl);
        expect(component.feedback()).toBe('HOSTED_SERVER.ADDRESS_COPIED');
    });
});
