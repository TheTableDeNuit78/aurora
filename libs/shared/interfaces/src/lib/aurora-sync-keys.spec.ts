import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as entry from '../aurora-sync';
import * as barrel from '../index';
import * as muted from './aurora-muted-sync';
import * as keys from './aurora-sync-keys';

/**
 * 3R-OCTETS-DEMARRAGE-DEPASSE: a module the main entry (`index.ts`) exports is
 * on the startup path as soon as any screen uses it. Measured on 8 Dec 2026
 * (`tools/performance/measure-initial-bytes.mjs`): 1,200,409 bytes at the
 * launch with both sync passes exported there, over the ratchet's 1,197,276.
 * The passes are an entry of their own (`aurora-sync`); the three names the
 * launch reads stay in the main entry, in a file that imports nothing.
 */
describe('aurora-sync-keys', () => {
    it('keeps the three values of before, so no list of a device is lost', () => {
        expect(keys.AURORA_HOME_HIDDEN_STORAGE_KEY).toBe(
            'aurora:dashboard-hidden-from-home'
        );
        expect(keys.AURORA_HOME_HIDDEN_EVENT).toBe(
            'aurora-home-hidden-changed'
        );
        expect(keys.AURORA_MUTED_PREFIX).toBe('aurora-muted-titles-');
        expect(muted.auroraMutedKey('7', 'vod')).toBe(
            'aurora-muted-titles-7-vod'
        );
    });

    it('is in the main entry, which no longer exports the sync passes', () => {
        expect(barrel.AURORA_HOME_HIDDEN_STORAGE_KEY).toBe(
            keys.AURORA_HOME_HIDDEN_STORAGE_KEY
        );
        expect(barrel.AURORA_HOME_HIDDEN_EVENT).toBe(
            keys.AURORA_HOME_HIDDEN_EVENT
        );
        expect(barrel.AURORA_MUTED_PREFIX).toBe(keys.AURORA_MUTED_PREFIX);
        // One name of each of the three modules that left the main entry.
        expect('auroraMutedPass' in barrel).toBe(false);
        expect('auroraHomeHiddenPass' in barrel).toBe(false);
        expect('auroraHomeHiddenRaised' in barrel).toBe(false);
        const index = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
        expect(index).not.toMatch(
            /from '\.\/lib\/aurora-(muted-sync|home-hidden-sync|home-hidden-version)'/
        );
    });

    it('leaves the passes to their own entry, loaded on demand', () => {
        expect(typeof entry.auroraMutedPass).toBe('function');
        expect(typeof entry.auroraHomeHiddenPass).toBe('function');
        expect(typeof entry.auroraHomeHiddenRaised).toBe('function');
        // The keys are not there: the launch must never import this entry.
        expect('AURORA_MUTED_PREFIX' in entry).toBe(false);
        expect('AURORA_HOME_HIDDEN_STORAGE_KEY' in entry).toBe(false);
        expect('AURORA_HOME_HIDDEN_EVENT' in entry).toBe(false);
    });

    it('imports nothing: whatever it imported would be on the startup path', () => {
        const source = readFileSync(
            join(__dirname, 'aurora-sync-keys.ts'),
            'utf8'
        );
        expect(source).not.toMatch(/^\s*(import|export)\s[^;]*\bfrom\s/m);
        expect(source).not.toMatch(/\bimport\s*\(/);
        expect(source).not.toMatch(/\brequire\s*\(/);
    });
});
