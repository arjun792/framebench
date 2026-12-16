package com.framedesk.shop;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.File;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Stores the image key in the Android Keystore. The app file does not contain it. */
final class ImageKeyVault {
    private static final String ALIAS = "frame_desk_image_key";
    private static final String FILE = "image-key.bin";
    private static final Pattern KEY_SHAPE = Pattern.compile("^AIza[0-9A-Za-z_-]{35,}$");
    private static final Pattern MODEL_URL = Pattern.compile(
            "^https://generativelanguage\\.googleapis\\.com/v1beta/models/[a-z0-9.-]+:generateContent$");

    private ImageKeyVault() {}

    static boolean allowedUrl(String url) {
        if (url == null || url.indexOf('?') >= 0 || url.indexOf('#') >= 0 || url.contains("..") || url.contains("@")) {
            return false;
        }
        return MODEL_URL.matcher(url).matches();
    }

    static boolean acceptable(String value) {
        if (value == null) return false;
        String trimmed = value.trim();
        return trimmed.length() >= 39 && trimmed.length() <= 128 && KEY_SHAPE.matcher(trimmed).matches();
    }

    static boolean has(Context context) {
        return read(context) != null;
    }

    static void save(Context context, String secret) throws Exception {
        if (!acceptable(secret)) throw new IllegalArgumentException("rejected");
        byte[] plain = secret.trim().getBytes(StandardCharsets.UTF_8);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey());
            byte[] iv = cipher.getIV();
            byte[] cipherText = cipher.doFinal(plain);
            ByteBuffer payload = ByteBuffer.allocate(4 + iv.length + cipherText.length);
            payload.putInt(iv.length);
            payload.put(iv);
            payload.put(cipherText);
            file(context).getParentFile().mkdirs();
            java.nio.file.Files.write(file(context).toPath(), payload.array());
        } finally {
            java.util.Arrays.fill(plain, (byte) 0);
        }
    }

    static String read(Context context) {
        File stored = file(context);
        if (!stored.isFile()) return null;
        try {
            byte[] payload = java.nio.file.Files.readAllBytes(stored.toPath());
            ByteBuffer buffer = ByteBuffer.wrap(payload);
            int ivLength = buffer.getInt();
            if (ivLength < 12 || ivLength > 32 || buffer.remaining() <= ivLength) return null;
            byte[] iv = new byte[ivLength];
            buffer.get(iv);
            byte[] cipherText = new byte[buffer.remaining()];
            buffer.get(cipherText);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, iv));
            byte[] plain = cipher.doFinal(cipherText);
            try {
                String value = new String(plain, StandardCharsets.UTF_8);
                return acceptable(value) ? value : null;
            } finally {
                java.util.Arrays.fill(plain, (byte) 0);
            }
        } catch (Exception ignored) {
            return null;
        }
    }

    static void clear(Context context) {
        file(context).delete();
    }

    private static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), FILE);
    }

    private static SecretKey secretKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        KeyStore.Entry existing = store.getEntry(ALIAS, null);
        if (existing instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) existing).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
                ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }
}
