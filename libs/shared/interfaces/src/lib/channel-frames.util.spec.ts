import {
    channelNameWithoutFrames,
    isFramedSectionName,
} from './channel-frames.util';

// The names come from Hugo's account (22 Nov 2026,
// notes/fenetre-4-travail/cadres/mesure-cadres.cjs).
describe('channelNameWithoutFrames', () => {
    it('takes the frames off a section title', () => {
        expect(channelNameWithoutFrames('##### SPORT #####')).toBe('SPORT');
        expect(channelNameWithoutFrames('####### BEIN SPORTS ᴴᴰ #######')).toBe(
            'BEIN SPORTS ᴴᴰ'
        );
        expect(channelNameWithoutFrames('-==========ΕΛΛΑΔΑ==========-')).toBe(
            'ΕΛΛΑΔΑ'
        );
        expect(channelNameWithoutFrames('▬▬▬ FILMS ▬▬▬')).toBe('FILMS');
        expect(channelNameWithoutFrames('###### NF - NETFLIX  ######')).toBe(
            'NF - NETFLIX'
        );
    });

    it('leaves the tag a frame hides, for the tile to read', () => {
        expect(channelNameWithoutFrames('##### |CA| CANADA #####')).toBe(
            'CA| CANADA'
        );
        expect(channelNameWithoutFrames('##### [UK] NEWS ######')).toBe(
            '[UK] NEWS'
        );
    });

    it('takes a mark off one end of a channel', () => {
        expect(channelNameWithoutFrames('FR - TF1 FHD ◉')).toBe('FR - TF1 FHD');
        expect(channelNameWithoutFrames('FR| DISNEY+ 5 - ')).toBe(
            'FR| DISNEY+ 5'
        );
        expect(channelNameWithoutFrames('DZ - CANAL ALGERIE *')).toBe(
            'DZ - CANAL ALGERIE'
        );
        expect(channelNameWithoutFrames('LOI TV 2 |')).toBe('LOI TV 2');
        expect(channelNameWithoutFrames('FR - LCI •')).toBe('FR - LCI');
        expect(
            channelNameWithoutFrames(
                '- NO EVENT STREAMING - | 8K EXCLUSIVE | NL: ESPN PPV 2'
            )
        ).toBe('NO EVENT STREAMING - | 8K EXCLUSIVE | NL: ESPN PPV 2');
        expect(channelNameWithoutFrames('\u200eFR - La Bataille')).toBe(
            'FR - La Bataille'
        );
    });

    it('leaves a name with no frame as it is', () => {
        for (const name of [
            'FR - TF1',
            'M6.',
            'CANAL+',
            'TF1 ',
            'BEIN SPORTS ᴴᴰ',
            '🇫🇷 TF1 🇫🇷',
            'Sky - Sports F1',
            '',
        ]) {
            expect(channelNameWithoutFrames(name)).toBe(name);
        }
    });

    it('never empties a name', () => {
        expect(channelNameWithoutFrames('##########')).toBe('##########');
        expect(channelNameWithoutFrames('◉')).toBe('◉');
    });
});

describe('isFramedSectionName', () => {
    it('knows a word between two frames', () => {
        for (const name of [
            '##### GENERAL #####',
            '### DM - DRAMA PLAY ###',
            '#####. EXXEN SPORTS. #####',
            '---------- Τοπικά -----------',
            '##تفسير القرآن الكريم للشيخ الشعراوي##',
            '▬▬▬ FILMS ▬▬▬',
            '##########',
        ]) {
            expect(isFramedSectionName(name)).toBe(true);
        }
    });

    it('never takes a channel with a mark for one', () => {
        for (const name of [
            'FR - TF1 FHD ◉',
            '- NO EVENT STREAMING - | 8K EXCLUSIVE | NL: ESPN PPV 2',
            '- NO EVENT -',
            '★ SPORT ★',
            'FR| DISNEY+ 5 - ',
            '##### SPORT',
            'FR - TF1',
            '',
            null,
            undefined,
        ]) {
            expect(isFramedSectionName(name)).toBe(false);
        }
    });
});
