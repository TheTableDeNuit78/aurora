package fr.aurora.telephone;

import android.app.Activity;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Bundle;
import android.os.PersistableBundle;
import android.service.notification.StatusBarNotification;
import android.text.format.Formatter;
import android.util.Log;

import fr.aurora.telephone.backend.FilmDownloads;

import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.net.URLConnection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Gives {@link FilmDownloads} what it needs of Android: for each film that waits, a transfer the user asked for
 * ({@link FilmTransfer}), which goes on with the app closed and comes back after a restart; the network they go by; one
 * card for all of them.
 *
 * <p>Android takes such a transfer only while the app can be seen, and drops them all when the user stops the app from
 * Android's own list: those that are missing are asked for each time a screen comes back.
 */
public final class Films implements Application.ActivityLifecycleCallbacks {

    /** The card of what plays is 1. */
    static final int CARD = 2;
    private static final String CHANNEL = "telechargements";
    private static final int CARD_SECONDS = 2;
    private static final String PAUSE = "aurora.films.PAUSE";
    private static final String PAUSE_ALL = "aurora.films.PAUSE_ALL";
    private static final String ID = "id";

    /** Android runs some ten of them at once, and throws past 150: a thread that is done with a film takes the next one. */
    private static final int MOST_JOBS = 20;
    /** Written in each transfer: which networks it was asked for. */
    private static final String NETWORK = "network";
    private static final String ANY = "any";
    private static final String FREE = "free";
    private static final String WIFI = "wifi";

    private final Application app;
    /** All that follows it, down to the card, is touched on this thread only. */
    private final ScheduledExecutorService work = Executors.newSingleThreadScheduledExecutor();
    private final Map<Integer, Object> hands = new HashMap<>();
    /** Those that had their thread: Android may still name one that is over. */
    private final Set<Integer> begun = new HashSet<>();
    private int lastJob;
    private boolean seen;
    private boolean listening;
    private boolean ticking;
    /** He had not agreed to cards when the last one was made. */
    private boolean refused;

    private final AtomicBoolean asked = new AtomicBoolean();
    /** The last card made, for the next transfer that starts. */
    private volatile Notification shown;
    /** The one Android gave to the transfers: all of them ask for the same. */
    private volatile Network network;
    /** On the screen's thread only. */
    private int screens;
    private FilmDownloads queue;

