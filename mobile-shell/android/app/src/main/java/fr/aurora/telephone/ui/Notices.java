package fr.aurora.telephone.ui;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;

import fr.aurora.telephone.R;

import java.util.List;

/**
 * Android's notices (APK-MOBILE.md, 6.2). The right to show them is asked when the user asks to be told of
 * something, never at the start. What he waited for, come at night, is said there without a sound
 * (xtream-phone-arrivals.ts, {@link NightUpdate}): in front of him, the app says it itself, and Android's goes.
 */
final class Notices extends PhonePart {
    private static final String CHANNEL = "arrivals";
    /** The next one of its kind takes its place. */
    private static final int WAITED = 62;
    private static final int EPISODES = 63;

    private static boolean visible;

    /** Once an opening: after a « no », another button does not ask again at once. */
    private boolean asked;

    Notices(MainActivity app) {
        super(app);
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        switch (order) {
            case "askNotices":
                ask();
                return true;
            case "notice":
                show(app, args);
                return true;
            default:
                return false;
        }
    }

    private void ask() {
        if (asked || app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        asked = true;
        app.requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, WAITED);
    }

    /** [« waited » or « episodes », title, text]. Not allowed, Android shows nothing, and says nothing of it. */
    static void show(Context context, List<?> args) {
        if (visible || args.size() != 3) return;
        String text = String.valueOf(args.get(2));
        NotificationManager notices = context.getSystemService(NotificationManager.class);
        notices.createNotificationChannel(
            new NotificationChannel(CHANNEL, context.getString(R.string.arrivals_channel), NotificationManager.IMPORTANCE_LOW));
        notices.notify("episodes".equals(args.get(0)) ? EPISODES : WAITED, new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.aurora_small)
            .setContentTitle(String.valueOf(args.get(1)))
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
            .setAutoCancel(true)
            .build());
    }

    @Override
    void onStart() {
        visible = true;
        NotificationManager notices = app.getSystemService(NotificationManager.class);
        notices.cancel(WAITED);
        notices.cancel(EPISODES);
    }

    @Override
    void onStop() {
        visible = false;
    }
}
