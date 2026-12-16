package com.framedesk.shop;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The phone key gate, checked without a device. The keystore itself stays on the phone. */
public class ImageKeyVaultTest {
    @Test
    public void acceptsOnlyAStudioKeyShape() {
        String sample = "AIza" + "A".repeat(35);
        assertTrue(ImageKeyVault.acceptable("  " + sample + "  "));
        assertTrue(ImageKeyVault.acceptable(sample));
        assertFalse(ImageKeyVault.acceptable(null));
        assertFalse(ImageKeyVault.acceptable(""));
        assertFalse(ImageKeyVault.acceptable("device-keystore"));
        assertFalse(ImageKeyVault.acceptable("AIza short"));
        assertFalse(ImageKeyVault.acceptable("AIza" + "A".repeat(200)));
    }

    @Test
    public void allowsOnlyTheImageModelAddress() {
        assertTrue(ImageKeyVault.allowedUrl(
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"));
        assertFalse(ImageKeyVault.allowedUrl(null));
        assertFalse(ImageKeyVault.allowedUrl(
                "http://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"));
        assertFalse(ImageKeyVault.allowedUrl(
                "https://generativelanguage.googleapis.com/v1beta/models/../other:generateContent"));
        assertFalse(ImageKeyVault.allowedUrl(
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key=secret"));
        assertFalse(ImageKeyVault.allowedUrl(
                "https://user@generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"));
        assertFalse(ImageKeyVault.allowedUrl(
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent#frag"));
    }
}
