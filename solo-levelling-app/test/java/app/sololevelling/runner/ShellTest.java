package app.sololevelling.runner;

import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Tests of the classes that need no phone. Run by build.sh with the folder of the page as its argument. */
public final class ShellTest {
    private static int checks;

    private static void same(Object expected, Object got, String what) {
        checks++;
        if (expected == null ? got != null : !expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
    }

    public static void main(String[] args) throws Exception {
        hosts();
        requests();
        store();
        pages(new File(args[0]));
        System.out.println(checks + " checks of the Java classes passed");
    }

    private static void hosts() {
        for (String yes : new String[]{"https://www.strava.com/api/v3/athlete", "https://strava.com/", "https://v3.api.strava.com/athlete?x=1", "https://WWW.STRAVA.COM/a"})
            same(true, Http.allowed(yes), yes);
        for (String no : new String[]{"http://www.strava.com/", "https://strava.com.evil.example/", "https://evilstrava.com/", "https://www.strava.com:8443/", "https://www.strava.com@evil.example/",
                "https://user@www.strava.com/", "https://evil.example/?u=https://www.strava.com/", "file:///data/data/x", "javascript:alert(1)", "intent://x", "", "strava.com", "https://www.strava.com\\@evil.example/"})
            same(false, Http.allowed(no), no);
        same(false, Http.allowed((String) null), "null");
    }

    private static void requests() throws Exception {
        List<String> seen = Collections.synchronizedList(new ArrayList<>());
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setExecutor(Executors.newCachedThreadPool(r -> { Thread t = new Thread(r); t.setDaemon(true); return t; }));
        server.createContext("/", x -> {
            String body = new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8), path = x.getRequestURI().getPath();
            seen.add(x.getRequestMethod() + " " + x.getRequestHeaders().getFirst("Host") + " " + x.getRequestURI() + " " + x.getRequestHeaders().getFirst("Authorization") + " " + body);
            int status = path.startsWith("/status/") ? Integer.parseInt(path.substring(8)) : 200;
            if (path.equals("/moved")) { x.getResponseHeaders().add("Location", "https://v3.api.strava.com/new?a=1"); status = 301; }
            if (path.equals("/near")) { x.getResponseHeaders().add("Location", "/near2"); status = 302; }
            if (path.equals("/away")) { x.getResponseHeaders().add("Location", "https://evil.example/steal"); status = 302; }
            if (path.equals("/loop")) { x.getResponseHeaders().add("Location", "/loop"); status = 302; }
            if (path.equals("/post308")) { x.getResponseHeaders().add("Location", "/kept"); status = 308; }
            if (path.equals("/post302")) { x.getResponseHeaders().add("Location", "/lost"); status = 302; }
            x.getResponseHeaders().add("X-ReadRateLimit-Usage", "7,120");
            byte[] out = path.equals("/huge") ? new byte[Http.MOST_BYTES + 1] : ("{\"path\":\"" + path + "\",\"name\":\"Café 🏃\"}").getBytes(StandardCharsets.UTF_8);
            if (path.equals("/empty")) { x.sendResponseHeaders(204, -1); x.close(); return; }
            x.sendResponseHeaders(status, out.length);
            try { x.getResponseBody().write(out); } catch (IOException e) { /* the app hung up */ }
            x.close();
        });
        server.start();
        String here = "http://127.0.0.1:" + server.getAddress().getPort();
        List<String> asked = new ArrayList<>();
        Http http = new Http(url -> {
            asked.add(url.getHost());
            return (HttpURLConnection) new URL(here + url.getFile()).openConnection(java.net.Proxy.NO_PROXY);
        });
        Map<String, String> key = Collections.singletonMap("Authorization", "Bearer abc"), none = Collections.emptyMap();

        Http.Answer a = http.send("GET", "https://www.strava.com/athlete?page=2", key, null);
        same(200, a.status, "status");
        same("{\"path\":\"/athlete\",\"name\":\"Café 🏃\"}", a.body, "body as UTF-8");
        same("7,120", a.headers.get("x-readratelimit-usage"), "header names in small letters");
        same(null, a.error, "no error");
        same(true, seen.get(0).endsWith("/athlete?page=2 Bearer abc "), "sent " + seen.get(0));

        a = http.send("POST", "https://www.strava.com/oauth/token", none, "code=a%20b&x=ü");
        same(true, seen.get(1).startsWith("POST ") && seen.get(1).endsWith("code=a%20b&x=ü"), "sent " + seen.get(1));

        for (int status : new int[]{400, 401, 403, 404, 429, 500, 502}) {
            a = http.send("GET", "https://www.strava.com/status/" + status, key, null);
            same(status, a.status, "status " + status);
            same(true, a.body.contains("/status/" + status), "the words of an error arrive too");
        }
        same("", http.send("GET", "https://www.strava.com/empty", none, null).body, "an empty answer");

        asked.clear();
        a = http.send("GET", "https://www.strava.com/moved", key, null);
        same(true, a.body.contains("/new"), "follows Strava to another of its addresses");
        same("[www.strava.com, v3.api.strava.com]", asked.toString(), "hosts asked");
        same(true, http.send("GET", "https://www.strava.com/near", key, null).body.contains("/near2"), "follows a short address");
        asked.clear();
        a = http.send("GET", "https://www.strava.com/away", key, null);
        same(0, a.status, "never follows to another site");
        same("[www.strava.com]", asked.toString(), "hosts asked");
        same(302, http.send("GET", "https://www.strava.com/loop", none, null).status, "stops going round in circles");
        same(true, http.send("POST", "https://www.strava.com/post308", none, "b=1").body.contains("/kept"), "a form is sent on");
        same(302, http.send("POST", "https://www.strava.com/post302", none, "b=1").status, "a form is not turned into a page view");
        same("network", http.send("GET", "https://www.strava.com/huge", none, null).error, "an endless answer is dropped");
        asked.clear();
        same("network", http.send("GET", "https://evil.example/", key, null).error, "other sites are refused");
        same("network", http.send("GET", "nonsense", key, null).error, "nonsense is refused");
        same("[]", asked.toString(), "without asking anybody");

        same("host", new Http(u -> { throw new UnknownHostException(); }).send("GET", "https://www.strava.com/", none, null).error, "no such host");
        same("timeout", new Http(u -> { throw new SocketTimeoutException(); }).send("GET", "https://www.strava.com/", none, null).error, "timeout");
        server.stop(0);
        same("network", http.send("GET", "https://www.strava.com/", none, null).error, "connection refused");
    }

