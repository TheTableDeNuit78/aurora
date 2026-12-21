import { TestBed } from '@angular/core/testing';
import {
    DownloadProgressRingComponent,
    RING_CIRCUMFERENCE,
    ringDashArray,
    type DownloadRingState,
} from './download-progress-ring.component';

// The ring of the validated mock-up Telechargements-B: 38 % draws
// « 45.4 74.0 » on a radius of 19.

describe('ringDashArray', () => {
    it('fills the arc of the mock-up for 38 %', () => {
        expect(ringDashArray(38)).toBe('45.4 74.0');
    });

    it('clamps to an empty or a full ring', () => {
        const full = RING_CIRCUMFERENCE.toFixed(1);
        expect(ringDashArray(-3)).toBe(`0.0 ${full}`);
        expect(ringDashArray(Number.NaN)).toBe(`0.0 ${full}`);
        expect(ringDashArray(140)).toBe(`${full} 0.0`);
    });
});

describe('DownloadProgressRingComponent', () => {
    function render(percent: number | null, state: DownloadRingState) {
        const fixture = TestBed.createComponent(DownloadProgressRingComponent);
        fixture.componentRef.setInput('percent', percent);
        fixture.componentRef.setInput('state', state);
        fixture.componentRef.setInput('label', 'Progression de Film');
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    const arc = (host: HTMLElement) =>
        host.querySelector('[data-test-id="download-ring-arc"]');
    const label = (host: HTMLElement) =>
        host.querySelector('.download-ring__label')?.textContent?.trim();

    it('is a progress bar for screen readers, with its value', () => {
        const host = render(38.7, 'running');

        expect(host.getAttribute('role')).toBe('progressbar');
        expect(host.getAttribute('aria-valuenow')).toBe('38');
        expect(host.getAttribute('aria-valuemin')).toBe('0');
        expect(host.getAttribute('aria-valuemax')).toBe('100');
        expect(host.getAttribute('aria-label')).toBe('Progression de Film');
        expect(host.classList.contains('download-ring--running')).toBe(true);
        expect(arc(host)?.getAttribute('stroke-dasharray')).toBe('45.4 74.0');
        expect(label(host)).toBe('38%');
    });

    it('draws no arc and no value for an unknown total, and never spins', () => {
        const host = render(null, 'running');

        expect(host.hasAttribute('aria-valuenow')).toBe(false);
        expect(arc(host)).toBeNull();
        expect(label(host)).toBe('');
    });

    it('shows a queued download as a grey 0 %', () => {
        const host = render(0, 'queued');

        expect(host.classList.contains('download-ring--queued')).toBe(true);
        expect(arc(host)).toBeNull();
        expect(label(host)).toBe('0%');
    });

    it('keeps the paused progress in its own colour class', () => {
        const host = render(15, 'paused');

        expect(host.classList.contains('download-ring--paused')).toBe(true);
        expect(label(host)).toBe('15%');
    });

    it('draws a full ring and a check once done', () => {
        const host = render(null, 'done');

        expect(arc(host)?.getAttribute('stroke-dasharray')).toBe(
            ringDashArray(100)
        );
        expect(
            host.querySelector('[data-test-id="download-ring-check"]')
        ).not.toBeNull();
    });

    // T15: the old Aurora's `error` icon (`ecrans-ancien/telechargements.md`
    // l. 304), not a « ! ».
    it('marks a failure with the error icon', () => {
        const host = render(40, 'failed');

        expect(host.classList.contains('download-ring--failed')).toBe(true);
        expect(
            host.querySelector('[data-test-id="download-ring-error"]')
        ).not.toBeNull();
        expect(label(host)).toBe('');
    });

    // T15: a canceled download keeps its grey ring and its figure (l. 302-305).
    it('keeps a canceled download grey with its percentage', () => {
        const host = render(37.2, 'canceled');

        expect(host.classList.contains('download-ring--canceled')).toBe(true);
        expect(arc(host)?.getAttribute('stroke-dasharray')).toBe(
            ringDashArray(37)
        );
        expect(label(host)).toBe('37%');
        expect(
            host.querySelector('[data-test-id="download-ring-error"]')
        ).toBeNull();
    });
});
