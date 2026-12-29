import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { TrailerDialogState } from './trailer-dialog-state';
import { TrailerDialogService } from './trailer-dialog.service';
import { TrailerFrameAhead } from './trailer-frame-ahead';

const EMBED = 'https://www.youtube-nocookie.com/embed/abc';

describe('TrailerDialogService', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    let closed: Subject<void>;
    let open: jest.Mock;
    let opened: jest.SpyInstance;
    let prepared: jest.SpyInstance;

    beforeEach(() => {
        closed = new Subject<void>();
        open = jest.fn().mockReturnValue({ afterClosed: () => closed });
        opened = jest.spyOn(window, 'open').mockReturnValue(null);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [{ provide: MatDialog, useValue: { open } }],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: { DETAIL: { TRAILER: 'Bande-annonce' } },
        });
        translate.use('fr');
        prepared = jest
            .spyOn(TestBed.inject(TrailerFrameAhead), 'prepare')
            .mockImplementation();
    });

    afterEach(() => {
        delete page.AuroraPhone;
        opened.mockRestore();
    });

    it('plays a known trailer in the modal, open until it closed', () => {
        const state = TestBed.inject(TrailerDialogState);
        const service = TestBed.inject(TrailerDialogService);
        const known = { embedUrl: EMBED, title: 'Black Harbor', year: '2026' };

        // 5-BANDE-ANNONCE-DES-LE-SURVOL-F3: made ready first, once pointed at.
        service.prepare(known);
        expect(prepared).toHaveBeenCalledWith(EMBED, 'Black Harbor');
        service.show(known);
        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0][1].data).toEqual({
            embedUrl: EMBED,
            title: 'Black Harbor',
        });
        expect(opened).not.toHaveBeenCalled();
        expect(state.dialogOpen()).toBe(true);

        closed.next();
        expect(state.dialogOpen()).toBe(false);
    });

    // 3.57 (Hugo, 23 Dec 2026 at 13:46: « si on peut avoir un bouton bande
    // annonce oui »): the button is on every sheet, a trailer or not.
    it('looks for an unknown trailer on YouTube: its app on the phone, the browser elsewhere', () => {
        const service = TestBed.inject(TrailerDialogService);
        const search = (words: string) =>
            `https://www.youtube.com/results?search_query=${encodeURIComponent(words)}`;

        service.show({ embedUrl: null, title: 'L’Été & moi', year: '2026' });
        expect(opened).toHaveBeenCalledWith(
            search('L’Été & moi 2026 Bande-annonce'),
            '_blank',
            'noopener'
        );

        // Pointed at, it has no player to make ready.
        service.prepare({ embedUrl: null, title: 'L’Été & moi' });
        expect(prepared).not.toHaveBeenCalled();

        opened.mockClear();
        const tell = jest.fn();
        page.AuroraPhone = { tell };
        service.show({ embedUrl: null, title: 'Black Harbor', year: null });
        expect(tell).toHaveBeenCalledWith(
            'openLink',
            search('Black Harbor Bande-annonce')
        );
        expect(opened).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });
});
