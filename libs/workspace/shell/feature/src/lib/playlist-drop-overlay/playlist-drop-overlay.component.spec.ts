import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { M3uPlaylistsShownService } from '@iptvnator/m3u-state';
import {
    PlaylistDropOverlayComponent,
    PlaylistDropOverlayState,
} from './playlist-drop-overlay.component';

// 3B-SAUVEGARDE-FICHIER: the card says what the dropped file does — a
// playlist added, or the backup taken back — and why one is refused.
describe('PlaylistDropOverlayComponent', () => {
    function render(state: PlaylistDropOverlayState, m3uShown = true) {
        TestBed.configureTestingModule({
            imports: [PlaylistDropOverlayComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: signal(m3uShown) },
                },
            ],
        });
        const fixture = TestBed.createComponent(PlaylistDropOverlayComponent);
        fixture.componentRef.setInput('state', state);
        fixture.detectChanges();
        const el = fixture.nativeElement as HTMLElement;
        return {
            el,
            title: el
                .querySelector('.drop-overlay__title')
                ?.textContent?.trim(),
            body: el.querySelector('.drop-overlay__body')?.textContent?.trim(),
            rejected: !!el.querySelector('.drop-overlay__card.is-rejected'),
        };
    }

    it('shows nothing at rest', () => {
        const { el } = render({ kind: 'idle' });
        expect(el.querySelector('.drop-overlay__card')).toBeNull();
        expect(el.getAttribute('aria-hidden')).toBe('true');
    });

    it.each<[PlaylistDropOverlayState, string, string, boolean]>([
        [
            { kind: 'dragging' },
            'WORKSPACE.SHELL.DROP_OVERLAY_TITLE',
            'WORKSPACE.SHELL.DROP_OVERLAY_BODY',
            false,
        ],
        [
            { kind: 'dragging', backup: false },
            'WORKSPACE.SHELL.DROP_OVERLAY_TITLE',
            'WORKSPACE.SHELL.DROP_OVERLAY_BODY',
            false,
        ],
        [
            { kind: 'dragging', backup: true },
            'WORKSPACE.SHELL.DROP_BACKUP_TITLE',
            'WORKSPACE.SHELL.DROP_BACKUP_BODY',
            false,
        ],
        [
            { kind: 'restoring' },
            'WORKSPACE.SHELL.DROP_BACKUP_RESTORING',
            'WORKSPACE.SHELL.DROP_BACKUP_RESTORING_BODY',
            false,
        ],
        [
            { kind: 'rejected', reason: 'unsupported' },
            'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_UNSUPPORTED',
            'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_BODY',
            true,
        ],
        [
            { kind: 'rejected', reason: 'empty' },
            'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_EMPTY',
            'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_BODY',
            true,
        ],
        [
            { kind: 'rejected', reason: 'read-error' },
            'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_READ_ERROR',
            'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_BODY',
            true,
        ],
        [
            { kind: 'rejected', reason: 'not-backup' },
            'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_NOT_BACKUP',
            'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_BODY',
            true,
        ],
        [
            { kind: 'rejected', reason: 'restore-failed' },
            'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_FAILED',
            'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_BODY',
            true,
        ],
    ])('%o says %s', (state, title, body, rejected) => {
        const shown = render(state);
        expect(shown.title).toBe(title);
        expect(shown.body).toBe(body);
        expect(shown.rejected).toBe(rejected);
        expect(shown.el.getAttribute('aria-hidden')).toBe('false');
    });

    // #3309: M3U hidden, the card speaks of the backup alone.
    it.each<[PlaylistDropOverlayState, string, string]>([
        [
            { kind: 'dragging' },
            'WORKSPACE.SHELL.DROP_BACKUP_TITLE',
            'WORKSPACE.SHELL.DROP_BACKUP_BODY',
        ],
        [
            { kind: 'rejected', reason: 'unsupported' },
            'WORKSPACE.SHELL.DROP_OVERLAY_REJECTED_UNSUPPORTED',
            'WORKSPACE.SHELL.DROP_BACKUP_REJECTED_BODY',
        ],
    ])('names no playlist while M3U is hidden: %o', (state, title, body) => {
        const shown = render(state, false);
        expect(shown.title).toBe(title);
        expect(shown.body).toBe(body);
    });
});
