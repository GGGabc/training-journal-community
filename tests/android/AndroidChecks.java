package org.example.trainingjournal;

import android.content.Intent;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Handler;
import android.webkit.ValueCallback;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Paths;
import java.util.Base64;

public class AndroidChecks {
    private static final String ORIGIN = "https://fixture.invalid";
    private static final String HOME = ORIGIN + "/fitness/";
    private static final String BLOB = "blob:" + ORIGIN + "/fixture";
    private final MainActivity app = new MainActivity();
    private final BackupTransfer bridge = new BackupTransfer(app);
    private final WebView web = new WebView();

    private static Field field(String name) throws Exception {
        Field f = MainActivity.class.getDeclaredField(name);
        f.setAccessible(true);
        return f;
    }

    private Object call(String name, String input) throws Exception {
        Method m = MainActivity.class.getDeclaredMethod(name, String.class);
        m.setAccessible(true);
        return m.invoke(app, input);
    }

    private void server() throws Exception {
        assert "https://fitness.example.org/fitness/".equals(field("DEFAULT_HOME").get(null));
        for (String value : new String[]{ORIGIN, ORIGIN+"/", HOME, " https://Fixture.Invalid:443/fitness "})
            assert HOME.equals(call("serverHome", value)) : value;
        assert "https://fixture.invalid:8443/fitness/".equals(call("serverHome", ORIGIN+":8443"));
        for (String value : new String[]{null,"", "http://fixture.invalid", ORIGIN+"/other", HOME+"?q",
                HOME+"#backup", ORIGIN+":0", ORIGIN+":65536", "https://name@fixture.invalid"})
            assert call("serverHome", value) == null : value;
    }

    private void navigation() throws Exception {
        for (String url : new String[]{HOME, HOME+"index.html", HOME+"#backup", ORIGIN+"/fitness"})
            assert (Boolean)call("isJournalPage",url) : url;
        for (String url : new String[]{null, ORIGIN+"/other", ORIGIN+":8443/fitness/", "https://other.invalid/fitness/"})
            assert !(Boolean)call("isJournalPage",url) : url;
    }

    private void export() throws Exception {
        bridge.attach(web, ORIGIN);
        WebMessagePort clicks = web.active;
        clicks.send(BLOB);
        assert web.active == clicks;
        web.url = HOME+"#backup";
        clicks.send("blob:https://other.invalid/fixture");
        assert web.active == clicks;
        clicks.send(BLOB);
        WebMessagePort reader = web.active;
        assert reader != clicks;
        byte[] bytes = "{\"练习\":\"卧推\"}".getBytes(StandardCharsets.UTF_8);
        reader.send("size:"+bytes.length);
        for (int i=0; i<bytes.length; i+=5) {
            byte[] part = java.util.Arrays.copyOfRange(bytes,i,Math.min(bytes.length,i+5));
            reader.send("chunk:"+Base64.getEncoder().encodeToString(part));
        }
        assert reader.requests == 1 + (bytes.length+4)/5;
        reader.send("end");
        assert reader.closed && Handler.timer == null;
        assert app.code == BackupTransfer.CREATE_DOCUMENT;
        assert "android.intent.action.CREATE_DOCUMENT".equals(app.request.action);
        assert "application/json".equals(app.request.type);
        assert app.request.title.endsWith(".json");
        Intent result = new Intent("");
        result.result = Uri.parse("content://test/backup");
        app.onActivityResult(app.code, -1, result);
        for (int i=0; i<200 && Toast.last == null; i++) Thread.sleep(10);
        assert java.util.Arrays.equals(bytes,app.resolver.data.toByteArray());
        bridge.finish(result.result);
        assert Toast.last.contains("失效");
    }

    private void invalid() {
        for (String[] rows : new String[][]{{"size:0"},{"size:16777217"},{"size:3","size:3"},
                {"size:1","chunk:YWJj"},{"size:1","end"},{"chunk:YQ=="},{"size:1","chunk:***"},{null}}) {
            bridge.start(web,ORIGIN,BLOB);
            for (String row : rows) web.active.send(row);
            assert web.active.closed && Handler.timer == null;
            assert app.request == null && app.resolver.data.size() == 0;
        }
    }

    private void cancel() {
        bridge.start(web,ORIGIN,BLOB);
        WebMessagePort first = web.active;
        bridge.start(web,ORIGIN,BLOB);
        assert first == web.active;
        Handler.timer.run();
        assert first.closed && Toast.last.contains("超时");
        bridge.start(web,ORIGIN,BLOB);
        first.send("size:1");
        assert web.active.requests == 0;
        web.active.send("size:1");
        web.active.send("chunk:YQ==");
        web.active.send("end");
        bridge.finish(null);
        bridge.finish(Uri.parse("content://test/canceled"));
        assert Toast.last.contains("失效") && app.resolver.data.size() == 0;
        bridge.start(web,ORIGIN,BLOB);
        bridge.detach();
        assert web.active.closed && Handler.timer == null;
    }

    private void picker() throws Exception {
        for (String uri : new String[]{"content://test/demo","file:///test/demo","content://test/old"}) {
            web.url = uri.endsWith("old") ? "https://other.invalid/fitness/" : HOME;
            Intent result = new Intent("");
            result.result = Uri.parse(uri);
            int[] calls = {0};
            ValueCallback<Uri[]> callback = array -> {
                calls[0]++;
                if (uri.endsWith("old") || uri.startsWith("file:")) assert array == null;
                else assert array.length == 1 && array[0] == result.result;
            };
            field("upload").set(app,callback);
            app.onActivityResult(field("OPEN_BACKUP").getInt(null),-1,result);
            assert calls[0] == 1 && field("upload").get(app) == null;
        }
    }

    public static void main(String[] args) throws Exception {
        AssetManager.assets = Paths.get(args[1]);
        AndroidChecks test = new AndroidChecks();
        field("home").set(test.app,HOME);
        field("backups").set(test.app,test.bridge);
        field("web").set(test.app,test.web);
        test.web.url = HOME;
        AndroidChecks.class.getDeclaredMethod(args[0]).invoke(test);
    }
}
