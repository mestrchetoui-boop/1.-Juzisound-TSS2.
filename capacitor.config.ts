/**
 * Capacitor configuration for standalone Android (.apk) and iOS (.ipa) builds
 * of Juzisound Total Solo Sampler 2.
 *
 * iOS Native Permissions (also mirrored in ios/App/App/Info.plist):
 *   - CoreMIDI.framework + AVFoundation.framework (USB-C / Lightning / Bluetooth MIDI)
 *   - UIBackgroundModes: ["audio", "bluetooth-central", "bluetooth-peripheral"]
 *   - NSBluetoothAlwaysUsageDescription & NSBluetoothPeripheralUsageDescription
 *   - Auto-Reconnect via native/ios/MidiBridgePlugin.swift (webkit.messageHandlers.juzisoundMidi)
 *
 * Android / Desktop Browser Fallback:
 *   - Standard Web MIDI API (navigator.requestMIDIAccess) + native/android/MidiBridgePlugin.kt
 */
const config = {
  appId: 'com.juzisound.tss2',
  appName: 'Juzisound TSS-2',
  webDir: 'dist',
  backgroundColor: '#08080A',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  android: {
    backgroundColor: '#08080A',
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    backgroundColor: '#08080A',
    contentInset: 'never',
    limitsNavigationsToAppBoundDomains: false,
    scrollEnabled: false,
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
  },
};

export default config;
