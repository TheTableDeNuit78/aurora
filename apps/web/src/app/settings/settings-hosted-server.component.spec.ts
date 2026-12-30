import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
    HostedServerCommand,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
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
        // 5-REGLAGES-DEMARRER-SERVEUR-314MS-F8: the server gets ready before
        // the click, and nothing shows it — as the page opens, once.
        await jest.advanceTimersByTimeAsync(3000);
        expect(control.mock.calls.splice(1)).toEqual([['prepare'], ['status']]);
        fixture.detectChanges();
        const start = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="hosted-server-start"]'
        );
        for (const before of ['pointerenter', 'focus', 'pointerdown'])
            start?.dispatchEvent(new Event(before));
        expect(control.mock.calls.splice(1)).toEqual([
            ['prepare'],
            ['prepare'],
            ['prepare'],
        ]);
        expect(component.busy()).toBe(false);
        expect(component.status().state).toBe('stopped');
        control.mockResolvedValueOnce({ state: 'running', localUrl });
        component.start();
        component.prepare();
        // 5-GESTES-F1: the card answers the click, not the server.
        expect(component.busy()).toBe(true);
        expect(component.status().state).toBe('starting');
        component.start();
        expect(control.mock.calls).toEqual([['status'], [{ start: true }]]);
        await jest.advanceTimersByTimeAsync(0);
        expect(component.status()).toMatchObject({
            state: 'running',
            localUrl,
        });
        const stopped = component.control('stop');
        expect(component.status().state).toBe('stopping');
        await stopped;
        expect(component.status().state).toBe('stopped');
        // Stopped on purpose: nothing gets ready again by itself.
        control.mockClear();
        await jest.advanceTimersByTimeAsync(3000);
        expect(control.mock.calls).toEqual([['status']]);
    });

    // 5-REGLAGES-SAUVEGARDE-ET-TELEPHONE-VIDES-D-ABORD-F3: at every visit,
    // the page opened without this card, which then pushed the rest down.
    it('opens again on what the main process said last, then leaves it the last word', async () => {
        const shown = (): string | undefined =>
            (fixture.nativeElement as HTMLElement)
                .querySelector('[data-test-id="hosted-server-status"]')
                ?.textContent?.trim();
        /** Left, then opened again, its answer held: the first image. */
        const reopen = () => {
            let say!: (status: HostedServerStatus) => void;
            control.mockReturnValueOnce(
                new Promise((resolve) => (say = resolve))
            );
            fixture.destroy();
            fixture = TestBed.createComponent(SettingsHostedServerComponent);
            fixture.detectChanges();
            return async (status: HostedServerStatus) => {
                await jest.advanceTimersByTimeAsync(0);
                say(status);
                await jest.advanceTimersByTimeAsync(0);
                fixture.detectChanges();
            };
        };
        control.mockResolvedValueOnce({ state: 'running', localUrl, lanUrl });
        await jest.advanceTimersByTimeAsync(0);
        // Already running: nothing to get ready.
        expect(control.mock.calls).toEqual([['status']]);
        let say = reopen();
        expect(shown()).toBe('HOSTED_SERVER.STATE_running');
        expect(fixture.nativeElement.textContent).toContain(lanUrl);
        await say({ state: 'error', error: 'port' });
        expect(shown()).toBe('HOSTED_SERVER.STATE_error');

        // Started or stopped from the card: the next visit knows it.
        control.mockResolvedValueOnce({ state: 'running', localUrl });
        await fixture.componentInstance.control({ start: true });
        say = reopen();
        expect(shown()).toBe('HOSTED_SERVER.STATE_running');
        await say({ state: 'stopped' });
        expect(shown()).toBe('HOSTED_SERVER.STATE_stopped');
    });

    // C531 A (Hugo #2347): its « Comment lancer un serveur sur cet
    // ordinateur » led to IPTVnator's GitHub (its docker README): gone.
    it('shows its title and line without any link outside the app', async () => {
        fixture.detectChanges();
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        const host: HTMLElement = fixture.nativeElement;
        expect(host.querySelector('.server-header h2')?.textContent).toContain(
            'HOSTED_SERVER.TITLE'
        );
        expect(host.querySelector('.server-header p')?.textContent).toContain(
            'HOSTED_SERVER.DESCRIPTION'
        );
        expect(host.querySelectorAll('a').length).toBe(0);
        expect(host.textContent).not.toContain('GUIDE');
    });

    it('uses the chosen address for LAN hosting and waits for an interface to be available', async () => {
        control.mockResolvedValueOnce({
            state: 'stopped',
            availableAddresses: [],
        });
        await jest.advanceTimersByTimeAsync(0);
        component.lanChoice.set(true);
        component.start();
        expect(control.mock.calls).toEqual([['status'], ['prepare']]);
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
        expect(component.qrData()).toBe(`${lanUrl}/#c=synthetic%20code%2F%2B`);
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

    // 3R-TEL-ADRESSE-CHANGE (3 Dec 2026: 192.168.1.94 at 15:08, 192.168.1.28
    // at 16:45): the box gave the PC another address, the phone still opens
    // the old one.
    const changed: HostedServerStatus = {
        state: 'running',
        localUrl,
        lanUrl,
        lanAddress: address,
        availableAddresses: [address],
        previousLanAddress: '192.168.1.94',
        lanMac: 'aa:bb:cc:dd:ee:ff',
    };
    async function showStatus(status: HostedServerStatus) {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            HOSTED_SERVER: {
                ADDRESS_CHANGED: 'before {{previous}}',
                ADDRESS_RESERVE: 'reserve {{address}} mac {{mac}}',
                ADDRESS_CHANGED_DONE: 'Done',
            },
        });
        translate.use('en');
        control.mockResolvedValue(status);
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('tells that the address changed, which one the phone knew, and how to keep it', async () => {
        const host = await showStatus(changed);

        const notice = host.querySelector(
            '[data-test-id="hosted-server-address-changed"]'
        );
        expect(notice?.getAttribute('role')).toBe('status');
        expect(notice?.classList.contains('hosted-address-changed')).toBe(true);
        expect(notice?.textContent).toContain('before 192.168.1.94');
        expect(
            host
                .querySelector('[data-test-id="hosted-server-address-reserve"]')
                ?.textContent?.trim()
        ).toBe(`reserve ${address} mac aa:bb:cc:dd:ee:ff`);
        expect(
            notice?.querySelector(
                '[data-test-id="hosted-server-address-reserve"]'
            )
        ).not.toBeNull();
        expect(
            notice
                ?.querySelector(
                    '[data-test-id="hosted-server-address-changed-done"]'
                )
                ?.textContent?.trim()
        ).toBe('Done');
    });

    it('tells nothing without an old address, when it is the current one, without a LAN link, or when not running', async () => {
        const host = await showStatus({
            ...changed,
            previousLanAddress: undefined,
        });
        expect(component.previousAddress()).toBe('');
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).toBeNull();

        control.mockResolvedValue({ ...changed, previousLanAddress: address });
        await jest.advanceTimersByTimeAsync(3000);
        expect(component.status()).toEqual({
            ...changed,
            previousLanAddress: address,
        });
        fixture.detectChanges();
        expect(component.previousAddress()).toBe('');
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).toBeNull();

        control.mockResolvedValue({ ...changed, lanUrl: undefined });
        await jest.advanceTimersByTimeAsync(3000);
        expect(component.status()).toEqual({ ...changed, lanUrl: undefined });
        fixture.detectChanges();
        expect(component.previousAddress()).toBe('');
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).toBeNull();

        control.mockResolvedValue({
            state: 'stopped',
            availableAddresses: [address],
            previousLanAddress: '192.168.1.94',
        });
        await jest.advanceTimersByTimeAsync(3000);
        expect(component.status().state).toBe('stopped');
        fixture.detectChanges();
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).toBeNull();

        control.mockResolvedValue({ ...changed, state: 'stopping' });
        await jest.advanceTimersByTimeAsync(3000);
        fixture.detectChanges();
        expect(component.status().state).toBe('stopping');
        expect(component.status()).toEqual({ ...changed, state: 'stopping' });
        expect(component.previousAddress()).toBe('');
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).toBeNull();
    });

    it('tells the change without the box line when the MAC is unknown', async () => {
        const host = await showStatus({ ...changed, lanMac: undefined });

        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-test-id="hosted-server-address-reserve"]')
        ).toBeNull();
    });

    it('sends « C’est fait » once, the server still running, then hides the notice', async () => {
        const host = await showStatus(changed);
        let answer!: (status: HostedServerStatus) => void;
        control.mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        const done = host.querySelector(
            '[data-test-id="hosted-server-address-changed-done"]'
        ) as HTMLButtonElement;
        accessCode.mockResolvedValue('synthetic-code');
        await component.showQr();
        component.feedback.set('HOSTED_SERVER.ADDRESS_COPIED');

        done.click();
        done.click();
        const statusCallsBefore = control.mock.calls.filter(
            ([command]) => command === 'status'
        ).length;
        await jest.advanceTimersByTimeAsync(3000);
        expect(
            control.mock.calls.filter(
                ([command]) => command === 'forget-previous-address'
            )
        ).toHaveLength(1);
        expect(
            control.mock.calls.filter(([command]) => command === 'status')
        ).toHaveLength(statusCallsBefore);
        expect(component.status().state).toBe('running');
        fixture.detectChanges();
        expect(done.disabled).toBe(true);

        answer({ ...changed, previousLanAddress: undefined });
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).toBeNull();
        expect(component.qrCode()).toBe('synthetic-code');
        expect(component.feedback()).toBe('HOSTED_SERVER.ADDRESS_COPIED');
        expect(component.busy()).toBe(false);
        const later: HostedServerStatus = {
            ...changed,
            previousLanAddress: undefined,
            lanMac: 'aa:bb:cc:dd:ee:00',
        };
        control.mockResolvedValue(later);
        await jest.advanceTimersByTimeAsync(3000);
        expect(
            control.mock.calls.filter(([command]) => command === 'status')
        ).toHaveLength(statusCallsBefore + 1);
        expect(component.status()).toEqual(later);
    });

    it('drops a status read still in flight when « C’est fait » is clicked', async () => {
        const host = await showStatus(changed);
        let lateRead!: (status: HostedServerStatus) => void;
        control.mockReturnValueOnce(
            new Promise((resolve) => {
                lateRead = resolve;
            })
        );
        await jest.advanceTimersByTimeAsync(3000); // the 3 s read waits
        expect(control).toHaveBeenLastCalledWith('status');
        control.mockResolvedValueOnce({
            ...changed,
            previousLanAddress: undefined,
        });
        (
            host.querySelector(
                '[data-test-id="hosted-server-address-changed-done"]'
            ) as HTMLButtonElement
        ).click();
        await jest.advanceTimersByTimeAsync(0);
        lateRead(changed); // the old read answers after « C’est fait »
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(component.status().previousLanAddress).toBeUndefined();
        expect(component.previousAddress()).toBe('');
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).toBeNull();
    });

    it('drops a failing status read still in flight when « C’est fait » is clicked', async () => {
        await showStatus(changed);
        let lateFail!: (error: Error) => void;
        control.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                lateFail = reject;
            })
        );
        await jest.advanceTimersByTimeAsync(3000); // the 3 s read waits
        expect(control).toHaveBeenLastCalledWith('status');
        control.mockResolvedValueOnce({
            ...changed,
            previousLanAddress: undefined,
        });
        await component.forgetPreviousAddress();
        lateFail(new Error('synthetic late failure'));
        await jest.advanceTimersByTimeAsync(0);
        expect(component.status()).toEqual({
            ...changed,
            previousLanAddress: undefined,
        });
    });

    it('drops the QR code when « C’est fait » answers that the server stopped', async () => {
        const host = await showStatus(changed);
        accessCode.mockResolvedValue('synthetic-code');
        await component.showQr();
        expect(component.qrCode()).toBe('synthetic-code');
        control.mockResolvedValueOnce({ state: 'stopped' });

        (
            host.querySelector(
                '[data-test-id="hosted-server-address-changed-done"]'
            ) as HTMLButtonElement
        ).click();
        await jest.advanceTimersByTimeAsync(0);
        expect(component.status().state).toBe('stopped');
        expect(component.qrCode()).toBe('');
    });

    it('keeps the notice when « C’est fait » fails, the button usable again', async () => {
        const host = await showStatus(changed);
        control.mockRejectedValueOnce(new Error('synthetic bridge error'));
        accessCode.mockResolvedValue('synthetic-code');
        await component.showQr();
        component.feedback.set('HOSTED_SERVER.ADDRESS_COPIED');

        (
            host.querySelector(
                '[data-test-id="hosted-server-address-changed-done"]'
            ) as HTMLButtonElement
        ).click();
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(
            host.querySelector('[data-test-id="hosted-server-address-changed"]')
        ).not.toBeNull();
        expect(
            (
                host.querySelector(
                    '[data-test-id="hosted-server-address-changed-done"]'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(false);
        expect(component.status().state).toBe('running');
        expect(
            control.mock.calls.filter(
                ([command]) => command === 'forget-previous-address'
            )
        ).toHaveLength(1);
        expect(component.busy()).toBe(false);
        expect(component.status()).toEqual(changed);
        expect(component.qrCode()).toBe('synthetic-code');
        expect(component.feedback()).toBe('HOSTED_SERVER.ADDRESS_COPIED');
    });
});
