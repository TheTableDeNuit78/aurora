package fr.aurora.telephone.ui;

import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.view.MotionEvent;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.media3.common.util.UnstableApi;

import java.util.List;
import java.util.Map;

import fr.aurora.telephone.R;
import fr.aurora.telephone.decodertest.PhoneFilm;

/**
 * Films and channels played by Android under the page (APK-MOBILE.md, 4.19): {@link PhoneFilm} plays, its picture
 * is a window of its own BEHIND the page, exactly where the page has its {@code <video>}. The page is seen through
 * meanwhile, so its buttons, its menus and its subtitles stay above.
 */
@UnstableApi
final class FilmPlayer extends PhonePart {
    /** What a finger does before the page moves its small player (inline-player-mini.component.ts), in its own points. */
    private static final float SLOP = 6;
    /** Let go, the page may still say a last place, a drawing later, and the picture is still to come there. */
    private static final long SETTLE_MS = 1500;

    /** Made with the first film: the app starts without it. */
    private SurfaceView picture;
    private FilmEdges edges;
    private PhoneFilm film;
    /**
     * { x, y, w, h } of the picture in the page, in its own points; null: nowhere. With its edges cut to fill the
     * player, `whole` is where all of it goes: the screen cuts it, and around a small player the page hides it.
     * `mini`: the page has a hole there, that a finger drags; `across`, `down`: it goes to the edges of that hole.
     */
    private Map<?, ?> place;
    /** What the page said last: {@link #place} once it is on the screen. */
    private Map<?, ?> next;
    /** The places said, counted; `done`: the one the picture is at. */
    private int turn;
    private int done;
    private boolean small;
    private boolean hidden;
    private boolean calm;
    /** A finger came down on the small player, there; `dragged`: it moved since, the picture's edges are seen (FilmEdges). */
    private boolean held;
    private float heldX;
    private float heldY;
    private boolean dragged;
    private final Runnable settled = this::settle;

    FilmPlayer(MainActivity app) {
        super(app);
    }

    /** `engine`: its name, then its details. `video` is {@link SmallWindow}'s: only read here. */
    @Override
    boolean onOrder(String order, List<?> args) {
        Object first = args.isEmpty() ? null : args.get(0);
        if (order.equals("video")) {
            go(first instanceof Map ? (Map<?, ?>) first : null);
            return false;
        }
        if (order.equals("photo")) {
            photograph(first, args.size() > 1 && args.get(1) instanceof Map ? (Map<?, ?>) args.get(1) : null);
            return true;
        }
        if (!order.equals("engine")) return false;
        if (first instanceof String && args.size() > 1 && args.get(1) instanceof Map) {
            carryOut((String) first, (Map<?, ?>) args.get(1));
        } else if ("reset".equals(first)) {
            close(); // the page is read again: what it had asked for is void
        }
        return true;
    }

    private void carryOut(String name, Map<?, ?> said) {
        if (film == null) {
            if (!name.equals("open")) return;
            picture = new SurfaceView(app);
            spareLight();
            picture.setVisibility(View.GONE);
            edges = new FilmEdges(app, picture);
            // Under the page and a full-screen video alike.
            FrameLayout root = app.findViewById(R.id.root);
            root.addView(edges, 0);
            root.addView(picture, 1, new FrameLayout.LayoutParams(0, 0));
            film = new PhoneFilm(app, picture, report -> app.tell("engine", report));
            if (hidden) film.hide();
        }
        film.order(name, said);
        seeThrough(film.isOpen());
        follow();
    }

    private void close() {
        if (film == null) return;
        film.close();
        seeThrough(false);
        follow();
    }

    /** Another player is about to ask for what plays here: the account has one place. */
    void letGo() {
        if (film != null) film.letGo();
    }

    private void seeThrough(boolean on) {
        WebView page = app.page();
        if (page != null) page.setBackgroundColor(on ? Color.TRANSPARENT : Color.BLACK);
    }

