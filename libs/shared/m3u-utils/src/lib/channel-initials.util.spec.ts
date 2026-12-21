import { channelInitials } from './channel-initials.util';

describe('channelInitials', () => {
    it('keeps a short first word whole, without its country tag or quality words', () => {
        expect(channelInitials('FR: TF1 HEVC')).toBe('TF1');
        expect(channelInitials('|FR| M6 HD')).toBe('M6');
        expect(channelInitials('[FR] C8 FHD')).toBe('C8');
        expect(channelInitials('FR - TF1')).toBe('TF1');
    });

    it('joins a channel number to the first two letters, never cut', () => {
        expect(channelInitials('FR: DAZN 1 FHD')).toBe('DA1');
        expect(channelInitials('DISNEY+ 1')).toBe('DI1');
        expect(channelInitials('FRANCE 2 HEVC')).toBe('FR2');
        expect(channelInitials('DAZN 10')).toBe('DA10');
        expect(channelInitials('DAZN 11')).not.toBe(channelInitials('DAZN 10'));
    });

    it('otherwise takes the first two letters', () => {
        expect(channelInitials('EUROSPORT 1080')).toBe('EU');
        expect(channelInitials('CANAL+ SPORT')).toBe('CA');
        expect(channelInitials('beIN SPORTS 1')).toBe('BE');
        expect(channelInitials('Télé Bocal')).toBe('TÉ');
    });

    it('never leaves the slot empty', () => {
        expect(channelInitials('')).toBe('TV');
        expect(channelInitials(null)).toBe('TV');
        expect(channelInitials('HD | 4K')).toBe('TV');
        expect(channelInitials('---')).toBe('TV');
    });
});
