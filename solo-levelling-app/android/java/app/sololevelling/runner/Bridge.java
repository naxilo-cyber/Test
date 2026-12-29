package app.sololevelling.runner;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.view.HapticFeedbackConstants;
import android.webkit.JavascriptInterface;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.net.HttpURLConnection;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** The `App` object in phone.js: everything the page can ask of the phone. Android calls it on a thread of its own. */
public final class Bridge {
    /** Strava's answer until the page asks for it. Kept for the whole app, because the screen may start anew in between. */
    private static final AtomicReference<String> LINK = new AtomicReference<>();

    private final MainActivity screen;
    private final Store store;
    private final Http http = new Http(url -> (HttpURLConnection) url.openConnection());
    private final ExecutorService workers = Executors.newFixedThreadPool(6);
    private final Map<Integer, String> answers = new ConcurrentHashMap<>();

    /** Space taken by the status bar, the camera and the gesture bar: top, right, bottom, left. */
    volatile String insets = "[0,0,0,0]";
    /** The phone's text size, where 1 is normal. */
    volatile float text = 1;

    Bridge(MainActivity screen) {
        this.screen = screen;
        store = new Store(new File(screen.getFilesDir(), "store"));
    }

    void close() {
        workers.shutdownNow();
    }

    void arrived(String url) {
        LINK.set(url);
    }

    /* ---------- What the page calls ---------- */

    @JavascriptInterface
    public String version() {
        try {
            return screen.getPackageManager().getPackageInfo(screen.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    @JavascriptInterface
    public String insets() {
        return insets;
    }

    @JavascriptInterface
    public String text() {
        return String.valueOf(text);
    }

    @JavascriptInterface
    public String read(String name) {
        return store.read(name);
    }

    @JavascriptInterface
    public boolean write(String name, String value) {
        return store.write(name, value);
    }

    @JavascriptInterface
    public void remove(String name) {
        store.remove(name);
    }

    @JavascriptInterface
    public String link() {
        return LINK.getAndSet(null);
    }

    /** Sends a request in the background, then tells the page to collect answer number `id`. */
    @JavascriptInterface
    public void http(int id, String method, String url, String headers, String body) {
        workers.execute(() -> {
            answers.put(id, json(http.send(method, url, map(headers), body)));
            screen.tell("http(" + id + ")");
        });
    }

    @JavascriptInterface
    public String take(int id) {
        return answers.remove(id);
    }

    /** Opens one of Strava's addresses: in the Strava app if it wants it, or always in the browser. */
    @JavascriptInterface
    public boolean open(String url, boolean inBrowser) {
        if (!Http.allowed(url)) return false;
        return onScreen(() -> {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE);
            if (inBrowser) {
                // Only a browser answers to an address without a host. Android itself tells browsers apart this way.
                Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse("http:")).addCategory(Intent.CATEGORY_BROWSABLE);
                Intent there = new Intent(view);
                there.setSelector(browser);
                if (start(there)) return true;
            }
            return start(view);
        }, false);
    }

    private boolean start(Intent intent) {
        try {
            screen.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }

    @JavascriptInterface
    public void wantsBack(boolean yes) {
        screen.runOnUiThread(() -> screen.wantsBack(yes));
    }

    @JavascriptInterface
    public void copy(String value) {
        onScreen(() -> {
            clipboard().setPrimaryClip(ClipData.newPlainText("Solo Levelling", value));
            return true;
        }, false);
    }

    @JavascriptInterface
    public String paste() {
        return onScreen(() -> {
            ClipData clip = clipboard().getPrimaryClip();
            CharSequence words = clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).coerceToText(screen);
            return words == null ? "" : words.toString();
        }, "");
    }

    @JavascriptInterface
    public void buzz() {
        screen.runOnUiThread(() -> screen.getWindow().getDecorView().performHapticFeedback(
                Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.KEYBOARD_TAP));
    }

    @JavascriptInterface
    public void ready() {
        screen.runOnUiThread(screen::pageIsReady);
    }

    /* ---------- Helpers ---------- */

    private ClipboardManager clipboard() {
        return (ClipboardManager) screen.getSystemService(Context.CLIPBOARD_SERVICE);
    }

    /** Runs something where Android wants it, and waits for what it says. */
    private <T> T onScreen(Callable<T> job, T otherwise) {
        FutureTask<T> task = new FutureTask<>(job);
        screen.runOnUiThread(task);
        try {
            return task.get(3, TimeUnit.SECONDS);
        } catch (Exception e) {
            return otherwise;
        }
    }

    private static Map<String, String> map(String json) {
        try {
            JSONObject from = new JSONObject(json);
            Map<String, String> out = new HashMap<>();
            for (Iterator<String> keys = from.keys(); keys.hasNext(); ) {
                String key = keys.next();
                out.put(key, from.getString(key));
            }
            return out;
        } catch (JSONException e) {
            return Collections.emptyMap();
        }
    }

    private static String json(Http.Answer a) {
        try {
            return new JSONObject().put("status", a.status).put("headers", new JSONObject(a.headers)).put("body", a.body).put("error", a.error).toString();
        } catch (JSONException e) {
            return "{\"status\":0,\"error\":\"network\"}";
        }
    }
}