    /**
     * The page says a place before it is drawn there. To a hole in the page, from one, or as one is dragged, the
     * picture leaves with that drawing, each place with its own: sooner, black shows at the edge it comes from.
     */
    private void go(Map<?, ?> said) {
        next = said;
        int one = ++turn;
        WebView page = app.page();
        boolean apart = small || hidden || page == null || app.fullscreen() || said == null || place == null;
        if (apart || !(mini(said) || mini(place))) {
            arrive(one, said);
            return;
        }
        page.postVisualStateCallback(one, new WebView.VisualStateCallback() {
            @Override
            public void onComplete(long request) {
                arrive(one, said);
            }
        });
    }

    private void arrive(int one, Map<?, ?> said) {
        if (one < done) return; // a later one went at once
        done = one;
        place = said;
        follow();
    }

    /** Another page, or none: the drawings still awaited are of the one before. */
    private void nowhere() {
        held = false;
        dragged = false;
        next = null;
        arrive(++turn, null);
    }

    private static boolean mini(Map<?, ?> place) {
        return place != null && is(place, "mini");
    }

    private static boolean is(Map<?, ?> place, String name) {
        return Boolean.TRUE.equals(place.get(name));
    }

    /** Only under a finger does the hole leave before its picture: at rest, nothing of the film is drawn but the film. */
    private void finger(MotionEvent touch) {
        int what = touch.getActionMasked();
        // Any finger of the hand: a thumb may already rest on the page.
        if (what == MotionEvent.ACTION_DOWN || (what == MotionEvent.ACTION_POINTER_DOWN && !held)) {
            heldX = touch.getX(touch.getActionIndex());
            heldY = touch.getY(touch.getActionIndex());
            held = edges != null && !small && mini(place) && onPlayer(heldX, heldY);
            if (!held) return;
            edges.removeCallbacks(settled);
            edges.ready();
        } else if (!held) {
            return;
        } else if (what == MotionEvent.ACTION_UP || what == MotionEvent.ACTION_CANCEL) {
            held = false;
            edges.postDelayed(settled, SETTLE_MS);
        } else if (!dragged) {
            // Not for a touch: it may close the keyboard, and the page then leaves a part of the screen bare.
            // With two fingers the page changes its size at once, whichever of them moves.
            float slop = SLOP * app.getResources().getDisplayMetrics().density;
            dragged = touch.getPointerCount() > 1 || Math.hypot(touch.getX() - heldX, touch.getY() - heldY) >= slop;
            if (dragged) follow();
        }
    }

    /** By its black bars or its corner too: 16 by 9 whatever the film (mini-player-box.ts), the player is wider than its picture, or higher. */
    private boolean onPlayer(float x, float y) {
        float scale = app.getResources().getDisplayMetrics().density;
        double wide = Math.max(number(place, "w"), number(place, "h") * 16 / 9);
        double aside = x / scale - number(place, "x") - number(place, "w") / 2;
        double below = y / scale - number(place, "y") - number(place, "h") / 2;
        return Math.abs(aside) <= wide / 2 && Math.abs(below) <= wide * 9 / 32;
    }

    private void settle() {
        if (done != turn) {
            edges.postDelayed(settled, SETTLE_MS); // the page has yet to draw what it said
            return;
        }
        dragged = false;
        edges.rest();
    }

