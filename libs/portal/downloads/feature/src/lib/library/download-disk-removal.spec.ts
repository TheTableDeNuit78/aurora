import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services';
import type { ElectronDownloadFileKeptReason } from '@iptvnator/shared/interfaces';
import {
    diskRemovalBytes,
    diskRemovalDialogData,
    diskRemovalMessage,
    diskSizeText,
} from './download-disk-removal';

// C66 3 B: the sizes the confirmation lists, and the message that says what
// went and what stayed. The real texts, as Hugo reads them.
function strings(language: 'fr' | 'en') {
    return JSON.parse(
        readFileSync(
            join(
                __dirname,
                `../../../../../../../apps/web/src/assets/i18n/${language}.json`
            ),
            'utf8'
        )
    );
}
const FR = strings('fr');
const EN = strings('en');
const NBSP = ' ';

const REASONS: readonly ElectronDownloadFileKeptReason[] = [
    'not-found',
    'not-finished',
    'busy',
    'not-media',
    'shared-path',
    'missing',
    'not-a-file',
    'size-unknown',
    'size-changed',
    'in-use',
    'timeout',
    'failed',
];

function item(id: number, bytesDownloaded?: number): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: 100 + id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `https://media.example.test/${id}`,
        status: 'completed',
        bytesDownloaded,
    };
}

describe('Retirer du disque: sizes and message', () => {
    let translate: TranslateService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.setTranslation('en', EN);
        translate.use('fr');
    });

    it('counts only a real, positive size', () => {
        expect(diskRemovalBytes(item(1, 1_000_000))).toBe(1_000_000);
        for (const bytes of [undefined, 0, -5, Number.NaN, Infinity]) {
            expect(diskRemovalBytes(item(1, bytes))).toBe(0);
        }
    });

    it('writes a size in the app language, the number glued to its unit', () => {
        expect(diskSizeText(3_435_973_837, translate)).toBe(`3,2${NBSP}Go`);
        translate.use('en');
        expect(diskSizeText(3_435_973_837, translate)).toBe(`3.2${NBSP}GB`);
    });

    it('lists each file with its size, and the total it frees', () => {
        expect(
            diskRemovalDialogData(
                [item(1, 3_435_973_837), item(2, 2_147_483_648), item(3)],
                translate
            )
        ).toEqual({
            files: [
                { title: 'Film 1', size: `3,2${NBSP}Go` },
                { title: 'Film 2', size: `2${NBSP}Go` },
                { title: 'Film 3', size: `0${NBSP}o` },
            ],
            total: `5,2${NBSP}Go`,
        });
    });

    it('says nothing for nothing', () => {
        expect(
            diskRemovalMessage(
                { success: true, results: [], freedBytes: 0 },
                translate
            )
        ).toBeNull();
    });

    it('says « 1 fichier effacé » for one, the plural for more', () => {
        expect(
            diskRemovalMessage(
                {
                    success: true,
                    freedBytes: 2_147_483_648,
                    results: [{ id: 1, deleted: true, bytes: 2_147_483_648 }],
                },
                translate
            )
        ).toBe(`1 fichier effacé du disque (2${NBSP}Go)`);
        expect(
            diskRemovalMessage(
                {
                    success: true,
                    freedBytes: 4_294_967_296,
                    results: [
                        { id: 1, deleted: true, bytes: 2_147_483_648 },
                        { id: 2, deleted: true, bytes: 2_147_483_648 },
                    ],
                },
                translate
            )
        ).toBe(`2 fichiers effacés du disque (4${NBSP}Go)`);
    });

    it('names each reason once, in the order met', () => {
        expect(
            diskRemovalMessage(
                {
                    success: true,
                    freedBytes: 0,
                    results: [
                        { id: 1, deleted: false, reason: 'timeout' },
                        { id: 2, deleted: false, reason: 'missing' },
                        { id: 3, deleted: false, reason: 'timeout' },
                    ],
                },
                translate
            )
        ).toBe(
            '3 fichiers gardés\u00a0: le disque ne répond pas, fichier déjà absent du disque'
        );
    });

    it.each(REASONS)(
        'has a French and an English text for « %s »',
        (reason) => {
            const result = {
                success: true,
                freedBytes: 0,
                results: [{ id: 1, deleted: false as const, reason }],
            };
            const french = diskRemovalMessage(result, translate);
            expect(french).toMatch(/^1 fichier gardé\u00a0: \S/);
            expect(french).not.toContain('DOWNLOADS.');
            translate.use('en');
            const english = diskRemovalMessage(result, translate);
            expect(english).toMatch(/^1 file kept: \S/);
            expect(english).not.toContain('DOWNLOADS.');
        }
    );

    it('gives each reason its own words', () => {
        const texts = REASONS.map((reason) =>
            diskRemovalMessage(
                {
                    success: true,
                    freedBytes: 0,
                    results: [{ id: 1, deleted: false, reason }],
                },
                translate
            )
        );
        expect(new Set(texts).size).toBe(REASONS.length);
    });
});
