import {
    tellTmdbChoicesTaken,
    TmdbMatchService,
    tmdbMatchKey,
    type TmdbMatchIdentity,
} from './tmdb-match.service';
import { onTmdbTitleChoice, tmdbMatchTitleKey } from './tmdb-title-choice';

const identity: TmdbMatchIdentity = {
    provider: 'stalker',
    playlistId: 'portal-a',
    mediaType: 'tv',
    itemId: '42',
};
const choice = {
    mode: 'manual' as const,
    tmdbId: 900101,
    title: 'Синтетический сериал Альфа',
};

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

it('persists a choice across service recreation and scopes it by source, provider, type and item', async () => {
    const matches = new TmdbMatchService();
    await matches.save(identity, choice);
    expect(new TmdbMatchService().read(identity)).toEqual(choice);
    for (const other of [
        { ...identity, playlistId: 'portal-b' },
        { ...identity, provider: 'xtream' as const },
        { ...identity, mediaType: 'movie' as const },
        { ...identity, itemId: '43' },
        { ...identity, catalog: 'series' as const },
    ])
        expect(matches.read(other)).toBeNull();
});

it('retains existing VOD choice keys when the catalog is explicit', async () => {
    const matches = new TmdbMatchService();
    await matches.save(identity, choice);
    expect(matches.read({ ...identity, catalog: 'vod' })).toEqual(choice);
});

it('persists provider-only and removes only this choice when automatic matching is restored', async () => {
    const matches = new TmdbMatchService();
    const other = { ...identity, itemId: '43' };
    await matches.save(other, choice);
    await matches.save(identity, { mode: 'provider' });
    expect(new TmdbMatchService().read(identity)).toEqual({ mode: 'provider' });
    await matches.save(identity, null);
    expect(localStorage.getItem(tmdbMatchKey(identity))).toBeNull();
    expect(matches.read(other)).toEqual(choice);
});

it('refreshes only current registrations for the changed identity after its choice commits', async () => {
    const matches = new TmdbMatchService();
    const owner = {};
    const retired = jest.fn();
    const other = jest.fn();
    const refresh = jest.fn(async () => {
        expect(matches.read(identity)).toEqual(choice);
    });
    matches.register(owner, identity, retired);
    matches.register(owner, identity, refresh);
    matches.register({}, { ...identity, itemId: '43' }, other);
    await matches.save(identity, choice);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(retired).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    expect(matches.version(identity)).toBe(1);
});

it('does not update the visible selection or version when persistence fails', async () => {
    const matches = new TmdbMatchService();
    const refresh = jest.fn();
    matches.register({}, identity, refresh);
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('full');
    });
    await expect(matches.save(identity, choice)).rejects.toThrow('full');
    expect(refresh).not.toHaveBeenCalled();
    expect(matches.version(identity)).toBe(0);
});

it.each([
    'bad json',
    '{}',
    '{"mode":"manual","tmdbId":-1,"title":"bad"}',
    '{"mode":"manual","tmdbId":"42","title":"bad"}',
])('ignores malformed stored choices: %s', (raw) => {
    localStorage.setItem(tmdbMatchKey(identity), raw);
    expect(new TmdbMatchService().read(identity)).toBeNull();
});

