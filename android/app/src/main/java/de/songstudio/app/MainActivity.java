package de.songstudio.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Eigene Plugins vor super.onCreate registrieren
        registerPlugin(LinkImportPlugin.class);
        registerPlugin(ScreenPlugin.class);
        registerPlugin(ExportPlugin.class);
        registerPlugin(ModelPlugin.class);
        registerPlugin(SharePlugin.class);
        registerPlugin(RecorderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
