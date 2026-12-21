import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgImportProgress,
    EpgProgressService,
    EpgRuntimeBridgeService,
} from '@iptvnator/epg/data-access';
import { EpgSourceStatusComponent } from './epg-source-status.component';

/** Writable double for the bridge's read-only capability getters. */
type EpgBridgeStub = {
    -readonly [K in keyof EpgRuntimeBridgeService]?: EpgRuntimeBridgeService[K];
};

describe('EpgSourceStatusComponent', () => {
    let fixture: ComponentFixture<EpgSourceStatusComponent>;
    let component: EpgSourceStatusComponent;
    let epgBridge: EpgBridgeStub;
    const imports = signal<EpgImportProgress[]>([]);

    beforeEach(async () => {
        epgBridge = {
            checkFreshness: jest.fn().mockResolvedValue({
                freshUrls: ['https://example.com/epg.xml'],
                staleUrls: [],
            }),
            supportsSourceFreshness: false,
        };
        imports.set([]);

        await TestBed.configureTestingModule({
            imports: [EpgSourceStatusComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EpgProgressService,
                    useValue: { imports },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: epgBridge,
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    function createComponent(url = 'https://example.com/epg.xml'): void {
        fixture = TestBed.createComponent(EpgSourceStatusComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('url', url);
    }

    it('does not check source freshness when the EPG bridge cannot check freshness', async () => {
        createComponent();

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).not.toHaveBeenCalled();
        expect(component.status()).toBe('unknown');
    });

    it('loads source freshness through the EPG runtime bridge', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledWith([url], 12);
        expect(component.status()).toBe('fresh');
    });

    // The dot is the sheet's; an icon beside it would tell the state twice.
    it.each([
        ['queued', 'EPG.QUEUED'],
        ['loading', 'EPG.LOADING'],
        ['error', 'SETTINGS.EPG_STATUS_ERROR'],
    ] as const)('tells « %s » in a word, without an icon', (status, word) => {
        const url = 'https://example.com/epg.xml';
        imports.set([{ url, status }]);
        createComponent(url);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector(`.status--${status}`)).not.toBeNull();
        expect(host.textContent?.trim()).toBe(word);
        expect(host.querySelector('mat-icon')).toBeNull();
        expect(host.querySelector('mat-progress-spinner') !== null).toBe(
            status === 'loading'
        );
    });

    // The row keeps its component while its address is edited: the new one,
    // never loaded, was called up to date.
    it('does not call an edited address up to date', async () => {
        epgBridge.supportsSourceFreshness = true;
        createComponent();
        fixture.detectChanges();
        await fixture.whenStable();

        const edited = 'https://example.com/other.xml';
        fixture.componentRef.setInput('url', edited);
        fixture.detectChanges();
        expect(component.status()).toBe('unknown');

        imports.set([{ url: edited, status: 'error' }]);
        expect(component.status()).toBe('error');
        imports.set([{ url: edited, status: 'complete' }]);
        fixture.detectChanges();
        imports.set([]);
        expect(component.status()).toBe('fresh');
    });
});