// C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
// suivent »): given the list name, a choice is kept for every copy of the
// title and year, on every source.
describe('a choice kept for the title (C204 d)', () => {
    const odyssey: TmdbMatchIdentity = {
        provider: 'xtream',
        playlistId: 'source-a',
        mediaType: 'movie',
        itemId: '7',
        title: 'FR - The Odyssey (2026)',
    };
    const copy: TmdbMatchIdentity = {
        provider: 'stalker',
        catalog: 'vod',
        playlistId: 'portal-b',
        mediaType: 'movie',
        itemId: '901',
        title: 'The Odyssey [MULTI] (2026)',
    };
    const picked = {
        mode: 'manual' as const,
        tmdbId: 1033462,
        title: "L'Odyssée",
    };
    let heard: jest.Mock;
    let leave: () => void;

    beforeEach(() => {
        heard = jest.fn();
        leave = onTmdbTitleChoice(heard);
    });
    afterEach(() => leave());

    it('is read on every copy of the title and year, never on another year or type', async () => {
        await new TmdbMatchService().save(odyssey, picked);
        const matches = new TmdbMatchService();
        expect(matches.read(copy)).toEqual(picked);
        expect(
            matches.read({ ...copy, title: 'The Odyssey (1997)' })
        ).toBeNull();
        expect(matches.read({ ...copy, mediaType: 'tv' })).toBeNull();
        // A sheet that does not know its list name keeps its item's own.
        expect(matches.read({ ...copy, title: undefined })).toBeNull();
    });

    it('takes the item choice saved before away, so no copy is left to differ', async () => {
        const matches = new TmdbMatchService();
        await matches.save(
            { ...odyssey, title: undefined },
            { mode: 'provider' }
        );
        // Still read once the sheet gives its list name…
        expect(matches.read(odyssey)).toEqual({ mode: 'provider' });
        await matches.save(odyssey, picked);
        // …and replaced by the title's when a new one is saved.
        expect(localStorage.getItem(tmdbMatchKey(odyssey))).toBeNull();
        expect(
            localStorage.getItem(
                tmdbMatchTitleKey('movie', odyssey.title) as string
            )
        ).toBe(JSON.stringify(picked));
        expect(matches.read(odyssey)).toEqual(picked);
    });

    it('lets the title choice win over a copy item choice', async () => {
        const matches = new TmdbMatchService();
        await matches.save({ ...copy, title: undefined }, { mode: 'provider' });
        await matches.save(odyssey, picked);
        expect(matches.read(copy)).toEqual(picked);
    });

    it('« Automatique » takes the title choice and the item one away', async () => {
        const matches = new TmdbMatchService();
        await matches.save(
            { ...odyssey, title: undefined },
            { mode: 'provider' }
        );
        await matches.save(copy, picked);
        await matches.save(odyssey, null);
        expect(localStorage.getItem(tmdbMatchKey(odyssey))).toBeNull();
        expect(
            localStorage.getItem(
                tmdbMatchTitleKey('movie', odyssey.title) as string
            )
        ).toBeNull();
        expect(matches.read(copy)).toBeNull();
        expect(matches.read(odyssey)).toBeNull();
    });

    it('refreshes a sheet open on another copy, whose version changes', async () => {
        const matches = new TmdbMatchService();
        const other = jest.fn(async () => {
            expect(matches.read(copy)).toEqual(picked);
        });
        const elsewhere = jest.fn();
        matches.register({}, copy, other);
        matches.register({}, { ...copy, title: 'Up (2009)' }, elsewhere);
        const before = matches.version(copy);
        await matches.save(odyssey, picked);
        expect(other).toHaveBeenCalledTimes(1);
        expect(elsewhere).not.toHaveBeenCalled();
        expect(matches.version(copy)).not.toBe(before);
    });

    it('tells the cards the choice once it is stored, and only for a title', async () => {
        const matches = new TmdbMatchService();
        await matches.save(odyssey, picked);
        expect(heard).toHaveBeenCalledWith({
            mediaType: 'movie',
            title: 'FR - The Odyssey (2026)',
            choice: picked,
        });
        await matches.save(odyssey, null);
        expect(heard).toHaveBeenLastCalledWith({
            mediaType: 'movie',
            title: 'FR - The Odyssey (2026)',
            choice: null,
        });
        await matches.save(identity, picked);
        expect(heard).toHaveBeenCalledTimes(2);
    });

    // 3R-SAUVEGARDE-FICHES-CHOISIES-F1: taken by a new PC, not saved here.
    it('tells the cards the title choices a new PC took from its backup, never an item one nor a text no choice writes', () => {
        const key = tmdbMatchTitleKey('movie', odyssey.title) as string;
        const text = JSON.stringify(picked);
        tellTmdbChoicesTaken([
            [key, text],
            [tmdbMatchKey(identity), text],
            [key, '{nope'],
            [key.slice(0, -3), text],
        ]);
        expect(heard).toHaveBeenCalledTimes(1);
        const [saved] = heard.mock.calls[0];
        expect(saved).toMatchObject({ mediaType: 'movie', choice: picked });
        // The title told leads the cards to every copy of that title and year.
        expect(tmdbMatchTitleKey('movie', saved.title)).toBe(key);
    });

    it('tells nothing and changes nothing when storage fails', async () => {
        const matches = new TmdbMatchService();
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('full');
        });
        await expect(matches.save(odyssey, picked)).rejects.toThrow('full');
        expect(heard).not.toHaveBeenCalled();
        expect(matches.version(copy)).toBe(0);
    });
});
