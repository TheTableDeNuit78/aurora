import {
    guideChannelNamer,
    guideStreamsKeepingPrefix,
} from './xtream-guide-channel-names';

const row = (xtream_id: number, title: string) => ({ xtream_id, title });

describe('guideChannelNamer', () => {
    it('strips a prefix while the setting is on, save where it tells two channels apart', () => {
        const rows = [
            row(1, 'FR - TF1 HD'),
            row(2, 'BE - TF1 HD'),
            row(3, 'FR - ARTE HD ◉'),
        ];
        expect(rows.map(guideChannelNamer(rows, false))).toEqual([
            'FR - TF1 HD',
            'BE - TF1 HD',
            'FR - ARTE HD',
        ]);
        expect(rows.map(guideChannelNamer(rows, true))).toEqual([
            'FR - TF1 HD',
            'BE - TF1 HD',
            'ARTE HD',
        ]);
        // Another object for the same stream (a favorite) reads the same.
        expect(guideChannelNamer(rows, true)(row(2, 'BE - TF1 HD'))).toBe(
            'BE - TF1 HD'
        );
    });
});

describe('guideStreamsKeepingPrefix', () => {
    it('keeps the prefix of two channels its strip would give one name', () => {
        expect([
            ...guideStreamsKeepingPrefix([
                row(1, 'FR - TF1 HD'),
                row(2, 'BE - TF1 HD'),
                row(3, 'FR - ARTE HD'),
            ]),
        ]).toEqual([1, 2]);
    });

    it('reads one channel sent twice under one name as one', () => {
        expect(
            guideStreamsKeepingPrefix([
                row(1, 'FR - FRANCE 2 HD'),
                row(2, 'FR - FRANCE 2 HD'),
                row(3, 'FR - France 2  HD'),
            ]).size
        ).toBe(0);
    });

    it('keeps every copy once a third channel shares the name', () => {
        expect([
            ...guideStreamsKeepingPrefix([
                row(1, 'FR - TF1 HD'),
                row(2, 'FR - TF1 HD'),
                row(3, '|4K| TF1 HD'),
            ]),
        ]).toEqual([1, 2, 3]);
    });

    it('reads names as the guide writes them: frames out, case and spaces folded', () => {
        expect([
            ...guideStreamsKeepingPrefix([
                row(1, 'M6 HD'),
                row(2, 'FR - M6 HD ◉'),
                row(3, 'FR - W9 HD ◉'),
                row(4, 'FR - W9 HD'),
            ]),
        ]).toEqual([1, 2]);
    });

    it('never counts a name without a tag, or an empty one', () => {
        expect(
            guideStreamsKeepingPrefix([
                row(1, 'Sky - Sports F1'),
                row(2, 'Sports F1'),
                row(3, ''),
                { xtream_id: 4, title: null, name: '' },
            ]).size
        ).toBe(0);
    });
});
