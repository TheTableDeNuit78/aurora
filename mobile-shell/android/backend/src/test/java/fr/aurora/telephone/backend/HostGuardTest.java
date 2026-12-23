package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertTrue;

/** The PC's cases (host-connectivity-guard.spec.ts) played on {@link HostGuard}, then the phone's own two. */
public class HostGuardTest {
    private static final String HOST = "http://portal.example.com:8080";
    private static final String WIFI = "wifi";

    private static final class Clocked extends HostGuard {
        long at = 1_000_000;

        @Override
        long now() {
            return at;
        }

        Pass open(String what) {
            Pass pass = enter(HOST, WIFI);
            assertTrue(what + ": must be let through", pass != null);
            return pass;
        }

        void shut(String what) {
            assertTrue(what + ": must be refused", enter(HOST, WIFI) == null);
        }

        void silence(long after) {
            Pass pass = open("a request about to meet silence");
            at += after;
            silent(pass);
        }

        /** Two requests of 30 seconds in a row, for nothing. */
        Clocked dead() {
            silence(30_000);
            silence(30_000);
            return this;
        }
    }

    public void testTwoSilencesInARowShutItsAddressAlone() {
        Clocked guard = new Clocked();
        guard.silence(30_000);
        guard.silence(30_000);
        guard.shut("silent twice");
        for (String other : new String[] {"http://other.example.com", "https://portal.example.com:8080", "http://portal.example.com"}) {
            assertTrue(other, guard.enter(other, WIFI) != null);
        }
        guard.at += 29_999;
        guard.shut("a moment before 30 seconds");
        guard.at += 1;
        guard.open("after 30 seconds");
    }

    public void testOnlySilencesInARowCount() {
        Clocked far = new Clocked();
        far.silence(0);
        far.at += 120_001;
        far.silence(0);
        far.open("two silences more than 120 seconds apart");

        Clocked near = new Clocked();
        near.silence(0);
        near.at += 120_000;
        near.silence(0);
        near.shut("two silences 120 seconds apart");

        Clocked between = new Clocked();
        between.silence(30_000);
        between.answered(between.open("after one silence"));
        between.silence(30_000);
        between.over(between.open("an answer between two silences"));
        between.over(between.open("requests ending on nothing sure"));
        between.open("still one silence");
    }

    public void testRequestsSentTogetherAreOneSilence() {
        for (int[] order : new int[][] {{0, 1, 2}, {2, 0, 1}, {1, 2, 0}}) {
            Clocked guard = new Clocked();
            HostGuard.Pass[] sent = {guard.open("1st"), guard.open("2nd"), guard.open("3rd")};
            for (int index : order) guard.silent(sent[index]);
            guard.open("three sent together");
            guard.silence(30_000);
            guard.shut("one more, sent after");
        }

        // Forgotten because too many others were asked, they are still together.
        Clocked crowd = new Clocked();
        HostGuard.Pass first = crowd.open("1st"), second = crowd.open("2nd");
        for (int index = 0; index < 256; index++) crowd.enter("http://other-" + index + ".example", WIFI);
        crowd.open("after 256 others");
        crowd.silent(first);
        crowd.silent(second);
        crowd.open("still one silence");
    }

    public void testALateSilenceDoesNotShutItLonger() {
        Clocked guard = new Clocked();
        HostGuard.Pass late = guard.open("the late one"), first = guard.open("1st");
        guard.at += 30_000;
        guard.silent(first);
        guard.silence(30_000);
        guard.shut("silent twice");
        guard.at += 30_000;
        guard.silent(late);
        guard.open("30 seconds after the second silence");
    }

    public void testAProviderThatLetsInIsSlowNotDead() {
        Clocked guard = new Clocked();
        guard.silence(0);
        HostGuard.Pass slow = guard.open("let in, then no answer");
        guard.connected(slow);
        guard.silent(slow);
        guard.silence(0);
        guard.open("one silence since it let in");

        guard.silence(0);
        guard.at += 30_000;
        HostGuard.Pass look = guard.open("the look");
        guard.connected(look);
        guard.shut("let in is not answered yet");
        guard.silent(look);
        guard.over(look);
        guard.silent(guard.open("the next one looks in its place"));
        guard.shut("silent to that look, the first silence since it let in");
    }

