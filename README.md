# Juzisound Total Solo Sampler 2

وحدة صوت حية وسامبلر احترافي يعمل **100% بدون إنترنت** (PWA + Android APK + iOS IPA) بواجهة صافية مستوحاة من **Korg Pa5X**، يقرأ سيتات **Korg Kronos** و **Korg Pa (Pa3X / Pa4X / Pa5X / Pa1000 / Pa700)** وملفات **SF2 / WAV / KMP / KSF / PCM** مع حفظ دائم داخل `IndexedDB`، وتشريق شرقي بأوكتاف واحد، وصفحة مؤثرات مستقلّة (`FX`)، وجسر `CoreMIDI` أصلي للآيفون مع بديل `Web MIDI API` للأندرويد والمتصفح.

## البناء التلقائي عبر GitHub Actions

من تبويب **Actions** داخل مستودع GitHub:
1. **Build Android APK**: ينتج ملف `Juzisound-TSS2-Android.apk` جاهز للتثبيت المباشر على أجهزة أندرويد.
2. **Build Unsigned iOS IPA (E-Sign Ready)**: يربط المشروع تلقائياً بـ `CoreMIDI.framework` و`AVFoundation.framework` مع صلاحيات `UIBackgroundModes: audio` و`NSBluetoothAlwaysUsageDescription` ويُنتج ملف `Juzisound-TSS2-Unsigned-ESign.ipa` جاهز للتثبيت عبر **E-Sign** أو **Sideloadly** أو **AltStore**.

## جسر USB-MIDI الأصلي والاتصال التلقائي

- **iOS (USB-C / Lightning / Bluetooth MIDI)**: `native/ios/MidiBridgePlugin.swift` و`native/ios/MainViewController.swift` مع صلاحيات `ios/App/App/Info.plist`.
- **Android / Browser**: يستخدم `Web MIDI API` تلقائياً مع جسر `native/android/MidiBridgePlugin.kt` وإعادة اتصال تلقائية عند توصيل الكابل.
