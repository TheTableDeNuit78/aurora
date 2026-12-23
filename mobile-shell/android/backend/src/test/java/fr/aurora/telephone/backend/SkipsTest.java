package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

/** {@link Skips}: a film of 25 pictures a second, told as the player tells it. */
public class SkipsTest {

    private static final long EACH = 40;

    private final Skips skips = new Skips();
    private long film;
    private long now = 1_000_000;
    private int lost;

    private SkipsTest starts() {
        skips.ready(now);
        skips.playing(true, now);
        return this;
    }

    /** That many pictures, each on time. */
    private SkipsTest plays(int pictures) {
        for (int i = 0; i < pictures; i++) next(EACH, EACH, 0);
        return this;
    }

    private SkipsTest next(long inTheFilm, long later, int losing) {
        film += inTheFilm;
        now += later;
        lost += losing;
        skips.picture(film, now, lost);
        return this;
    }

    private Skips.Line line(int at) {
        assertTrue("line " + at + " of " + skips.lines().size(), skips.lines().size() > at);
        return skips.lines().get(at);
    }

    private void assertLine(int at, Skips.Kind kind, long from, long until, long lasts, int losing) {
        Skips.Line line = line(at);
        assertEquals("kind", kind, line.kind);
        assertEquals("from", from, line.at);
        assertEquals("until", until, line.until);
        assertEquals("lasts", lasts, line.lasts);
        assertEquals("lost", losing, line.lost);
    }

    private static SkipsTest film() {
        return new SkipsTest().starts();
    }

    public void testAFilmThatPlaysSaysNothing() {
        SkipsTest one = film().plays(250);
        // A picture a little late, the next one on time: nobody sees it.
        one.next(EACH, EACH + 200, 0).next(EACH, EACH - 200, 0).plays(10);
        assertEquals("lines", 0, one.skips.lines().size());
        assertEquals("changes", 0, one.skips.changes());
        assertEquals("played", 262 * EACH, one.skips.played(one.now));
    }

    public void testPicturesLostAtOnceAreOneLine() {
        SkipsTest one = film().plays(50).next(30 * EACH, 30 * EACH, 29).plays(50);
        assertEquals("lines", 1, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.PICTURE, 2000, 3200, 1200, 29);
        assertEquals("times", 1, one.line(0).times);
        assertEquals("after", null, one.line(0).after);
        assertEquals("told", 29, one.skips.lost());
    }

    public void testAPictureThatStaysThoughNoneIsLost() {
        SkipsTest one = film().plays(50).next(EACH, 900, 0);
        assertEquals("lines", 1, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.PICTURE, 2000, 2040, 900, 0);
    }

    public void testAFileWithNoPictureIsNotThePhone() {
        SkipsTest one = film().plays(50).next(9000, 9000, 0);
        assertEquals("lines", 1, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.EMPTY, 2000, 11_000, 9000, 0);
    }

    public void testAFilmThatLeapsAheadOrBack() {
        SkipsTest one = film().plays(50).next(9000, 100, 3).plays(50).next(-5000, EACH, 0);
        assertEquals("lines", 2, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.LEAP, 2000, 11_000, 8900, 3);
        one.assertLine(1, Skips.Kind.LEAP, 13_000, 8000, 5040, 0);
        assertEquals("told", 3, one.skips.lost());
    }

    public void testAPauseIsNoSkip() {
        SkipsTest one = film().plays(50);
        one.skips.playing(false, one.now);
        // The player had one more to show before it heard of it.
        one.next(EACH, 10, 0);
        one.now += 60_000;
        // It starts again before the screen says so.
        one.next(EACH, EACH, 0);
        one.skips.playing(true, one.now);
        one.plays(50);
        // Again, and this time the screen says so first.
        one.skips.playing(false, one.now);
        one.next(EACH, 10, 0);
        one.now += 60_000;
        assertEquals("played", 100 * EACH, one.skips.played(one.now));
        one.skips.playing(true, one.now);
        one.next(EACH, EACH, 0).plays(50);
        assertEquals("lines", 0, one.skips.lines().size());
    }

