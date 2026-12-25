import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PLAYER_CHANNEL_RECALL } from '@iptvnator/ui/playback';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    StubWebPlayerViewComponent,
    sampleChannel,
} from './live-stream-layout-stubs.spec-data';

// Idea 34 (CHOISIES.md:161-164): « la touche ⌫ ou un bouton du lecteur
// bascule entre les deux dernières ». Direct fills the memory with each
// channel it starts, hands its player the button's host, and zaps back on ⌫.
describe('Direct goes back to the previous channel', () => {
    const { restoreElectron } = setupLiveStreamLayoutNativeFixture();
    const otherChannel = {
        ...sampleChannel,
        xtream_id: 202,
        name: 'Channel 202',
    };

    afterEach(restoreElectron);

    function playingTwo() {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance;
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        component.playLive(otherChannel, true);
        fixture.detectChanges();
        return { fixture, component };
    }

    const pressBackspace = (target: EventTarget = document.body) => {
        const event = new KeyboardEvent('keydown', {
            key: 'Backspace',
            bubbles: true,
            cancelable: true,
        });
        target.dispatchEvent(event);
        return event;
    };

    it('gives its player the channel to go back to', () => {
        const { fixture } = playingTwo();
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        );

        const recall = player.injector.get(PLAYER_CHANNEL_RECALL);
        expect(recall.previousName()).toBe('Channel 101');
        expect(recall.previousId?.()).toBe(sampleChannel.xtream_id);
    });

    it('zaps back on ⌫, and back again on a second ⌫', () => {
        const { fixture, component } = playingTwo();
        expect(component.activePlayback()?.title).toBe('Channel 202');

        expect(pressBackspace().defaultPrevented).toBe(true);
        fixture.detectChanges();
        expect(component.activePlayback()?.title).toBe('Channel 101');

        pressBackspace();
        fixture.detectChanges();
        expect(component.activePlayback()?.title).toBe('Channel 202');
    });

    it('leaves ⌫ to a text field', () => {
        const { fixture, component } = playingTwo();
        const field = document.createElement('input');
        document.body.appendChild(field);

        const event = pressBackspace(field);
        fixture.detectChanges();

        expect(event.defaultPrevented).toBe(false);
        expect(component.activePlayback()?.title).toBe('Channel 202');
        field.remove();
    });

    it('does nothing on ⌫ before a second channel was played', () => {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        fixture.componentInstance.playLive(sampleChannel, true);
        fixture.detectChanges();

        expect(pressBackspace().defaultPrevented).toBe(false);
        expect(fixture.componentInstance.activePlayback()?.title).toBe(
            'Channel 101'
        );
    });
});
