import { playerKeyAction } from './player-keys';

describe('playerKeyAction', () => {
    it.each([
        [' ', 'play-pause'],
        ['k', 'play-pause'],
        ['K', 'play-pause'],
        ['f', 'toggle-fullscreen'],
        ['F', 'toggle-fullscreen'],
        ['ArrowLeft', 'seek-back'],
        ['ArrowRight', 'seek-forward'],
        ['ArrowUp', 'volume-up'],
        ['ArrowDown', 'volume-down'],
        ['m', 'mute-audio'],
        ['M', 'mute-audio'],
        ['z', 'picture-format'],
        ['Z', 'picture-format'],
    ])('runs %j as %s', (key, action) => {
        expect(playerKeyAction({ key })).toBe(action);
    });

    it.each(['n', 'Enter', 'Escape', 'Backspace', '?', '/', '5', ''])(
        'leaves %j to the page',
        (key) => {
            expect(playerKeyAction({ key })).toBeNull();
        }
    );
});
