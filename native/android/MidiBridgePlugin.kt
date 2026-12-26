package com.juzisound.tss2

import android.content.Context
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiManager
import android.media.midi.MidiOutputPort
import android.media.midi.MidiReceiver
import android.os.Handler
import android.os.Looper
import android.webkit.WebView

/**
 * Native Android USB-MIDI Bridge for Juzisound Total Solo Sampler 2 (Capacitor WebView).
 * Opens connected hardware MIDI keyboards via android.media.midi.MidiManager and forwards
 * raw MIDI Note/CC/PitchBend/ProgramChange bytes directly into window.__juzisoundPushMidi().
 */
class MidiBridgePlugin(private val context: Context, private val webView: WebView) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val midiManager = context.getSystemService(Context.MIDI_SERVICE) as? MidiManager
    private val openDevices = mutableListOf<MidiDevice>()
    private val openPorts = mutableListOf<MidiOutputPort>()

    fun start() {
        val manager = midiManager ?: return
        manager.registerDeviceCallback(object : MidiManager.DeviceCallback() {
            override fun onDeviceAdded(device: MidiDeviceInfo) {
                connectDevice(device)
                emitDeviceList()
            }

            override fun onDeviceRemoved(device: MidiDeviceInfo) {
                emitDeviceList()
            }
        }, mainHandler)

        manager.devices.forEach { connectDevice(it) }
        emitDeviceList()
    }

    private fun connectDevice(info: MidiDeviceInfo) {
        if (info.outputPortCount <= 0) return
        midiManager?.openDevice(info, { device ->
            if (device == null) return@openDevice
            openDevices.add(device)
            for (portIndex in 0 until info.outputPortCount) {
                val port = device.openOutputPort(portIndex) ?: continue
                openPorts.add(port)
                port.connect(object : MidiReceiver() {
                    override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
                        var i = offset
                        val end = offset + count
                        while (i < end) {
                            val status = msg[i].toInt() and 0xFF
                            if (status >= 0xF8) {
                                i += 1
                                continue
                            }
                            val cmd = status and 0xF0
                            val d1 = if (i + 1 < end) msg[i + 1].toInt() and 0xFF else 0
                            val d2 = if (i + 2 < end) msg[i + 2].toInt() and 0xFF else 0
                            when (cmd) {
                                0x80, 0x90, 0xA0, 0xB0, 0xE0 -> {
                                    pushToJs(status, d1, d2)
                                    i += 3
                                }
                                0xC0, 0xD0 -> {
                                    pushToJs(status, d1, 0)
                                    i += 2
                                }
                                else -> i += 1
                            }
                        }
                    }
                })
            }
            emitDeviceList()
        }, mainHandler)
    }

    private fun pushToJs(status: Int, d1: Int, d2: Int) {
        mainHandler.post {
            webView.evaluateJavascript(
                "window.__juzisoundPushMidi && window.__juzisoundPushMidi($status,$d1,$d2);",
                null
            )
        }
    }

    private fun emitDeviceList() {
        val manager = midiManager ?: return
        val items = manager.devices
            .filter { it.outputPortCount > 0 }
            .joinToString(",") { info ->
                val name = (info.properties.getString(MidiDeviceInfo.PROPERTY_NAME) ?: "USB MIDI")
                    .replace("\"", "\\\"")
                val mfr = (info.properties.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER) ?: "")
                    .replace("\"", "\\\"")
                "{\"id\":\"${info.id}\",\"name\":\"$name\",\"manufacturer\":\"$mfr\"}"
            }
        mainHandler.post {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('juzisound:midi-devices',{detail:{devices:[$items]}}));",
                null
            )
        }
    }

    fun stop() {
        openPorts.forEach { runCatching { it.close() } }
        openDevices.forEach { runCatching { it.close() } }
        openPorts.clear()
        openDevices.clear()
    }
}
