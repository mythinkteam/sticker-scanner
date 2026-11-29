package com.mythinkteam.stickerscanner;

import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    private TextToSpeech tts;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Start at full screen brightness + keep the screen on while the scanner is open (back to normal when you leave)
        setScreenBrightness(1f);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Native text-to-speech for reading sticker names aloud (the web view's own speech is unreliable)
        tts = new TextToSpeech(this, status -> { if (status == TextToSpeech.SUCCESS) tts.setLanguage(Locale.US); });
        getBridge().getWebView().addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void speak(String text) {
                if (tts != null) tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "sticker");
            }
        }, "AndroidTTS");

        // Lets the scanner page turn the real screen brightness down when the sticker shows glare, and back up.
        // Only affects this app's window; the phone's own brightness setting is untouched.
        getBridge().getWebView().addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void setBrightness(float level) {
                runOnUiThread(() -> setScreenBrightness(level));
            }
        }, "AndroidScreen");
    }

    // level 0..1, or below 0 for "use the phone's own brightness"
    private void setScreenBrightness(float level) {
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = level < 0
            ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            : Math.max(0.05f, Math.min(1f, level));
        getWindow().setAttributes(lp);
    }

    @Override
    public void onDestroy() {
        if (tts != null) { tts.stop(); tts.shutdown(); }
        super.onDestroy();
    }
}
