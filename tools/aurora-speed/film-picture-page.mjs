// The page of film-picture-speed.sh (window 2, 29 Dec 2026, 5-PETITE-IMAGE-1RE-FOIS-FILM-FIGE-300MS-F6), after window 6's probe of
// 27 Dec: a film that plays, and the app's own small pictures above the bar. The freeze came once a launch, at the first pictures:
// one page a launch, five hovered seconds, 1.5 s apart, each picture put on the page as player-timeline.component.ts does.
import { prepareFilmPictures } from '../../libs/ui/playback/src/lib/player-controls/film-picture';
import { LocalFilmFrames } from '../../libs/ui/playback/src/lib/player-controls/local-film-frames';

const PICTURES = 5;
const EVERY_MS = 1500;
const LOST_MS = 6000;
const START = 0.2;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const round = (ms) => Math.round(ms * 10) / 10;

/**
 * The film plays for three seconds, a fifth of the way in. As it opens, the
 * app gets the graphics card ready (controls-timeline-picture.ts). `before`:
 * the way it was, without it, and the film froze: the lock must fall on it.
 */
async function play(url, before) {
    const video = document.querySelector('video');
    video.muted = true;
    video.addEventListener(
        'loadedmetadata',
        () => {
            video.currentTime = START * video.duration;
        },
        { once: true }
    );
    if (!before) {
        video.addEventListener('loadeddata', () => prepareFilmPictures(video), {
            once: true,
        });
    }
    video.src = url;
    video.play().catch(() => undefined);
    const since = performance.now();
    while (
        !(video.duration > 0) ||
        video.currentTime < START * video.duration + 3
    ) {
        if (video.error || performance.now() - since > 25_000) {
            throw new Error(
                `the film does not play: ${video.error?.message ?? 'nothing in 25 s'}`
            );
        }
        await wait(50);
    }
    return video;
}

/** When each frame of the film came, and when each small picture was asked for and seen. */
window.measure = async (url, pass, before) => {
    const video = await play(url, before);
    const frames = [];
    const onFrame = (now) => {
        frames.push(round(now));
        video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
    await wait(EVERY_MS);

    const box = document.createElement('div');
    box.style.cssText =
        'position:fixed;left:40%;bottom:80px;width:192px;height:108px;overflow:hidden';
    document.body.append(box);
    const pictures = new LocalFilmFrames();
    let seen = () => undefined;
    const set = pictures.picture.set.bind(pictures.picture);
    pictures.picture.set = (picture) => {
        set(picture);
        box.replaceChildren(...(picture ? [picture.canvas] : []));
        if (picture) seen();
    };
    const gestures = [];
    for (let n = 1; n <= PICTURES; n++) {
        const at = performance.now();
        const came = new Promise((done) => {
            const lost = setTimeout(() => done(null), LOST_MS);
            seen = () => {
                clearTimeout(lost);
                done(round(performance.now()));
            };
        });
        pictures.show(
            url,
            (0.05 + ((0.137 * pass + 0.219 * n) % 0.9)) * video.duration
        );
        gestures.push({ at: round(at), seen: await came });
        await wait(EVERY_MS);
    }
    pictures.close();
    return { width: video.videoWidth, frames, gestures };
};
