package org.example.trainingjournal;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;

/** Bridges a single same-origin blob download to the Android system document picker. */
final class BackupTransfer {
    static final int CREATE_DOCUMENT = 311;
    private static final int LIMIT = 16 * 1024 * 1024;
    private final Activity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> fail("导出超时，请重新导出备份。");
    private WebMessagePort clicks;
    private WebMessagePort port;
    private ByteArrayOutputStream buffer;
    private byte[] ready;
    private int expected;

    BackupTransfer(Activity activity) {
        this.activity = activity;
    }

    void attach(WebView web, String origin) {
        if (clicks != null) return;
        try {
            String ticket = UUID.randomUUID().toString();
            String script = loadScript("backup-click.js") + "(" + JSONObject.quote(ticket) + ");";
            WebMessagePort[] pair = web.createWebMessageChannel();
            clicks = pair[0];
            clicks.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort source, WebMessage message) {
                    String value = message.getData();
                    if (source == clicks && value != null && web.getUrl() != null
                        && "backup".equals(Uri.parse(web.getUrl()).getFragment())) start(web, origin, value);
                }
            });
            web.evaluateJavascript(script, ignored -> {
                if (clicks != pair[0]) { pair[1].close(); return; }
                try {
                    web.postWebMessage(new WebMessage(ticket, new WebMessagePort[]{pair[1]}), Uri.parse(origin));
                } catch (RuntimeException e) {
                    detach();
                }
            });
        } catch (IOException | RuntimeException e) {
            detach();
        }
    }

    void start(WebView web, String origin, String blobUrl) {
        if (port != null || ready != null) return;
        if (!blobUrl.startsWith("blob:" + origin + "/")) return;
        try {
            String ticket = UUID.randomUUID().toString();
            String script = loadScript("backup-export.js") + "(" + JSONObject.quote(ticket) + "," + JSONObject.quote(blobUrl) + ");";
            WebMessagePort[] pair = web.createWebMessageChannel();
            port = pair[0];
            port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort source, WebMessage message) {
                    if (source == port) receive(message.getData());
                }
            });
            resetTimeout();
            web.evaluateJavascript(script, ignored -> {
                if (port != pair[0]) { pair[1].close(); return; }
                try {
                    web.postWebMessage(new WebMessage(ticket, new WebMessagePort[]{pair[1]}), Uri.parse(origin));
                } catch (RuntimeException e) {
                    fail("无法读取这份备份，请重新导出。");
                }
            });
        } catch (IOException | RuntimeException e) {
            fail("无法读取这份备份，请重新导出。");
        }
    }

    private String loadScript(String asset) throws IOException {
        try (InputStream input = activity.getAssets().open(asset);
             ByteArrayOutputStream data = new ByteArrayOutputStream()) {
            byte[] buf = new byte[2048];
            for (int n; (n = input.read(buf)) != -1;) data.write(buf, 0, n);
            return new String(data.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private void receive(String data) {
        if (data == null) { fail("备份文件无效。"); return; }
        try {
            if (data.startsWith("size:") && buffer == null) {
                expected = Integer.parseInt(data.substring(5));
                if (expected < 1 || expected > LIMIT) throw new IllegalArgumentException();
                buffer = new ByteArrayOutputStream(Math.min(expected, 65536));
            } else if (data.startsWith("chunk:") && data.length() <= 32774 && buffer != null) {
                byte[] chunk = Base64.decode(data.substring(6), Base64.DEFAULT);
                if (chunk.length < 1 || buffer.size() + chunk.length > expected) throw new IllegalArgumentException();
                buffer.write(chunk, 0, chunk.length);
            } else if ("end".equals(data) && buffer != null && buffer.size() == expected) {
                ready = buffer.toByteArray();
                stopReader();
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, "训练手记-" +
                        new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date()) + ".json");
                activity.startActivityForResult(intent, CREATE_DOCUMENT);
                return;
            } else {
                throw new IllegalArgumentException();
            }
            resetTimeout();
            port.postMessage(new WebMessage("next"));
        } catch (ActivityNotFoundException e) {
            fail("手机上没有可用于保存文件的系统应用。");
        } catch (RuntimeException e) {
            fail("无法导出这份备份，请重试。");
        }
    }

    void finish(Uri destination) {
        byte[] payload = ready;
        ready = null;
        if (destination == null) return;
        if (payload == null || !"content".equals(destination.getScheme())) {
            fail("备份已失效，请重新导出。");
            return;
        }
        new Thread(() -> {
            try (OutputStream out = activity.getContentResolver().openOutputStream(destination, "wt")) {
                if (out == null) throw new IOException();
                out.write(payload);
                out.flush();
            } catch (IOException | RuntimeException e) {
                handler.post(() -> notifyUser("备份未保存成功，请重试。"));
                return;
            }
            handler.post(() -> notifyUser("训练备份已保存。"));
        }, "journal-backup-save").start();
    }

    private void resetTimeout() {
        handler.removeCallbacks(timeout);
        handler.postDelayed(timeout, 20000);
    }

    private void stopReader() {
        handler.removeCallbacks(timeout);
        if (port != null) { port.close(); port = null; }
        buffer = null;
        expected = 0;
    }

    void cancel() {
        stopReader();
        ready = null;
    }

    void detach() {
        if (clicks != null) { clicks.close(); clicks = null; }
        cancel();
    }

    private void fail(String message) {
        cancel();
        notifyUser(message);
    }

    private void notifyUser(String message) {
        Toast.makeText(activity.getApplicationContext(), message, Toast.LENGTH_LONG).show();
    }
}