    /** Kept here: Android forgets one that nobody else holds. */
    private final SharedPreferences.OnSharedPreferenceChangeListener settings = (prefs, key) -> {
        if (Prefs.KEY_WIFI_ONLY.equals(key)) look();
    };
    private final BroadcastReceiver buttons = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            long id = intent.getLongExtra(ID, 0);
            later(() -> {
                if (PAUSE_ALL.equals(intent.getAction())) queue().pauseAll();
                else queue().pause(id);
            });
        }
    };

    Films(Application app) {
        this.app = app;
    }

    /** The films asked for; read from the storage the first time, hence never on the screen's thread. */
    public synchronized FilmDownloads queue() {
        if (queue == null) queue = new FilmDownloads(folder(), new Phone());
        return queue;
    }

    /** Neither emptied by Android when the storage runs short, nor copied to Google with the backups. */
    private File folder() {
        return new File(app.getNoBackupFilesDir(), "films");
    }

    private final class Phone implements FilmDownloads.Phone {
        @Override
        public long freeBytes() {
            return folder().getUsableSpace();
        }

        /** The Wi-Fi lost, a film never goes on by the mobile data before Android has stopped it. */
        @Override
        public URLConnection open(URL place) throws IOException {
            Network given = network;
            return given == null ? place.openConnection() : given.openConnection(place);
        }

        @Override
        public void changed() {
            look();
        }
    }

    // ------------------------------------------------------------ the transfers
    /** A transfer starts: it is lent a thread, for as many films as it has time for. */
    void start(int job, Runnable finished) {
        later(() -> {
            listen();
            FilmDownloads films = queue();
            Object hand = films.hand();
            hands.put(job, hand);
            begun.add(job);
            new Thread(() -> {
                try {
                    films.bring(hand);
                } finally {
                    later(() -> {
                        // Otherwise Android has stopped it already.
                        if (!hands.remove(job, hand)) return;
                        finished.run();
                        putAway();
                    });
                }
            }, "film-" + job).start();
            show();
        });
    }

    /** Android wants it back, and will start it again: its film stays in the queue. */
    void stop(int job) {
        later(() -> {
            begun.remove(job);
            Object hand = hands.remove(job);
            if (hand != null) queue().dismiss(hand);
            putAway();
        });
    }

    void goesBy(Network given) {
        network = given;
    }

    /** The list changed, or what they may go by. From any thread. */
    private void look() {
        if (!asked.compareAndSet(false, true)) return;
        later(() -> {
            asked.set(false);
            arrange();
            show();
        });
    }

    /** As many transfers as films, each by a network he agrees to. */
    private void arrange() {
        if (!seen || !folder().isDirectory()) return;
        listen();
        JobScheduler jobs = app.getSystemService(JobScheduler.class);
        ComponentName ours = new ComponentName(app, FilmTransfer.class);
        String agreed = agreed();
        int all = 0;
        int waiting = 0;
        for (JobInfo job : jobs.getAllPendingJobs()) {
            lastJob = Math.max(lastJob, job.getId());
            if (!job.getService().equals(ours)) continue;
            all++;
            if (!begun.contains(job.getId())) waiting++;
            // Under the same number, it takes the place of the one before.
            if (!agreed.equals(job.getExtras().getString(NETWORK))) jobs.schedule(transfer(ours, job.getId(), agreed));
        }
        int more = Math.min(queue().missing() - waiting, MOST_JOBS - all);
        for (; more > 0; more--) {
            if (jobs.schedule(transfer(ours, ++lastJob, agreed)) == JobScheduler.RESULT_SUCCESS) continue;
            // Asked again when a screen comes back.
            Log.w(ShellApp.TAG, "Android takes no more transfers: " + all + " there, " + more + " more needed");
            return;
        }
    }

    private static JobInfo transfer(ComponentName ours, int id, String agreed) {
        PersistableBundle extras = new PersistableBundle();
        extras.putString(NETWORK, agreed);
        JobInfo.Builder job = new JobInfo.Builder(id, ours).setUserInitiated(true).setPersisted(true).setExtras(extras);
        if (agreed.equals(WIFI)) {
            job.setRequiredNetwork(new NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build());
        } else {
            job.setRequiredNetworkType(agreed.equals(FREE) ? JobInfo.NETWORK_TYPE_UNMETERED : JobInfo.NETWORK_TYPE_NOT_ROAMING);
        }
        return job.build();
    }

    /** The rule of PhoneNetwork.heavyWaits: his setting, or Android's « Économiseur de données ». Abroad, they always wait. */
    private String agreed() {
        ConnectivityManager networks = app.getSystemService(ConnectivityManager.class);
        boolean saves = networks.getRestrictBackgroundStatus() == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED;
        if (!saves && !new Prefs(app).wifiOnly()) return ANY;
        Network now = networks.getActiveNetwork();
        NetworkCapabilities is = now == null ? null : networks.getNetworkCapabilities(now);
        // Android counts every VPN whose maker says nothing, over the Wi-Fi at home too.
        boolean vpnOverWifi = is != null && is.hasTransport(NetworkCapabilities.TRANSPORT_VPN) && is.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
        return vpnOverWifi ? WIFI : FREE;
    }

    /** Only once there are films: the start of the app does not wait for it. */
    private void listen() {
        if (listening) return;
        listening = true;
        app.getSharedPreferences(Prefs.NAME, Context.MODE_PRIVATE).registerOnSharedPreferenceChangeListener(settings);
        IntentFilter pressed = new IntentFilter(PAUSE);
        pressed.addAction(PAUSE_ALL);
        app.registerReceiver(buttons, pressed, Context.RECEIVER_NOT_EXPORTED);
    }

    // ----------------------------------------------------------------- the card
    /** At once, whatever the thread: without it within ten seconds, Android closes the app. */
    Notification card() {
        Notification last = shown;
        return last != null ? last : card(Collections.emptyList());
    }

    private void show() {
        if (hands.isEmpty()) return;
        shown = card(queue().list());
        NotificationManager cards = app.getSystemService(NotificationManager.class);
        boolean agreed = cards.areNotificationsEnabled();
        // Asked with his first film (6.2), he agrees once it comes: Android had thrown its card away.
        if (agreed && refused) cards.notify(CARD, shown);
        refused = !agreed;
        // Swiped away, it stays away until another transfer starts.
        for (StatusBarNotification there : cards.getActiveNotifications()) {
            if (there.getId() == CARD) cards.notify(CARD, shown);
        }
        if (ticking) return;
        ticking = true;
        work.schedule(() -> safely(() -> {
            ticking = false;
            show();
        }), CARD_SECONDS, TimeUnit.SECONDS);
    }

    /** Android takes it away with the last transfer, but one made meanwhile would stay for ever. */
    private void putAway() {
        if (!hands.isEmpty()) return;
        shown = null;
        app.getSystemService(NotificationManager.class).cancel(CARD);
    }

    private Notification card(List<Map<String, Object>> films) {
        app.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, app.getString(R.string.films_channel), NotificationManager.IMPORTANCE_LOW));
        Map<String, Object> comes = null;
        int waiting = 0;
        for (Map<String, Object> film : films) {
            if ("downloading".equals(film.get("status"))) comes = film;
            if ("queued".equals(film.get("status"))) waiting++;
        }
        Intent aurora = app.getPackageManager().getLaunchIntentForPackage(app.getPackageName());
        Notification.Builder card = new Notification.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.aurora_small)
            .setContentTitle(comes == null ? app.getString(R.string.films_coming) : String.valueOf(comes.get("title")))
            .setContentIntent(PendingIntent.getActivity(app, 0, aurora, PendingIntent.FLAG_IMMUTABLE))
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setOngoing(true);
        if (waiting > 0) card.setSubText(app.getString(R.string.films_waiting, waiting));
        if (comes == null) return card.build();

        long here = bytes(comes, "bytesDownloaded");
        long total = bytes(comes, "totalBytes");
        String came = Formatter.formatShortFileSize(app, here);
        card.setContentText(total == 0 ? came : app.getString(R.string.films_size, came, Formatter.formatShortFileSize(app, total)));
        card.setProgress(1000, total == 0 ? 0 : (int) (1000 * here / total), total == 0);
        card.addAction(button(PAUSE, R.string.films_pause, bytes(comes, ID)));
        if (waiting > 0) card.addAction(button(PAUSE_ALL, R.string.films_pause_all, 0));
        return card.build();
    }

    private Notification.Action button(String order, int label, long id) {
        Intent pressed = new Intent(order).setPackage(app.getPackageName()).putExtra(ID, id);
        PendingIntent said = PendingIntent.getBroadcast(app, 0, pressed, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(null, app.getString(label), said).build();
    }

    private static long bytes(Map<String, Object> film, String name) {
        Object value = film.get(name);
        return value instanceof Number ? ((Number) value).longValue() : 0;
    }

    // ---------------------------------------------------------------- its thread
    private void later(Runnable task) {
        work.execute(() -> safely(task));
    }

    /** This executor keeps to itself what its tasks throw. */
    private static void safely(Runnable task) {
        try {
            task.run();
        } catch (RuntimeException e) {
            Log.e(ShellApp.TAG, "films", e);
        }
    }

    // --------------------------------------------------------------- the screens
    @Override
    public void onActivityStarted(Activity screen) {
        screens++;
    }

    @Override
    public void onActivityResumed(Activity screen) {
        later(() -> seen = true);
        look();
        later(() -> {
            if (folder().isDirectory()) queue().bringPictures();
        });
    }

    /** The last one hidden, the page sleeps: nothing would say any more that he has stopped watching. */
    @Override
    public void onActivityStopped(Activity screen) {
        screens = Math.max(0, screens - 1);
        if (screens > 0) return;
        later(() -> {
            seen = false;
            if (folder().isDirectory()) queue().watches(Collections.emptyList());
        });
    }

    @Override
    public void onActivityCreated(Activity screen, Bundle state) {}

    @Override
    public void onActivityPaused(Activity screen) {}

    @Override
    public void onActivitySaveInstanceState(Activity screen, Bundle state) {}

    @Override
    public void onActivityDestroyed(Activity screen) {}
}