    public void testWhatIsLostWhenItSetsOffIsToldApart() {
        SkipsTest one = film().plays(50);
        one.skips.playing(false, one.now);
        one.now += 60_000;
        one.skips.playing(true, one.now);
        one.next(EACH, EACH, 4).plays(5);
        assertEquals("lines", 1, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.PICTURE, 2040, 2040, 0, 4);
        assertTrue("setting off", one.line(0).settingOff);
        assertEquals("told", 4, one.skips.lost());
    }

    public void testAMoveAskedForAndWhatItLoses() {
        SkipsTest one = film().plays(50);
        one.skips.moved(one.film, one.film + 30_000, one.now);
        one.skips.playing(false, one.now);
        one.skips.waiting(one.film + 30_000, 0, one.now);
        one.film += 30_000;
        one.now += 4000;
        one.skips.ready(one.now);
        one.skips.playing(true, one.now);
        one.next(0, EACH, 0).plays(9).next(30 * EACH, 30 * EACH, 29);
        assertEquals("lines", 2, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.ASKED, 2000, 32_000, 0, 0);
        one.assertLine(1, Skips.Kind.PICTURE, 32_360, 33_560, 1200, 29);
        assertEquals("after", Skips.Kind.ASKED, one.line(1).after);
        assertEquals("not from the touch", 40 * EACH, one.line(1).afterMs);
        assertEquals("moves", 1, one.skips.moves());
    }

    public void testALossLongAfterHasNoCause() {
        SkipsTest one = film().plays(50);
        one.skips.moved(one.film, one.film, one.now);
        one.skips.playing(false, one.now);
        one.skips.playing(true, one.now);
        one.plays(200).next(3 * EACH, 3 * EACH, 2);
        assertEquals("after", null, one.line(1).after);
    }

    public void testTheNetworkAndThePlayerWait() {
        SkipsTest one = film().plays(50);
        one.skips.waiting(one.film, 20, one.now);
        one.skips.playing(false, one.now);
        // The sound that runs out is the same wait.
        one.skips.soundMissing(one.film, 300, one.now);
        one.now += 3200;
        one.skips.ready(one.now);
        one.skips.playing(true, one.now);
        one.skips.soundMissing(one.film, 300, one.now + 100);
        one.plays(100);
        one.skips.waiting(one.film, 12_000, one.now);
        one.skips.playing(false, one.now);
        one.now += 700;
        one.skips.ready(one.now);
        assertEquals("lines", 2, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.NETWORK, 2000, 2000, 3200, 0);
        one.assertLine(1, Skips.Kind.PLAYER, 6000, 6000, 700, 0);
    }

    public void testAWaitThatWasAskedForIsNoSkip() {
        Skips skips = new Skips();
        skips.waiting(0, 0, 1000); // the start
        skips.ready(3000);
        skips.touched(9000);
        skips.waiting(6000, 0, 9300); // another sound
        skips.ready(12_000);
        assertEquals("lines", 0, skips.lines().size());
        skips.waiting(8000, 0, 14_000);
        skips.moved(8000, 38_000, 16_000);
        assertEquals("cut by the touch", 2, skips.lines().size());
        assertEquals("until the touch", 2000L, skips.lines().get(0).lasts);
    }

    public void testAReturnGoesOnWithTheSameLines() {
        SkipsTest one = film().plays(50).next(6 * EACH, 6 * EACH, 5).plays(50);
        one.skips.leaving(one.film, one.now, one.lost);
        one.now += 8000;
        one.skips.back(8000, one.now);
        one.lost = 0; // another player
        one.next(0, EACH, 0);
        one.skips.ready(one.now);
        one.skips.playing(true, one.now);
        one.plays(50).next(3 * EACH, 3 * EACH, 2);
        assertEquals("lines", 3, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.PICTURE, 2000, 2240, 240, 5);
        one.assertLine(1, Skips.Kind.RETURN, 4240, 4240, 8000, 0);
        one.assertLine(2, Skips.Kind.PICTURE, 6240, 6360, 120, 2);
        assertEquals("after", Skips.Kind.RETURN, one.line(2).after);
        assertEquals("told", 7, one.skips.lost());
        assertEquals("returns", 1, one.skips.returns());
        assertEquals("moves", 0, one.skips.moves());
        assertEquals("played", (50 + 6 + 50 + 50 + 3) * EACH, one.skips.played(one.now));
    }

