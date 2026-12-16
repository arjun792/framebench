package com.framedesk.shop;

import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Adds the phone's image key to one model request. The key is not returned to the page. */
@CapacitorPlugin(name = "DeviceKey")
public class DeviceKeyPlugin extends Plugin {
    @PluginMethod
    public void hasKey(PluginCall call) {
        JSObject result = new JSObject();
        result.put("present", ImageKeyVault.has(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void setKey(PluginCall call) {
        String value = call.getString("value");
        if (!ImageKeyVault.acceptable(value)) {
            call.reject("rejected");
            return;
        }
        try {
            ImageKeyVault.save(getContext(), value);
            call.resolve();
        } catch (Exception ignored) {
            call.reject("rejected");
        }
    }

    @PluginMethod
    public void clearKey(PluginCall call) {
        ImageKeyVault.clear(getContext());
        call.resolve();
    }

    @PluginMethod
    public void protect(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void generate(PluginCall call) {
        String url = call.getString("url");
        String body = call.getString("body");
        if (!ImageKeyVault.allowedUrl(url) || body == null || body.isEmpty() || body.length() > 8_000_000) {
            call.reject("rejected");
            return;
        }
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                String key = ImageKeyVault.read(getContext());
                if (key == null) {
                    JSObject missing = new JSObject();
                    missing.put("status", 503);
                    missing.put("body", "");
                    call.resolve(missing);
                    return;
                }
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setRequestMethod("POST");
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(20_000);
                connection.setReadTimeout(45_000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("x-goog-api-key", key);
                byte[] payload = body.getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(payload.length);
                connection.getOutputStream().write(payload);
                int status = connection.getResponseCode();
                if (status >= 300 && status < 400) {
                    call.reject("rejected");
                    return;
                }
                InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
                String text = readLimited(stream, 12_000_000);
                JSObject result = new JSObject();
                result.put("status", status);
                result.put("body", text);
                call.resolve(result);
            } catch (Exception ignored) {
                call.reject("failed");
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "frame-desk-image").start();
    }

    private static String readLimited(InputStream stream, int max) throws Exception {
        if (stream == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        int read;
        while ((read = stream.read(buffer)) >= 0) {
            total += read;
            if (total > max) throw new IllegalArgumentException("rejected");
            out.write(buffer, 0, read);
        }
        return out.toString(StandardCharsets.UTF_8);
    }
}
