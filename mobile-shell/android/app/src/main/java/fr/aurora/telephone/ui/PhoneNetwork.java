package fr.aurora.telephone.ui;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import fr.aurora.telephone.backend.Json;

import java.util.List;
import java.util.Map;

/**
 * The one place of the app that knows the phone's network (APK-MOBILE.md, 4.38). A page only knows that
 * there is one: it is told `network`, and only when that changes — whether it leads to the Internet, is
 * paid by the gigabyte, is another country's, and whether data is being saved. Listened to only while the
 * app can be seen.
 */
final class PhoneNetwork extends PhonePart {
    private final ConnectivityManager.NetworkCallback changes = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onCapabilitiesChanged(Network network, NetworkCapabilities now) {
            current = now;
            say();
        }

        /** Shut to this app alone, by a setting of the phone: the same as none. */
        @Override
        public void onBlockedStatusChanged(Network network, boolean now) {
            blocked = now;
            say();
        }

        /** Not said when another one takes over at once. */
        @Override
        public void onLost(Network network) {
            current = null;
            say();
        }
    };
    private final BroadcastReceiver saver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            say();
        }
    };
    private ConnectivityManager networks;
    private NetworkCapabilities current;
    private boolean blocked;
    private Map<String, Object> said;

    PhoneNetwork(MainActivity app) {
        super(app);
    }

    @Override
    void onStart() {
        networks = app.getSystemService(ConnectivityManager.class);
        // Without a network, the callback below says nothing at all: it is read once first.
        Network now = networks.getActiveNetwork();
        current = now == null ? null : networks.getNetworkCapabilities(now);
        blocked = false;
        networks.registerDefaultNetworkCallback(changes, new Handler(Looper.getMainLooper()));
        app.registerReceiver(saver, new IntentFilter(ConnectivityManager.ACTION_RESTRICT_BACKGROUND_CHANGED),
            Context.RECEIVER_NOT_EXPORTED);
        say();
    }

    @Override
    void onStop() {
        networks.unregisterNetworkCallback(changes);
        app.unregisterReceiver(saver);
    }

    /** A page just made knows nothing yet. */
    @Override
    void onPageReady() {
        if (said != null) app.tell("network", said);
    }

    /** From Android's list, a hotel's Wi-Fi opens its own page. */
    @Override
    boolean onOrder(String order, List<?> args) {
        if (!order.equals("openWifi")) return false;
        app.startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
        return true;
    }

    private void say() {
        Map<String, Object> now = Json.object();
        boolean counted = current != null && isCounted(current);
        now.put("state", state());
        now.put("counted", counted);
        now.put("abroad", current != null && !current.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING));
        // Android's « Économiseur de données » leaves a free network alone.
        now.put("saving", counted
            && networks.getRestrictBackgroundStatus() == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED);
        if (now.equals(said)) return;
        said = now;
        app.tell("network", now);
    }

    private String state() {
        if (current == null || blocked) return "none";
        if (current.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL)) return "signIn";
        return current.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? "internet" : "unproven";
    }

    /** Never « Wi-Fi or not »: a shared phone's Wi-Fi is counted, an unlimited 5G is not. */
    private static boolean isCounted(NetworkCapabilities network) {
        if (network.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            || network.hasCapability(NetworkCapabilities.NET_CAPABILITY_TEMPORARILY_NOT_METERED)) return false;
        // Android counts every VPN whose maker says nothing, over the Wi-Fi at home too.
        return !(network.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            && network.hasTransport(NetworkCapabilities.TRANSPORT_WIFI));
    }
}
