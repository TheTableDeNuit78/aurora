import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { SettingsContextService } from '@iptvnator/workspace/shell/util/settings-context';
import { SettingsNavigationFacade } from './settings-navigation.facade';
import { SettingsPageHeadComponent } from './settings-page-head.component';
import { SettingsSearchFacade } from './settings-search.facade';

/**
 * Defect #20 (seen by window 5 on 20 Nov 2026 at 22:32): typing in the
 * Settings field also opened the header's, which took the place of two bar
 * tabs. The header now leaves the search to this page (mock-up
 * reglages.html: no magnifier in the bar), so the page's field takes over
 * what the header's did there: Ctrl/Cmd+F (in the desktop app, like the
 * shell) and Enter for the best match.
 */
describe('SettingsPageHeadComponent', () => {
    let fixture: ComponentFixture<SettingsPageHeadComponent>;
    let search: {
        query: ReturnType<typeof signal<string>>;
        setQuery: jest.Mock;
        openBestMatch: jest.Mock;
    };
    const isOverview = signal(false);

    function render(isElectron = true): HTMLInputElement {
        search = {
            query: signal('player'),
            setQuery: jest.fn(),
            openBestMatch: jest.fn(),
        };
        TestBed.configureTestingModule({
            imports: [SettingsPageHeadComponent, TranslateModule.forRoot()],
            providers: [
                SettingsContextService,
                { provide: SettingsSearchFacade, useValue: search },
                {
                    provide: SettingsNavigationFacade,
                    useValue: {
                        activeSection: signal('general'),
                        isOverview,
                        sectionNav: [],
                        openSection: jest.fn(),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron },
                },
            ],
        });
        fixture = TestBed.createComponent(SettingsPageHeadComponent);
        fixture.componentRef.setInput('overview', {
            settings: 30,
            sections: 8,
            changed: 0,
        });
        fixture.detectChanges();
        document.body.append(fixture.nativeElement);
        return fixture.nativeElement.querySelector(
            '[data-test-id="settings-page-search"]'
        );
    }

    function find(): KeyboardEvent {
        const event = new KeyboardEvent('keydown', {
            key: 'f',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(event);
        return event;
    }

    afterEach(() => {
        fixture.nativeElement.remove();
        document
            .querySelectorAll('.cdk-overlay-backdrop')
            .forEach((backdrop) => backdrop.remove());
        isOverview.set(false);
        TestBed.resetTestingModule();
    });

    it('Ctrl+F focuses the page field and selects its text, in the desktop app', () => {
        const field = render();
        expect(document.activeElement).not.toBe(field);

        const event = find();

        expect(event.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(field);
        expect([field.selectionStart, field.selectionEnd]).toEqual([0, 6]);
    });

    it('leaves Ctrl+F to the browser on the web, and to an open overlay', () => {
        let field = render(false);
        let event = find();
        expect(event.defaultPrevented).toBe(false);
        expect(document.activeElement).not.toBe(field);

        fixture.nativeElement.remove();
        TestBed.resetTestingModule();
        field = render();
        const backdrop = document.createElement('div');
        backdrop.className = 'cdk-overlay-backdrop';
        document.body.append(backdrop);
        event = find();
        expect(event.defaultPrevented).toBe(false);
        expect(document.activeElement).not.toBe(field);
    });

    it('Enter opens the best match, from a section and from the summary', () => {
        let field = render();
        field.value = 'stream format';
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(search.openBestMatch).toHaveBeenCalledWith('stream format');

        fixture.nativeElement.remove();
        TestBed.resetTestingModule();
        isOverview.set(true);
        field = render();
        field.value = 'ambient';
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(search.openBestMatch).toHaveBeenCalledWith('ambient');
    });
});
