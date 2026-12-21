import { Clipboard } from '@angular/cdk/clipboard';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ChannelDetailsDialogComponent } from './channel-details-dialog.component';

// The real words: what the box says is what is checked.
const FRENCH = JSON.parse(
    readFileSync(
        resolve(process.cwd(), 'apps/web/src/assets/i18n/fr.json'),
        'utf8'
    )
);

const FULL: Channel = {
    epgParams: 'src=test-playlist',
    group: { title: 'News' },
    http: {
        origin: 'https://provider.example.com',
        referrer: 'https://provider.example.com/list',
        'user-agent': 'Player/1.0',
    },
    id: 'channel-1',
    name: 'News One',
    radio: 'false',
    tvg: {
        id: 'news-one',
        logo: 'https://provider.example.com/logo.png',
        name: 'News One HD',
        rec: '5',
        url: 'https://provider.example.com/guide.xml',
    },
    url: 'https://provider.example.com/stream.m3u8',
    catchup: {
        days: '5',
        source: 'https://provider.example.com/catchup.m3u8',
        type: 'append',
    },
    timeshift: '5',
};

/** A line of a list that gives a name and an address, nothing else. */
const BARE: Channel = {
    epgParams: '',
    group: { title: '' },
    http: { origin: '', referrer: '', 'user-agent': '' },
    id: 'station-1',
    name: 'Jazz FM',
    radio: 'true',
    tvg: { id: '', logo: '', name: '', rec: '', url: '' },
    url: 'https://provider.example.com/jazz.mp3',
};

describe('ChannelDetailsDialogComponent', () => {
    let fixture: ComponentFixture<ChannelDetailsDialogComponent>;
    let root: HTMLElement;

    async function open(channel: Channel): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [
                ChannelDetailsDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [{ provide: MAT_DIALOG_DATA, useValue: channel }],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FRENCH);
        translate.use('fr');

        fixture = TestBed.createComponent(ChannelDetailsDialogComponent);
        root = fixture.nativeElement;
        fixture.detectChanges();
    }

    const text = (element: Element | null | undefined): string =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

    /** Each frame by its title: its names and their values. */
    function frames(): Record<string, Record<string, string>> {
        return Object.fromEntries(
            [...root.querySelectorAll('.channel-dialog__section')].map(
                (section) => [
                    text(section.querySelector('h3')),
                    Object.fromEntries(
                        [
                            ...section.querySelectorAll('.channel-dialog__row'),
                        ].map((row) => [
                            text(row.querySelector('dt')),
                            text(row.querySelector('dd')),
                        ])
                    ),
                ]
            )
        );
    }

    const copyButton = (): HTMLButtonElement =>
        root.querySelector('.channel-dialog__row button') as HTMLButtonElement;

    it('says each thing the list gives, once, in the app’s words', async () => {
        await open(FULL);

        expect(text(root.querySelector('.app-dialog__title'))).toBe('News One');
        expect(text(root.querySelector('.channel-dialog__head'))).toBe(
            'Groupe News'
        );
        expect(frames()).toEqual({
            Adresses: {
                Flux: 'https://provider.example.com/stream.m3u8',
                Logo: 'https://provider.example.com/logo.png',
            },
            'Dans le guide': {
                Identifiant: 'news-one',
                Nom: 'News One HD',
                'Adresse du guide': 'https://provider.example.com/guide.xml',
                Paramètres: 'src=test-playlist',
            },
            // Three names for the same days in the list, one line here.
            Replay: {
                Durée: '5 jours',
                Type: 'append',
                Adresse: 'https://provider.example.com/catchup.m3u8',
            },
            'Envoyé au serveur': {
                Origin: 'https://provider.example.com',
                Referrer: 'https://provider.example.com/list',
                'User-Agent': 'Player/1.0',
            },
        });
        // IPTVnator's own identifier means nothing to whoever reads it.
        expect(text(root)).not.toContain('channel-1');
    });

    it('says nothing of what the list leaves out', async () => {
        await open(BARE);

        expect(frames()).toEqual({
            Adresses: { Flux: 'https://provider.example.com/jazz.mp3' },
        });
        expect(root.querySelector('.channel-dialog__head')).toBeNull();
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28), whatever old data
        // still says of the row.
        expect(text(root)).not.toMatch(/radio/i);
    });

    it('opens on a row of old data without its optional blocks', async () => {
        await open({
            id: 'old',
            name: 'Old row',
            url: 'https://provider.example.com/old.m3u8',
        } as Channel);

        expect(frames()).toEqual({
            Adresses: { Flux: 'https://provider.example.com/old.m3u8' },
        });
    });

    it.each([
        ['catchup-days', { catchup: { days: '1' } }, '1 jour'],
        ['timeshift', { timeshift: '7' }, '7 jours'],
        ['tvg-rec', { tvg: { ...BARE.tvg, rec: '3' } }, '3 jours'],
    ])('counts the days of replay given as %s', async (_, given, days) => {
        await open({ ...BARE, ...given } as Channel);

        expect(frames()['Replay']).toEqual({ Durée: days });
    });

    it('says when Aurora cannot play the replay', async () => {
        await open({
            ...BARE,
            catchup: { days: '7', type: 'flussonic-ts' },
        } as Channel);

        expect(frames()['Replay']).toEqual({
            Durée: '7 jours',
            Lecture: 'Impossible : Aurora ne connaît pas cette sorte de replay',
            Type: 'flussonic-ts',
        });
    });

    it('drops a logo that does not load, and keeps its address', async () => {
        await open(FULL);
        const logo = root.querySelector('.channel-dialog__logo img');
        expect(logo?.getAttribute('src')).toBe(FULL.tvg.logo);

        logo?.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(root.querySelector('.channel-dialog__logo')).toBeNull();
        expect(frames()['Adresses']['Logo']).toBe(FULL.tvg.logo);
    });

    it.each([
        ['copied', true, 'Copié'],
        ['refused by the system', false, 'Pas copié, réessaie'],
    ])('copies the stream address and says so: %s', async (_, done, said) => {
        await open(FULL);
        const copy = jest
            .spyOn(TestBed.inject(Clipboard), 'copy')
            .mockReturnValue(done);
        expect(text(copyButton())).toBe('Copier');
        expect(copyButton().getAttribute('aria-label')).toBe(
            'Copier l’adresse du flux'
        );

        copyButton().click();
        fixture.detectChanges();

        expect(copy).toHaveBeenCalledWith(FULL.url);
        expect(text(copyButton())).toBe(said);
        // Its name is what it says now, or a reader would never hear it.
        expect(copyButton().hasAttribute('aria-label')).toBe(false);
        expect(
            root.querySelectorAll('.channel-dialog__row button')
        ).toHaveLength(1);
    });
});
