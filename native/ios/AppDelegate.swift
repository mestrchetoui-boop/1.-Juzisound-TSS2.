import AVFoundation
import Capacitor
import CoreAudioKit
import CoreMIDI
import UIKit
import WebKit

private let juzisoundMidiNotifyProc: MIDINotifyProc = { notificationPtr, refCon in
    guard let refCon = refCon else { return }
    let delegate = Unmanaged<AppDelegate>.fromOpaque(refCon).takeUnretainedValue()
    let msgId = notificationPtr.pointee.messageID
    if msgId == .msgSetupChanged || msgId == .msgObjectAdded || msgId == .msgObjectRemoved {
        DispatchQueue.main.async {
            delegate.connectAllMIDISources()
            delegate.emitConnectedMIDIDevices()
        }
    }
}

private let juzisoundMidiReadProc: MIDIReadProc = { packetListPtr, refCon, srcConnRefCon in
    guard let refCon = refCon else { return }
    let delegate = Unmanaged<AppDelegate>.fromOpaque(refCon).takeUnretainedValue()
    var deviceName = "USB MIDI"
    if let srcPtr = srcConnRefCon {
        let source = MIDIEndpointRef(UInt32(truncatingIfNeeded: UInt(bitPattern: srcPtr)))
        deviceName = delegate.getMIDISourceName(source)
    }
    delegate.handleMIDIPacketList(packetListPtr, deviceName: deviceName)
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, WKScriptMessageHandler {

    var window: UIWindow?

    private var midiClient = MIDIClientRef()
    private var inputPort = MIDIPortRef()
    private var connectedSources = Set<MIDIEndpointRef>()
    private var runningStatus: UInt8 = 0
    private let midiLock = NSLock()
    private var midiStarted = false
    private var scriptHandlerRegistered = false

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        configurePlaybackAudioSession()
        configureEdgeToEdgeFullscreen()
        startCoreMIDI()
        scheduleInitialBridgeSync()
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        configurePlaybackAudioSession()
        configureEdgeToEdgeFullscreen()
        registerScriptHandlerIfNeeded()
        connectAllMIDISources()
        markNativeBridgeAvailable()
        emitConnectedMIDIDevices()
    }

    func applicationWillTerminate(_ application: UIApplication) {
        stopCoreMIDI()
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(
            application,
            continue: userActivity,
            restorationHandler: restorationHandler
        )
    }

    // MARK: - AVAudioSession (.playback without .defaultToSpeaker for cable audio output)

    private func configurePlaybackAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try session.setPreferredIOBufferDuration(0.005)
            try session.setPreferredSampleRate(48000.0)
            try session.setActive(true)
        } catch {
            // Continue even if hardware rejects preferred buffer size
        }
    }

    private func configureEdgeToEdgeFullscreen() {
        let bg = UIColor(red: 8.0 / 255.0, green: 8.0 / 255.0, blue: 10.0 / 255.0, alpha: 1.0)
        window?.backgroundColor = bg
        if let wv = findWebView() {
            wv.backgroundColor = bg
            wv.isOpaque = false
            wv.allowsBackForwardNavigationGestures = false
            wv.allowsLinkPreview = false
            wv.scrollView.backgroundColor = bg
            wv.scrollView.contentInsetAdjustmentBehavior = .never
            wv.scrollView.bounces = false
        }
    }

    // MARK: - WKWebView Lookup & Script Handler

    private func findWebView(in vc: UIViewController? = nil) -> WKWebView? {
        let root = vc ?? window?.rootViewController
        if let capVC = root as? CAPBridgeViewController, let wv = capVC.webView {
            return wv
        }
        if let wv = root?.view as? WKWebView {
            return wv
        }
        if let nav = root as? UINavigationController {
            if let found = findWebView(in: nav.visibleViewController) {
                return found
            }
        }
        if let tab = root as? UITabBarController {
            if let found = findWebView(in: tab.selectedViewController) {
                return found
            }
        }
        if let view = root?.view {
            for sub in view.subviews {
                if let wv = sub as? WKWebView {
                    return wv
                }
                for nested in sub.subviews {
                    if let wv = nested as? WKWebView {
                        return wv
                    }
                }
            }
        }
        return nil
    }

    private func registerScriptHandlerIfNeeded() {
        guard !scriptHandlerRegistered, let wv = findWebView() else { return }
        wv.configuration.userContentController.removeScriptMessageHandler(forName: "juzisoundMidi")
        wv.configuration.userContentController.add(self, name: "juzisoundMidi")
        scriptHandlerRegistered = true
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if let body = message.body as? [String: Any], let action = body["action"] as? String {
            if action == "start" || action == "reconnect" || action == "status" {
                if !midiStarted {
                    startCoreMIDI()
                } else {
                    connectAllMIDISources()
                }
                markNativeBridgeAvailable()
                emitConnectedMIDIDevices()
            } else if action == "bleMidi" {
                if !midiStarted {
                    startCoreMIDI()
                }
                DispatchQueue.main.async { [weak self] in
                    self?.presentBluetoothMIDIPicker()
                }
            }
        }
    }

    private func presentBluetoothMIDIPicker() {
        guard let root = window?.rootViewController else { return }
        var topVC = root
        while let presented = topVC.presentedViewController {
            topVC = presented
        }
        let btVC = CABTMIDICentralViewController()
        let nav = UINavigationController(rootViewController: btVC)
        btVC.navigationItem.title = "Bluetooth MIDI"
        btVC.navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .done,
            target: self,
            action: #selector(dismissBluetoothMIDIPicker)
        )
        nav.modalPresentationStyle = .formSheet
        topVC.present(nav, animated: true, completion: nil)
    }

    @objc private func dismissBluetoothMIDIPicker() {
        window?.rootViewController?.dismiss(animated: true) { [weak self] in
            self?.connectAllMIDISources()
            self?.emitConnectedMIDIDevices()
        }
    }

    private func scheduleInitialBridgeSync() {
        for delay in [0.4, 1.2, 2.5] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self = self else { return }
                self.configureEdgeToEdgeFullscreen()
                self.registerScriptHandlerIfNeeded()
                self.connectAllMIDISources()
                self.markNativeBridgeAvailable()
                self.emitConnectedMIDIDevices()
            }
        }
    }

    // MARK: - CoreMIDI (MIDIClientCreate + MIDIInputPortCreate + MIDIReadProc)

    private func startCoreMIDI() {
        guard !midiStarted else {
            connectAllMIDISources()
            return
        }

        let selfPtr = Unmanaged.passUnretained(self).toOpaque()
        let clientStatus = MIDIClientCreate(
            "JuzisoundTSS2Client" as CFString,
            juzisoundMidiNotifyProc,
            selfPtr,
            &midiClient
        )
        guard clientStatus == noErr else { return }

        let portStatus = MIDIInputPortCreate(
            midiClient,
            "JuzisoundTSS2InputPort" as CFString,
            juzisoundMidiReadProc,
            selfPtr,
            &inputPort
        )
        guard portStatus == noErr else {
            MIDIClientDispose(midiClient)
            midiClient = 0
            return
        }

        MIDINetworkSession.default().isEnabled = true
        MIDINetworkSession.default().connectionPolicy = .anyone

        midiStarted = true
        connectAllMIDISources()
        emitConnectedMIDIDevices()
    }

    fileprivate func connectAllMIDISources() {
        guard midiStarted, inputPort != 0 else { return }

        let count = MIDIGetNumberOfSources()
        var activeSet = Set<MIDIEndpointRef>()

        for i in 0..<count {
            let source = MIDIGetSource(i)
            guard source != 0 else { continue }
            activeSet.insert(source)
            if !connectedSources.contains(source) {
                let connRef = UnsafeMutableRawPointer(bitPattern: UInt(source))
                if MIDIPortConnectSource(inputPort, source, connRef) == noErr {
                    connectedSources.insert(source)
                }
            }
        }

        let disconnected = connectedSources.subtracting(activeSet)
        for source in disconnected {
            MIDIPortDisconnectSource(inputPort, source)
            connectedSources.remove(source)
        }
    }

    fileprivate func getMIDISourceName(_ source: MIDIEndpointRef) -> String {
        var nameRef: Unmanaged<CFString>?
        if MIDIObjectGetStringProperty(source, kMIDIPropertyDisplayName, &nameRef) == noErr,
           let cf = nameRef?.takeRetainedValue() {
            return cf as String
        }
        nameRef = nil
        if MIDIObjectGetStringProperty(source, kMIDIPropertyName, &nameRef) == noErr,
           let cf = nameRef?.takeRetainedValue() {
            return cf as String
        }
        return "USB MIDI Keyboard"
    }

    fileprivate func handleMIDIPacketList(_ packetListPtr: UnsafePointer<MIDIPacketList>, deviceName: String) {
        let numPackets = Int(packetListPtr.pointee.numPackets)
        guard numPackets > 0 else { return }
        guard let packetOffset = MemoryLayout<MIDIPacketList>.offset(of: \MIDIPacketList.packet) else {
            return
        }

        let listRaw = UnsafeRawPointer(packetListPtr)
        var packetPtr = listRaw.advanced(by: packetOffset).assumingMemoryBound(to: MIDIPacket.self)

        midiLock.lock()
        defer { midiLock.unlock() }

        for pIndex in 0..<numPackets {
            let packet = packetPtr.pointee
            let length = Int(packet.length)

            if length > 0 {
                withUnsafeBytes(of: packet.data) { raw in
                    var i = 0
                    while i < length {
                        let byte = raw[i]

                        // Skip real-time MIDI clock / active sensing
                        if byte >= 0xF8 {
                            i += 1
                            continue
                        }

                        // Skip SysEx messages
                        if byte == 0xF0 {
                            while i < length && raw[i] != 0xF7 { i += 1 }
                            i += 1
                            continue
                        }

                        let status: UInt8
                        if (byte & 0x80) != 0 {
                            status = byte
                            if status < 0xF0 {
                                runningStatus = status
                            }
                            i += 1
                        } else {
                            status = runningStatus
                            if status == 0 {
                                i += 1
                                continue
                            }
                        }

                        let cmd = status & 0xF0
                        if cmd == 0x80 || cmd == 0x90 || cmd == 0xA0 || cmd == 0xB0 || cmd == 0xE0 {
                            guard i + 1 < length else { break }
                            let d1 = Int(raw[i])
                            let d2 = Int(raw[i + 1])
                            i += 2
                            sendMIDIToWeb(status: Int(status), d1: d1, d2: d2, deviceName: deviceName)
                        } else if cmd == 0xC0 || cmd == 0xD0 {
                            guard i < length else { break }
                            let d1 = Int(raw[i])
                            i += 1
                            sendMIDIToWeb(status: Int(status), d1: d1, d2: 0, deviceName: deviceName)
                        } else {
                            i += 1
                        }
                    }
                }
            }

            if pIndex + 1 < numPackets {
                packetPtr = UnsafePointer(MIDIPacketNext(packetPtr))
            }
        }
    }

    private func escapeJS(_ value: String) -> String {
        return value
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "\r", with: " ")
    }

    private func markNativeBridgeAvailable() {
        DispatchQueue.main.async { [weak self] in
            self?.findWebView()?.evaluateJavaScript(
                "window.JuzisoundNativeMidi = { isAvailable: true, platform: 'ios-coremidi' };",
                completionHandler: nil
            )
        }
    }

    private func sendMIDIToWeb(status: Int, d1: Int, d2: Int, deviceName: String) {
        let safeName = escapeJS(deviceName)
        let js = "window.onNativeMIDIReceived && window.onNativeMIDIReceived([\(status),\(d1),\(d2)],'\(safeName)');"
        DispatchQueue.main.async { [weak self] in
            self?.findWebView()?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    fileprivate func emitConnectedMIDIDevices() {
        let count = MIDIGetNumberOfSources()
        var jsonItems: [String] = []
        for i in 0..<count {
            let source = MIDIGetSource(i)
            guard source != 0 else { continue }
            let safeName = escapeJS(getMIDISourceName(source))
            jsonItems.append("{\"id\":\"src-\(source)\",\"name\":\"\(safeName)\",\"manufacturer\":\"CoreMIDI\"}")
        }
        let payload = jsonItems.joined(separator: ",")
        let js = "window.dispatchEvent(new CustomEvent('juzisound:midi-devices',{detail:{devices:[\(payload)]}}));"
        DispatchQueue.main.async { [weak self] in
            self?.findWebView()?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func stopCoreMIDI() {
        for source in connectedSources {
            MIDIPortDisconnectSource(inputPort, source)
        }
        connectedSources.removeAll()
        if inputPort != 0 {
            MIDIPortDispose(inputPort)
            inputPort = 0
        }
        if midiClient != 0 {
            MIDIClientDispose(midiClient)
            midiClient = 0
        }
        midiStarted = false
        if scriptHandlerRegistered {
            findWebView()?.configuration.userContentController.removeScriptMessageHandler(forName: "juzisoundMidi")
            scriptHandlerRegistered = false
        }
    }
}
