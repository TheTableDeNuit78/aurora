// Aurora's player has no « Infos du flux » (Hugo, 18 Dec 2026 at 23:19: "Un truc qui me sert à rien, c'est dans le
// lecteur, c'est info du flux."; his go at 23:29: "supprime les trucs que jai demande seulement"). The ⓘ button and its
// panel (resolution, frame rate, bitrate, codecs, read every second while open) left the PC's player and the phone's.
// What stays in that corner: the previous channel and « Revoir depuis le début ».
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const PLAYBACK = 'libs/ui/playback/src/lib';

test('the controls draw neither its button nor its panel', () => {
    const template = read(
        `${PLAYBACK}/player-controls/player-controls.component.html`
    );
    assert.doesNotMatch(template, /stream-info|STREAM_INFO|stats/i);
    // The corner itself stays, with its two other buttons.
    assert.match(template, /player-controls-previous-channel/);
    assert.match(template, /player-controls-start-over/);
});

test('no engine samples the stream for it', () => {
    for (const file of [
        'player-controls/player-controls.model.ts',
        'player-controls/player-controls-defaults.ts',
        'player-controls/controls-menu-state.ts',
        'player-controls/web-video-controls.adapter.ts',
        'web-video-support/web-video-source-controls.bridge.ts',
    ]) {
        assert.doesNotMatch(
            read(`${PLAYBACK}/${file}`),
            /streamStats|EngineStats|SourceStats|'stats'/,
            file
        );
    }
});

test('its files left', () => {
    for (const file of [
        'player-controls/controls-stream-stats.ts',
        'player-controls/player-stream-stats.model.ts',
        'player-controls/stream-stats-format.utils.ts',
        'player-controls/web-video-stream-stats.ts',
        'web-video-support/web-video-source-stats.ts',
    ]) {
        assert.equal(existsSync(path.join(root, PLAYBACK, file)), false, file);
    }
});

test('its texts left the translations', () => {
    for (const language of ['en', 'fr']) {
        const player = JSON.parse(
            read(`apps/web/src/assets/i18n/${language}.json`)
        ).EMBEDDED_MPV.PLAYER;
        assert.deepEqual(
            Object.keys(player).filter(
                (key) => key === 'STREAM_INFO' || key.startsWith('STATS_')
            ),
            [],
            language
        );
    }
});