    public void testOneRequestLooksThenAllOrNoneGo() {
        Clocked back = new Clocked().dead();
        back.at += 30_000;
        HostGuard.Pass look = back.open("the look");
        back.shut("beside the look");
        back.at += 45_001;
        back.shut("beside a long look");
        back.answered(look);
        back.over(look);
        back.open("it is back");
        back.open("all of them");

        Clocked dead = new Clocked().dead();
        dead.at += 30_000;
        dead.silence(30_000);
        dead.shut("silent to the look");
        dead.at += 29_999;
        dead.shut("for 30 seconds again");
        dead.at += 1;
        dead.open("then one more look");
    }

    public void testOnlyTheOneLookingGivesItsPlaceBack() {
        Clocked guard = new Clocked().dead();
        guard.at += 30_000;
        HostGuard.Pass gone = guard.open("the look");
        guard.over(gone);
        HostGuard.Pass next = guard.open("the look after it");
        guard.over(gone);
        guard.shut("the first one, over twice");
        guard.silent(gone);
        guard.at += 30_001;
        guard.shut("the first one, silent late");
        guard.answered(next);
        guard.open("the second one, answered");
    }

    public void testAskedForARealTryItForgetsWhatWasSentBefore() {
        Clocked guard = new Clocked().dead();
        guard.reset(HOST);
        HostGuard.Pass before = guard.open("asked again"), beside = guard.open("asked again, together");
        guard.reset(HOST);
        guard.silent(before);
        guard.silent(beside);
        guard.silence(30_000);
        guard.open("one silence since");
        guard.silence(30_000);
        guard.shut("two silences since");
    }

    public void testAWatchedRequestCountsOnlyWhenAnswered() {
        Clocked guard = new Clocked();
        guard.silence(0);
        for (int index = 0; index < 3; index++) guard.silent(guard.watch(HOST));
        guard.silence(0);
        HostGuard.Pass watched = guard.watch(HOST);
        guard.silent(watched);
        guard.over(watched);
        guard.shut("a watched request met silence");
        guard.answered(watched);
        guard.open("a watched request was answered");

        Clocked first = new Clocked();
        first.answered(first.open("an address already known"));
        first.silent(first.watch(HOST));
        first.silence(0);
        first.open("a watched silence, then a single real one");
    }

    public void testAnotherNetworkAsksEveryoneAgain() {
        Clocked guard = new Clocked();
        String other = "http://other.example";
        guard.silent(guard.enter(other, WIFI));
        guard.silent(guard.enter(other, WIFI));
        HostGuard.Pass before = guard.open("sent over the Wi-Fi");
        guard.dead();
        guard.shut("silent over the Wi-Fi");

        HostGuard.Pass one = guard.enter(HOST, "4g"), two = guard.enter(HOST, "4g");
        assertTrue("over the 4G, all of them", one != null && two != null && guard.enter(other, "4g") != null);
        guard.silent(before);
        guard.silent(one);
        assertTrue("the Wi-Fi's silence is not the 4G's", guard.enter(HOST, "4g") != null);
        guard.silent(guard.enter(HOST, "4g"));
        assertTrue("silent twice over the 4G too", guard.enter(HOST, "4g") == null);
    }

    public void testAnOldSilenceHoldsNoScreenBack() {
        Clocked soon = new Clocked().dead();
        soon.at += 600_000;
        soon.open("the look");
        soon.shut("beside the look, ten minutes later");

        for (long later : new long[] {600_001, -3_600_000}) {
            Clocked guard = new Clocked().dead();
            guard.at += later;
            guard.open("the next morning, or the time set back");
            guard.open("and all the others with it");
        }
    }
}
