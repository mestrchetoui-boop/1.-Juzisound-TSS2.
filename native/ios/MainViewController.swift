import UIKit
import Capacitor

/// Custom Capacitor ViewController that boots the native CoreMIDI bridge automatically
/// on launch so USB-C / Lightning / Bluetooth MIDI keyboards work with zero latency.
class MainViewController: CAPBridgeViewController {
    private var midiBridge: MidiBridgePlugin?

    override open func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if midiBridge == nil, let wv = self.webView {
            let bridge = MidiBridgePlugin(webView: wv)
            bridge.registerScriptHandler()
            bridge.start()
            midiBridge = bridge
        }
    }

    deinit {
        midiBridge?.stop()
    }
}
