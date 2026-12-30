package fr.aurora.telephone.ui;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.os.Bundle;

import fr.aurora.telephone.R;

import java.util.List;

/**
 * What the open app does for {@link NightUpdate}: it asks Android for its nights, lends its page while it is
 * asleep, and takes the phone back as soon as the user is there.
 */
final class Nights extends PhonePart {
    private static final int JOB = 64;
    private static final long DAY_MS = 24 * 60 * 60_000L;

    /** The one app there is, from its first step to its last. */
    static Nights open;

    /** Its page knows « night »: one older than this app does not. */
    private boolean hears;

    Nights(MainActivity app) {
        super(app);
    }

    /** Asked of Android once, and kept by it; after the phone starts again, at the next opening. */
    @Override
    void onCreate(Bundle saved) {
        open = this;
        // Two pages on the same lists: the one nobody sees goes before his is made.
        stop();
        JobScheduler jobs = app.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(JOB) != null) return;
        jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(app, NightUpdate.class))
            .setRequiresCharging(true)
            .setRequiresDeviceIdle(true)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
            .setPeriodic(DAY_MS)
            .build());
    }

    /** Null once the page is asked; else why not: in front of the user, not opened yet, or one that would not understand. */
    String lendPage() {
        if (app.seen()) return app.getString(R.string.night_opened);
        if (!hears || !app.wakeHidden()) return app.getString(R.string.night_page);
        app.tell("night");
        return null;
    }

    void takePageBack() {
        app.tell("nightStop");
        app.sleepAgain();
    }

    @Override
    void onStart() {
        stop();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        hears = false;
        if (!lent()) return;
        NightUpdate.running.lent = null; // nothing left to put back to sleep
        NightUpdate.running.end(app.getString(R.string.night_page), true);
    }

    @Override
    void onDestroy() {
        if (lent()) stop();
        if (open == this) open = null;
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        switch (order) {
            case "nightReady":
                hears = true;
                return true;
            case "nightDone":
                if (lent()) NightUpdate.running.done(args);
                return true;
            default:
                return false;
        }
    }

    private boolean lent() {
        return NightUpdate.running != null && NightUpdate.running.lent == this;
    }

    private void stop() {
        if (NightUpdate.running != null) NightUpdate.running.end(app.getString(R.string.night_opened), true);
    }
}
