package app.sololevelling.runner;

import java.util.Locale;

/** The page's own address, and which file of the app stands behind each part of it. */
final class Pages {
    /** Google keeps this name free for files inside apps, so it never leads anywhere on the internet. */
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/index.html";

    private static final String[][] TYPES = {
            {".html", "text/html"}, {".js", "text/javascript"}, {".css", "text/css"},
            {".svg", "image/svg+xml"}, {".webp", "image/webp"}, {".woff2", "font/woff2"}, {".txt", "text/plain"}
    };

    private Pages() {}

    /** The name of the file for an address, or null when the address is not one of the app's. */
    static String file(String scheme, String host, String path) {
        if (!"https".equals(scheme) || !HOST.equals(host) || path == null) return null;
        String name = path.startsWith("/") ? path.substring(1) : path;
        return name.matches("[a-z0-9_-]+(/[a-z0-9_-]+)?(\\.[a-z0-9]+)+") && type(name) != null ? name : null;
    }

    static String type(String name) {
        for (String[] t : TYPES) if (name.toLowerCase(Locale.ROOT).endsWith(t[0])) return t[1];
        return null;
    }
}
