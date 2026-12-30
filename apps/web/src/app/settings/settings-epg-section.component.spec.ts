import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormArray, FormControl, FormGroup, Validators } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgImportProgress,
    EpgProgressService,
} from '@iptvnator/epg/data-access';
import { SettingsEpgSectionComponent } from './settings-epg-section.component';
import { SETTINGS_EPG_VIEW_MODE_OPTIONS } from './settings-options';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';

function createForm(offset = 0): FormGroup {
    return new FormGroup({
        epgEnabled: new FormControl(true),
        epgUrl: new FormArray<FormControl<string | null>>([]),
        epgViewMode: new FormControl('timeline'),
        epgOffsetMinutes: new FormControl<number>(offset, [
            Validators.required,
            Validators.min(-720),
            Validators.max(720),
        ]),
        preferUploadedEpgOverXtream: new FormControl(false),
    });
}

describe('SettingsEpgSectionComponent offset stepper', () => {
    let fixture: ComponentFixture<SettingsEpgSectionComponent>;

    function configure(form: FormGroup) {
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('epgUrl', form.get('epgUrl'));
        fixture.componentRef.setInput(
            'epgViewModeOptions',
            SETTINGS_EPG_VIEW_MODE_OPTIONS
        );
        fixture.detectChanges();
        return form;
    }

    const query = (selector: string) =>
        (fixture.nativeElement as HTMLElement).querySelector(selector);

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [SettingsEpgSectionComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsEpgSectionComponent);
    });

    it('hides guide controls while disabled and restores their saved values', () => {
        const form = configure(createForm(90));
        (form.get('epgUrl') as FormArray).push(
            new FormControl('https://example.org/guide.xml')
        );
        form.get('epgEnabled')?.setValue(false);
        fixture.detectChanges();
        expect(query('[data-test-id="toggle-epg-enabled"]')).not.toBeNull();
        expect(query('[data-test-id="epg-disabled-hint"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-view-mode"]')).toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).toBeNull();
        expect(form.get('epgOffsetMinutes')?.value).toBe(90);
        expect(form.get('epgUrl')?.value).toEqual([
            'https://example.org/guide.xml',
        ]);
        form.get('epgEnabled')?.setValue(true);
        fixture.detectChanges();
        expect(query('[data-setting-id="epg-view-mode"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).not.toBeNull();
    });

    // A playlist's own guide has no row among the sources: its failure is
    // written here too, even without a single source.
    it('writes a failed guide above the sources, source or not', async () => {
        const failures = signal<EpgImportProgress[]>([]);
        fixture.destroy();
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [SettingsEpgSectionComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EpgProgressService,
                    useValue: { imports: signal([]), failures },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsEpgSectionComponent);
        configure(createForm());
        const failed = '[data-test-id="epg-import-failure"]';
        expect(query('[data-test-id="epg-sources-empty"]')).not.toBeNull();
        expect(query(failed)).toBeNull();

        failures.set([
            { url: 'https://example.org/playlist.xml', status: 'error' },
        ]);
        fixture.detectChanges();
        const row = query(failed);
        expect(row?.textContent).toContain('example.org/playlist.xml');
        expect(
            row &&
                row.compareDocumentPosition(
                    query('[data-setting-id="epg-sources"]') as Node
                ) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it('moves the offset by one step and stages the change', () => {
        const form = configure(createForm(0));

        fixture.componentInstance.stepOffset(30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(30);
        expect(form.get('epgOffsetMinutes')?.dirty).toBe(true);
        expect(form.dirty).toBe(true);

        fixture.componentInstance.stepOffset(-30);
        fixture.componentInstance.stepOffset(-30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(-30);
    });

    it('clamps the buttons to the accepted range and recovers a bad value', () => {
        const form = configure(createForm(710));

        fixture.componentInstance.stepOffset(30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(720);

        form.get('epgOffsetMinutes')?.setValue(Number.NaN);
        fixture.componentInstance.stepOffset(-30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(-30);
    });

    it('shows the range error under the stepper for a typed value out of range', () => {
        const form = configure(createForm(0));

        expect(query('.settings-field-error')).toBeNull();

        form.get('epgOffsetMinutes')?.setValue(900);
        fixture.detectChanges();

        expect(query('.settings-stepper--invalid')).not.toBeNull();
        expect(query('.settings-field-error')).not.toBeNull();
    });

    it('offers Add in the empty state and in the header once a source exists', () => {
        const form = configure(createForm());
        const addButtons = () =>
            Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    'button'
                )
            ).filter((button) =>
                button.textContent?.includes('SETTINGS.ADD_EPG_SOURCE')
            );

        expect(query('[data-test-id="epg-sources-empty"]')).not.toBeNull();
        expect(addButtons()).toHaveLength(1);
        expect(query('.settings-section__actions')).toBeNull();

        (form.get('epgUrl') as FormArray).push(new FormControl('https://x'));
        fixture.detectChanges();

        expect(query('[data-test-id="epg-sources-empty"]')).toBeNull();
        expect(addButtons()).toHaveLength(1);
        expect(
            query('.settings-section__actions')?.contains(addButtons()[0])
        ).toBe(true);
        expect(query('.settings-section__count')?.textContent?.trim()).toBe(
            '1'
        );
    });

    // The states, one word longer than the other, pushed the addresses of
    // two rows out of line; an address not typed yet has none.
    it('keeps the place of the state before an address is typed', () => {
        const form = configure(createForm());
        (form.get('epgUrl') as FormArray).push(new FormControl(''));
        fixture.detectChanges();

        const parts = () =>
            Array.from(query('.epg-source-row')?.children ?? []).map(
                (part) => part.className.split(' ')[0] || part.tagName
            );
        const before = parts();
        expect(before).toHaveLength(3);
        expect(before.slice(1)).toEqual([
            'epg-source-row__state',
            'epg-source-row__actions',
        ]);
        expect(query('app-epg-source-status')).toBeNull();

        (form.get('epgUrl') as FormArray)
            .at(0)
            .setValue('https://example.org/guide.xml');
        fixture.detectChanges();
        expect(parts()).toEqual(before);
        expect(
            query('.epg-source-row__state app-epg-source-status')
        ).not.toBeNull();
    });

    it('removes a source with the bin, last of its buttons', () => {
        const form = configure(createForm());
        (form.get('epgUrl') as FormArray).push(new FormControl('https://x'));
        fixture.detectChanges();
        const removed: number[] = [];
        fixture.componentInstance.removeEpgSource.subscribe((index) =>
            removed.push(index)
        );

        const buttons = Array.from(
            query('.epg-source-row__actions')?.querySelectorAll('button') ?? []
        );
        const bin = buttons.at(-1);
        expect(bin?.getAttribute('data-test-id')).toBe('epg-source-remove');
        expect(
            bin?.querySelector('mat-icon')?.getAttribute('svgIcon') ??
                bin
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
        ).toBe('delete');
        bin?.click();
        expect(removed).toEqual([0]);
    });

    it('renders only the display settings without XMLTV sources (browser PWA)', () => {
        const form = new FormGroup({
            epgEnabled: new FormControl(true),
            epgViewMode: new FormControl('timeline'),
            epgOffsetMinutes: new FormControl<number>(0),
        });
        fixture.componentRef.setInput('form', form);
        // The settings form has no `epgUrl` array without XMLTV sources.
        fixture.componentRef.setInput('epgUrl', null);
        fixture.componentRef.setInput('showsXmltvSources', false);
        fixture.componentRef.setInput(
            'epgViewModeOptions',
            SETTINGS_EPG_VIEW_MODE_OPTIONS
        );
        fixture.detectChanges();

        expect(query('[data-test-id="select-epg-view-mode"]')).not.toBeNull();
        expect(query('[data-test-id="epg-offset-minutes"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).toBeNull();
        expect(query('[data-setting-id="prefer-uploaded-epg"]')).toBeNull();
        expect(query('[data-setting-id="epg-clear-data"]')).toBeNull();
    });

    // 4.54: a phone draws no guide under its player, so its view changes
    // nothing there; the shift still moves the programme on the air.
    it('offers no guide view on a phone, keeps the shift and the saved view', () => {
        const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (media: string) => ({
                matches: media === TOUCH_PHONE_MEDIA,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            }),
        });
        try {
            fixture.destroy();
            fixture = TestBed.createComponent(SettingsEpgSectionComponent);
            const form = createForm();
            form.get('epgViewMode')?.setValue('list');
            configure(form);

            expect(query('[data-setting-id="epg-view-mode"]')).toBeNull();
            expect(query('[data-setting-id="epg-enabled"]')).not.toBeNull();
            expect(query('[data-setting-id="epg-offset"]')).not.toBeNull();
            expect(form.getRawValue().epgViewMode).toBe('list');
            expect(form.dirty).toBe(false);
        } finally {
            if (kept) Object.defineProperty(globalThis, 'matchMedia', kept);
            else delete (globalThis as Partial<typeof globalThis>).matchMedia;
        }
    });

    it('keeps the XMLTV sources, preference and clear action by default (desktop)', () => {
        configure(createForm());

        expect(query('[data-setting-id="epg-view-mode"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-offset"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).not.toBeNull();
        expect(query('[data-setting-id="prefer-uploaded-epg"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-clear-data"]')).not.toBeNull();
    });
});
