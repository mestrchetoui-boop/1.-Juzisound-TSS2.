import AVFoundation
import CoreMIDI
import Foundation
import WebKit

/// Native iOS CoreMIDI Bridge for Juzisound Total Solo Sampler 2 (Capacitor / WKWebView).
/// - Receives real-time USB-C / Lightning / Bluetooth MIDI messages via CoreMIDI with zero added buffering.
/// - Handles Running Status, Note On/Off, Velocity, 14-bit Pitch Bend, Control Change, and Program Change.
/// - Automatically reconnects whenever a MIDI keyboard is plugged in or powered on.
/// - Exposes a `webkit.messageHandlers.juzisoundMidi` handler so JS can request immediate reconnect/status.
@objc(MidiBridgePlugin)
public final class MidiBridgePlugin: NSObject, WKScriptMessageHandler {
    public static let messageHandlerName = "juzisoundMidi"

    private var midiClient = MIDIClientRef()
    private var inputPort = MIDIPortRef()
    private var connectedSources = Set<MIDIEndpointRef>()
    private var runningStatus: UInt8 = 0
    private var isStarted = false
    private weak var webView: WKWebView?

    public init(webView: WKWebView) {
        self.webView = webView
        super.init()
    }

    public func registerScriptHandler() {
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: Self.messageHandlerName)
        webView?.configuration.userContentController.add(self, name: Self.messageHandlerName)
    }

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if let body = message.body as? [String: Any], let action = body["action"] as? String {
            switch action {
            case "start", "reconnect":
                if !isStarted {
                    start()
                } else {
                    connectAllSources()
                    emitDeviceList()
                }
            case "status":
                emitDeviceList()
            default:
                break
            }
        }
    }

    public func start() {
        configureLowLatencyAudioSession()

        if !isStarted {
            let clientStatus = MIDIClientCreateWithBlock("JuzisoundTSS2" as CFString, &midiClient) { [weak self] notification in
                guard let self = self else { return }
                let msgId = notification.pointee.messageID
                if msgId == .msgSetupChanged || msgId == .msgObjectAdded || msgId == .msgObjectRemoved {
                    self.connectAllSources()
                    self.emitDeviceList()
                }
            }
            guard clientStatus == noErr else { return }

            let portStatus = MIDIInputPortCreateWithBlock(
                midiClient,
                "JuzisoundZeroLatencyInput" as CFString,
                &inputPort
            ) { [weak self] packetList, _ in
                self?.handlePacketList(packetList)
            }
            guard portStatus == noErr else { return }

            isStarted = true
        }

        // Allow Bluetooth/Network MIDI sessions if available
        MIDINetworkSession.default().isEnabled = true
        MIDINetworkSession.default().connectionPolicy = .anyone

        connectAllSources()
        emitDeviceList()
        markBridgeAvailable()
    }

    private func configureLowLatencyAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(
                .playback,
                mode: .default,
                options: [.mixWithOthers]
            )
            // ~5ms ultra-low hardware IO buffer for live organ/synth solo playing
            try session.setPreferredIOBufferDuration(0.005)
            try session.setPreferredSampleRate(48000.0)
            try session.setActive(true)
        } catch {
            // Keep running even if OS rejects preferred buffer duration
        }
    }

    private func connectAllSources() {
        let count = MIDIGetNumberOfSources()
        var current = Set<MIDIEndpointRef>()

        for i in 0..<count {
            let source = MIDIGetSource(i)
            guard source != 0 else { continue }
            current.insert(source)
            if !connectedSources.contains(source) {
                let err = MIDIPortConnectSource(inputPort, source, nil)
                if err == noErr {
                    connectedSources.insert(source)
                }
            }
        }

        // Prune unplugged sources so plugging them back in reconnects cleanly
        let removed = connectedSources.subtracting(current)
        for source in removed {
            MIDIPortDisconnectSource(inputPort, source)
            connectedSources.remove(source)
        }
    }

    private func handlePacketList(_ packetList: UnsafePointer<MIDIPacketList>) {
        var packetPtr = UnsafeMutablePointer<MIDIPacket>(mutating: &UnsafeMutablePointer(mutating: packetList).pointee.packet)
        let numPackets = Int(packetList.pointee.numPackets)

        for pIndex in 0..<numPackets {
            let packet = packetPtr.pointee
            let length = Int(packet.length)
            if length > 0 {
                withUnsafeBytes(of: packet.data) { raw in
                    var i = 0
                    while i < length {
                        let byte = raw[i]

                        // Real-time system messages (clock/active sensing) can appear anywhere
                        if byte >= 0xF8 {
                            i += 1
                            continue
                        }

                        // Skip SysEx blocks safely
                        if byte == 0xF0 {
                            while i < length && raw[i] != 0xF7 { i += 1 }
                            i += 1
                            continue
                        }

                        var status: UInt8
                        if (byte & 0x80) != 0 {
                            status = byte
                            if status < 0xF0 {
                                runningStatus = status
                            }
                            i += 1
                        } else {
                            // MIDI Running Status support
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
                            pushToJs(status: Int(status), d1: d1, d2: d2)
                        } else if cmd == 0xC0 || cmd == 0xD0 {
                            guard i < length else { break }
                            let d1 = Int(raw[i])
                            i += 1
                            pushToJs(status: Int(status), d1: d1, d2: 0)
                        } else {
                            i += 1
                        }
                    }
                }
            }

            if pIndex + 1 < numPackets {
                packetPtr = MIDIPacketNext(packetPtr)
            }
        }
    }

    private func markBridgeAvailable() {
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(
                "window.JuzisoundNativeMidi = { isAvailable: true, platform: 'ios-coremidi' };",
                completionHandler: nil
            )
        }
    }

    private func pushToJs(status: Int, d1: Int, d2: Int) {
        let js = "window.__juzisoundPushMidi && window.__juzisoundPushMidi(\(status),\(d1),\(d2));"
        if Thread.isMainThread {
            webView?.evaluateJavaScript(js, completionHandler: nil)
        } else {
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    private func emitDeviceList() {
        let count = MIDIGetNumberOfSources()
        var jsonItems: [String] = []
        for i in 0..<count {
            let source = MIDIGetSource(i)
            guard source != 0 else { continue }
            var nameRef: Unmanaged<CFString>?
            MIDIObjectGetStringProperty(source, kMIDIPropertyDisplayName, &nameRef)
            if nameRef == nil {
                MIDIObjectGetStringProperty(source, kMIDIPropertyName, &nameRef)
            }
            let rawName = (nameRef?.takeRetainedValue() as String?) ?? "USB MIDI Keyboard"
            let escaped = rawName
                .replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "\"", with: "\\\"")
            jsonItems.append("{\"id\":\"src-\(source)\",\"name\":\"\(escaped)\",\"manufacturer\":\"CoreMIDI\"}")
        }
        let payload = jsonItems.joined(separator: ",")
        let js = "window.dispatchEvent(new CustomEvent('juzisound:midi-devices',{detail:{devices:[\(payload)]}}));"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    public func stop() {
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
        isStarted = false
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: Self.messageHandlerName)
    }

    deinit {
        stop()
    }
}