    private static void store() throws Exception {
        Path folder = Files.createTempDirectory("store");
        Store store = new Store(new File(folder.toFile(), "a"));
        same(null, store.read("session"), "nothing yet");
        same(true, store.write("session", "{\"a\":\"é🏃\"}"), "written");
        same("{\"a\":\"é🏃\"}", store.read("session"), "read back");
        same(true, store.write("session", "{}"), "written over");
        same("{}", new Store(new File(folder.toFile(), "a")).read("session"), "still there for the next start");
        same(1, new File(folder.toFile(), "a").list().length, "no leftovers");
        // The app was ended in the middle of a write: the last whole text counts.
        Files.write(folder.resolve("a/session.part"), "{\"hal".getBytes());
        same("{}", store.read("session"), "half a text is ignored");
        store.remove("session");
        same(null, store.read("session"), "removed");
        same(0, new File(folder.toFile(), "a").list().length, "removed for good");
        for (String bad : new String[]{"../x", "a/b", "", "A", "a.b", null}) {
            boolean refused = false;
            try { store.write(bad, "x"); } catch (IllegalArgumentException e) { refused = true; }
            same(true, refused, "refuses the name " + bad);
        }
        Files.delete(folder.resolve("a"));
        Files.write(folder.resolve("a"), new byte[0]);
        same(false, new Store(folder.resolve("a").toFile()).write("session", "x"), "says when it cannot write");
        Files.delete(folder.resolve("a"));
        Files.delete(folder);
    }

    private static void pages(File web) throws Exception {
        List<String> names;
        try (Stream<Path> all = Files.walk(web.toPath())) {
            names = all.filter(Files::isRegularFile).map(p -> web.toPath().relativize(p).toString()).collect(Collectors.toList());
        }
        same(true, names.size() > 10, "files found");
        for (String name : names) same(name, Pages.file("https", Pages.HOST, "/" + name), "serves " + name);
        same("text/javascript", Pages.type("d3.min.js"), "type");
        same("font/woff2", Pages.type("fonts/exo-2-400.woff2"), "type");
        same("image/webp", Pages.type("shadows/knight.webp"), "type");
        same("index.html", Pages.file("https", Pages.HOST, new URL(Pages.START).getPath()), "the start page");
        for (String no : new String[]{"/", "/../x.js", "/fonts/../app.js", "/a/b/c.js", "//app.js", "/app", "/app.exe", "/%2e%2e/app.js", null}) same(null, Pages.file("https", Pages.HOST, no), "refuses " + no);
        same(null, Pages.file("http", Pages.HOST, "/index.html"), "https only");
        same(null, Pages.file("https", "www.strava.com", "/index.html"), "own address only");
    }
}