    public void testAnotherPlayerCountsItsOwnFromTheStart() {
        SkipsTest one = film().plays(50).next(6 * EACH, 6 * EACH, 5);
        one.skips.leaving(one.film, one.now, one.lost);
        one.skips.back(8000, one.now);
        one.lost = 0;
        one.next(0, EACH, 6);
        assertEquals("told", 11, one.skips.lost());
    }

    public void testTheLastOnesLostAreToldWithoutAPictureAfterThem() {
        SkipsTest one = film().plays(50);
        one.skips.leaving(one.film + 1500, one.now + 1500, 37);
        assertEquals("lines", 1, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.PICTURE, 2000, 3500, 1500, 37);
        assertEquals("told", 37, one.skips.lost());
    }

    public void testTheFirstStartIsNoReturn() {
        Skips skips = new Skips();
        skips.back(5000, 1000);
        assertEquals("returns", 0, skips.returns());
        assertEquals("lines", 0, skips.lines().size());
    }

    public void testCloseOnesAreOneLine() {
        SkipsTest one = film().plays(50);
        for (int i = 0; i < 12; i++) {
            one.next(2 * EACH, 2 * EACH, 1).plays(10);
            // The sound between them does not part them.
            one.skips.soundMoved(one.film, 210, one.now);
        }
        assertEquals("lines", 2, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.PICTURE, 2000, 2000 + 11 * 12 * EACH + 2 * EACH, 12 * 2 * EACH, 12);
        assertEquals("times", 12, one.line(0).times);
        assertEquals("sound", 12 * 210L, one.line(1).lasts);
        // After a wait, another line.
        one.skips.waiting(one.film, 0, one.now);
        one.skips.ready(one.now + 500);
        one.next(2 * EACH, 2 * EACH, 1);
        assertEquals("lines after a wait", 4, one.skips.lines().size());
    }

    public void testALineIsNotAWholeFilm() {
        SkipsTest one = film().plays(1);
        for (int i = 0; i < 400; i++) one.next(2 * EACH, 2 * EACH, 1).plays(10);
        assertEquals("lines", 4, one.skips.lines().size());
        for (Skips.Line line : one.skips.lines()) assertTrue("a minute at most", line.until - line.at <= Skips.LONGEST_LINE_MS);
    }

    public void testThreeHundredLinesThenACount() {
        SkipsTest one = film();
        for (int i = 0; i < Skips.MOST_LINES + 7; i++) one.next(3 * EACH, 3 * EACH, 2).plays(50);
        assertEquals("lines", Skips.MOST_LINES, one.skips.lines().size());
        assertEquals("more", 7, one.skips.more());
        assertEquals("all told", 2 * (Skips.MOST_LINES + 7), one.skips.lost());
    }

    public void testTheSound() {
        SkipsTest one = film().plays(50);
        one.skips.soundMissing(one.film, 350, one.now);
        one.skips.soundMissing(one.film + 3000, -40, one.now + 3000);
        one.assertLine(0, Skips.Kind.SOUND_MISSING, 2000, 2000, 350, 0);
        one.assertLine(1, Skips.Kind.SOUND_MISSING, 5000, 5000, 0, 0);
        one.next(3 * EACH, 3 * EACH, 2);
        assertEquals("after", Skips.Kind.SOUND_MISSING, one.line(2).after);
    }

    public void testAFilmThatStopsThenTriesAgain() {
        SkipsTest one = film().plays(50);
        one.skips.waiting(one.film, 0, one.now);
        one.skips.stopped(one.film, "ERROR_CODE_IO_NETWORK_CONNECTION_FAILED", one.now + 8000);
        one.skips.waiting(one.film, 0, one.now + 20_000); // « Lire »: it opens again
        one.skips.ready(one.now + 21_000);
        assertEquals("lines", 2, one.skips.lines().size());
        one.assertLine(0, Skips.Kind.NETWORK, 2000, 2000, 8000, 0);
        one.assertLine(1, Skips.Kind.STOPPED, 2000, 2000, 0, 0);
        assertEquals("why", "ERROR_CODE_IO_NETWORK_CONNECTION_FAILED", one.line(1).why);
    }

    public void testATrackChosenAgainCountsFromZero() {
        SkipsTest one = film().plays(10).next(3 * EACH, 3 * EACH, 9).plays(50);
        one.lost = 0;
        one.next(3 * EACH, 3 * EACH, 2);
        assertEquals("told", 11, one.skips.lost());
    }
}
