import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    MAX_LAUNCH_REDOS,
    launchFate,
} from '../aurora-live-list-speed.support';

// 3R-E2E-TROIS-INSTABLES-A-6-F4: a launch of the Direct speed lock whose tile
// already showed its programme before the click measured nothing; it is
// redone, never failed at once, and the guard still stands after the redos.
const calm = () => false;
const playing = () => true;

describe('A launch of the Direct speed lock, once measured (aurora-live-list-speed.e2e.ts)', () => {
    it('is kept when the tile showed nothing before the click and Hugo does not play', () => {
        assert.equal(
            launchFate({ dejaVu: false }, { dejaVu: 0, jeu: 0 }, calm),
            'garder'
        );
    });

    it('is redone when the tile already showed its programme before the click', () => {
        assert.equal(
            launchFate({ dejaVu: true }, { dejaVu: 0, jeu: 0 }, calm),
            'deja-vu'
        );
        assert.equal(
            launchFate({ dejaVu: true }, { dejaVu: 1, jeu: 0 }, calm),
            'deja-vu'
        );
    });

    it('is kept after two such redos, so the test still fails on it', () => {
        assert.equal(MAX_LAUNCH_REDOS, 2);
        assert.equal(
            launchFate({ dejaVu: true }, { dejaVu: 2, jeu: 0 }, calm),
            'garder'
        );
    });

    it('is redone twice while Hugo plays, then kept as played through', () => {
        assert.equal(
            launchFate({ dejaVu: false }, { dejaVu: 0, jeu: 0 }, playing),
            'jeu'
        );
        assert.equal(
            launchFate({ dejaVu: false }, { dejaVu: 0, jeu: 1 }, playing),
            'jeu'
        );
        assert.equal(
            launchFate({ dejaVu: false }, { dejaVu: 0, jeu: 2 }, playing),
            'garder-pendant-jeu'
        );
    });

    it('redoes a launch seen too early before asking whether Hugo plays', () => {
        let asked = 0;
        const fate = launchFate({ dejaVu: true }, { dejaVu: 0, jeu: 0 }, () => {
            asked++;
            return true;
        });
        assert.equal(fate, 'deja-vu');
        assert.equal(asked, 0);
    });
});