    /** The picture goes where the page has its video; alone in the small window, it fills it. */
    private void follow() {
        if (picture == null) return;
        boolean there = film.isOpen() && (small || place != null);
        picture.setVisibility(there ? View.VISIBLE : View.GONE);
        boolean hole = there && !small && mini(place);
        if (!hole) edges.leave();
        if (!there) return;
        FrameLayout.LayoutParams box = (FrameLayout.LayoutParams) picture.getLayoutParams();
        int left = 0;
        int top = 0;
        int width = ViewGroup.LayoutParams.MATCH_PARENT;
        int height = ViewGroup.LayoutParams.MATCH_PARENT;
        if (!small) {
            double scale = app.getResources().getDisplayMetrics().density;
            int[] page = pageCorner();
            double x = said("x") * scale;
            double y = said("y") * scale;
            double wide = said("w") * scale;
            double high = said("h") * scale;
            if (mini(place)) { // every pixel the hole touches: no line of black at its edge
                wide = Math.ceil(x + wide) - Math.floor(x);
                high = Math.ceil(y + high) - Math.floor(y);
                x = Math.floor(x);
                y = Math.floor(y);
            }
            left = page[0] + (int) Math.round(x);
            top = page[1] + (int) Math.round(y);
            width = (int) Math.round(wide);
            height = (int) Math.round(high);
        }
        if (hole && dragged) {
            Rect at = new Rect(left, top, left + width, top + height);
            edges.behind(at, is(place, "across"), is(place, "down"));
        } else if (hole) {
            edges.ready();
        }
        if (box.leftMargin == left && box.topMargin == top && box.width == width && box.height == height) return;
        box.leftMargin = left;
        box.topMargin = top;
        box.width = width;
        box.height = height;
        picture.setLayoutParams(box);
    }

    /** For the page to find the black bars of a film: the one played here, or what it shows itself at that place. */
    private void photograph(Object number, Map<?, ?> shares) {
        FilmPhoto.Taken taken = photo -> app.tell("photo", number, photo);
        if (shares != null) FilmPhoto.of(app.getWindow(), inWindow(shares), taken);
        else if (film != null && film.isOpen()) FilmPhoto.of(picture, taken);
        else taken.photo(null);
    }

    /** A place of the page, told in shares of it. */
    private Rect inWindow(Map<?, ?> shares) {
        View page = app.fullscreen() || app.page() == null ? app.findViewById(R.id.root) : app.page();
        int[] corner = new int[2];
        page.getLocationInWindow(corner);
        return new Rect(
            corner[0] + (int) Math.round(number(shares, "left") * page.getWidth()),
            corner[1] + (int) Math.round(number(shares, "top") * page.getHeight()),
            corner[0] + (int) Math.round(number(shares, "right") * page.getWidth()),
            corner[1] + (int) Math.round(number(shares, "bottom") * page.getHeight()));
    }

    private static double number(Map<?, ?> said, String name) {
        Object value = said.get(name);
        return value instanceof Number ? ((Number) value).doubleValue() : 0;
    }

    /** Clear of the camera, the page does not start at the corner of the screen; a full-screen video does. */
    private int[] pageCorner() {
        int[] page = new int[2];
        if (app.fullscreen() || app.page() == null) return page;
        int[] root = new int[2];
        app.page().getLocationInWindow(page);
        app.findViewById(R.id.root).getLocationInWindow(root);
        return new int[] {page[0] - root[0], page[1] - root[1]};
    }

    private double said(String name) {
        Object whole = place.get("whole");
        return number(whole instanceof Map ? (Map<?, ?>) whole : place, name);
    }

    @Override
    void onCalm(boolean on) {
        calm = on;
        spareLight();
    }

    /** An HDR film lights the whole screen up: on a calm phone, no more than the page does. 0: as Android likes. */
    private void spareLight() {
        if (picture == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return;
        picture.setDesiredHdrHeadroom(calm ? 1 : 0);
    }

    @Override
    void onFullscreen(boolean on) {
        follow();
    }

    @Override
    void onSmallWindow(boolean on) {
        small = on;
        follow();
    }

    @Override
    void onStart() {
        hidden = false;
        if (film != null) film.show();
    }

    @Override
    void onStop() {
        hidden = true;
        arrive(turn, next); // a page out of sight may draw nothing more
        if (film != null) film.hide();
    }

    /** Another page numbers its films from 1 again. */
    @Override
    void onPage(WebView page) {
        nowhere();
        close();
        page.setOnTouchListener((view, touch) -> {
            finger(touch);
            return false; // the page's own, all of it
        });
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        nowhere();
        close();
    }

    @Override
    void onDestroy() {
        close();
    }
}
