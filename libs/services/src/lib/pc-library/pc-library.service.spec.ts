import { TestBed } from '@angular/core/testing';
import type {
    PcLibraryBridge,
    PcLibraryContents,
    PcLibraryFile,
} from '@iptvnator/shared/interfaces';
import { PcLibraryPhone } from './pc-library-phone';
import { PcLibraryService } from './pc-library.service';

const FILM: PcLibraryFile = {
    id: 'dune',
    kind: 'film',
    modifiedAt: 1,
    playsHere: true,
    sizeBytes: 1000,
    title: 'Dune',
};
const holding = (...files: PcLibraryFile[]): PcLibraryContents => ({
    files,
    folders: [{ missing: false, path: 'D:\\Films' }],
    reading: false,
});

function setUp(own: PcLibraryBridge | null, phone?: PcLibraryBridge) {
    Object.defineProperty(window, 'electron', {
        configurable: true,
        value: own ?? undefined,
    });
    if (phone) {
        TestBed.overrideProvider(PcLibraryPhone, {
            useValue: { bridge: () => phone },
        });
    }
    return TestBed.inject(PcLibraryService);
}

describe('PcLibraryService', () => {
    afterEach(() => Reflect.deleteProperty(window, 'electron'));

    it('reads the PC’s list once asked, and again each time its disks change', async () => {
        let changed: () => void = () => undefined;
        const get = jest.fn().mockResolvedValue(holding());
        const listen = jest.fn((callback: () => void) => {
            changed = callback;
            return () => undefined;
        });
        const library = setUp({
            onPcLibraryChanged: listen,
            pcLibraryGet: get,
        });
        expect(library.contents()).toBeNull();
        expect(get).not.toHaveBeenCalled();

        await library.load();
        await library.load();
        expect(listen).toHaveBeenCalledTimes(1);
        expect(library.contents()?.files).toEqual([]);

        get.mockResolvedValue(holding(FILM));
        changed();
        await new Promise((resolve) => setTimeout(resolve));
        expect(library.contents()?.files).toEqual([FILM]);
    });

    it('keeps what it knows when the PC refuses, and never goes back to an older answer', async () => {
        let answerLate: (contents: PcLibraryContents) => void = () => undefined;
        const library = setUp({
            pcLibraryGet: jest
                .fn()
                .mockReturnValueOnce(
                    new Promise((resolve) => (answerLate = resolve))
                )
                .mockResolvedValueOnce(holding(FILM))
                .mockRejectedValue(new Error('refused')),
        });
        const late = library.load();
        await library.load();
        answerLate(holding());
        await late;
        expect(library.contents()?.files).toEqual([FILM]);

        expect(await library.load()).toBe(false);
        expect(library.contents()?.files).toEqual([FILM]);
    });

    it('follows a film’s place at once, whatever an answer already on its way says', async () => {
        const save = jest.fn().mockResolvedValue(undefined);
        const library = setUp({
            pcLibraryGet: jest.fn().mockResolvedValue(
                holding({
                    ...FILM,
                    place: { at: 5, durationSeconds: 100, positionSeconds: 1 },
                })
            ),
            pcLibrarySavePlace: save,
        });
        await library.load();
        const place = { durationSeconds: 100, positionSeconds: 42 };
        await library.savePlace('dune', place);
        expect(save).toHaveBeenCalledWith('dune', place);
        expect(library.contents()?.files[0].place).toMatchObject(place);

        await library.load();
        expect(library.contents()?.files[0].place).toMatchObject(place);
    });

    it('takes the PC’s server on its phone, and says what cannot be done there', async () => {
        const library = setUp(null, {
            pcLibraryGet: jest.fn().mockResolvedValue(holding(FILM)),
            pcLibraryOpen: jest.fn().mockRejectedValue(new Error('gone')),
        });
        expect(library.available()).toBe(true);
        expect(library.can('pcLibraryAddFolder')).toBe(false);
        expect(await library.load()).toBe(true);
        expect(await library.open('dune')).toBeNull();
        expect(await library.reveal('dune')).toBe(false);
        expect(await library.addFolder()).toBe(false);
    });

    it('offers nothing where there is neither', () => {
        expect(setUp(null).available()).toBe(false);
    });
});
