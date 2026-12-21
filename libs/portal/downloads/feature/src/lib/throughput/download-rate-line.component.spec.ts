import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import {
    DownloadRateLineComponent,
    type DownloadRateLine,
    type DownloadRateReader,
} from './download-rate-line.component';

const FRENCH = {
    DOWNLOADS: {
        THROUGHPUT: {
            UNIT: { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go', TB: 'To' },
            PER_SECOND: '/s',
            REMAINING: 'reste {{time}}',
            TIME: {
                HOURS: '{{hours}} h {{minutes}}',
                MINUTES: '{{minutes}} min {{seconds}}',
                SECONDS: '{{seconds}} s',
            },
        },
    },
};

const MIB = 1024 ** 2;

function item(id: number): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `https://example.test/${id}`,
        status: 'downloading',
        createdAt: '2026-11-17T09:00:00Z',
    };
}

@Component({
    imports: [DownloadRateLineComponent],
    template: `
        <app-download-rate-line [item]="item" [rateOf]="reader">
            <span class="sizes">1,2 Go sur 3,1 Go</span>
        </app-download-rate-line>
    `,
})
class HostComponent {
    readonly item = item(7);
    readonly line = signal<DownloadRateLine>({
        rate: 8.4 * MIB,
        remainingSeconds: 228,
    });
    readonly asked: number[] = [];
    readonly reader: DownloadRateReader = (asked) => {
        this.asked.push(asked.id);
        return this.line();
    };
}

describe('DownloadRateLineComponent', () => {
    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [HostComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FRENCH);
        translate.use('fr');
    });

    function render() {
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        const text = () =>
            (fixture.nativeElement as HTMLElement).textContent
                ?.replace(/\s+/g, ' ')
                .trim();
        return { fixture, host: fixture.componentInstance, text };
    }

    it('writes the line of the mock-up around the sizes', () => {
        const { host, text } = render();

        expect(text()).toBe('8,4 Mo/s · 1,2 Go sur 3,1 Go · reste 3 min 48');
        expect(host.asked).toContain(7);
    });

    it('redraws when the rate of its download changes', () => {
        const { fixture, host, text } = render();

        host.line.set({ rate: 512 * 1024, remainingSeconds: 4000 });
        fixture.detectChanges();

        expect(text()).toBe('512 Ko/s · 1,2 Go sur 3,1 Go · reste 1 h 06');
    });

    it('writes neither a zero rate nor an unknown time', () => {
        const { fixture, host, text } = render();

        host.line.set({ rate: 0, remainingSeconds: null });
        fixture.detectChanges();

        expect(text()).toBe('1,2 Go sur 3,1 Go');
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="download-rate"]'
            )
        ).toBeNull();
    });

    it('says the last seconds in seconds, rounded up', () => {
        const { fixture, host, text } = render();

        host.line.set({ rate: MIB, remainingSeconds: 0.2 });
        fixture.detectChanges();

        expect(text()).toBe('1 Mo/s · 1,2 Go sur 3,1 Go · reste 1 s');
    });

    it('is no live region: the card status alone is read aloud', () => {
        const { fixture } = render();
        const element = fixture.nativeElement as HTMLElement;

        expect(element.querySelector('[aria-live]')).toBeNull();
        expect(element.querySelector('[role="status"]')).toBeNull();
    });
});
