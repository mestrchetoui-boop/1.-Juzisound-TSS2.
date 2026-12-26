import type { KorgParsedSample } from '../types/sampler';

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    if (offset + i >= view.byteLength) break;
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

/**
 * Real binary RIFF/WAVE parser supporting:
 * - PCM 8-bit, 16-bit LE, 24-bit LE, 32-bit LE, and IEEE 32-bit Float
 * - `smpl` chunk extraction for exact hardware loopStart, loopEnd, and midiUnityNote (rootKey)
 * - `LIST`/`INFO`/`INAM` sample name
 */
export function parseWavBuffer(buffer: ArrayBuffer, fallbackName: string): KorgParsedSample {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44) {
    throw new Error(`ملف WAV قصير جداً: ${fallbackName}`);
  }

  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error(`ترويسة WAV غير صالحة في الملف: ${fallbackName}`);
  }

  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;
  let rootKey: number | undefined;
  let loopEnabled = false;
  let loopStart = 0;
  let loopEnd = 0;
  let embeddedName = '';

  let ptr = 12;
  while (ptr + 8 <= buffer.byteLength) {
    const chunkId = readAscii(view, ptr, 4);
    const chunkSize = view.getUint32(ptr + 4, true);
    const chunkDataStart = ptr + 8;

    if (chunkDataStart > buffer.byteLength) break;

    if (chunkId === 'fmt ' && chunkSize >= 16) {
      audioFormat = view.getUint16(chunkDataStart, true);
      numChannels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
      if (audioFormat === 0xfffe && chunkSize >= 40) {
        // WAVE_FORMAT_EXTENSIBLE SubFormat GUID first 2 bytes
        audioFormat = view.getUint16(chunkDataStart + 24, true);
      }
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, buffer.byteLength - chunkDataStart);
    } else if (chunkId === 'smpl' && chunkSize >= 36) {
      const unityNote = view.getUint32(chunkDataStart + 12, true);
      if (unityNote >= 0 && unityNote <= 127) {
        rootKey = unityNote;
      }
      const numLoops = view.getUint32(chunkDataStart + 28, true);
      if (numLoops > 0 && chunkSize >= 60) {
        // First sample loop at +36
        const lStart = view.getUint32(chunkDataStart + 36 + 8, true);
        const lEnd = view.getUint32(chunkDataStart + 36 + 12, true);
        if (lEnd > lStart) {
          loopEnabled = true;
          loopStart = lStart;
          loopEnd = lEnd;
        }
      }
    } else if (chunkId === 'LIST' && chunkSize >= 12) {
      const listType = readAscii(view, chunkDataStart, 4);
      if (listType === 'INFO') {
        let sub = chunkDataStart + 4;
        const listEnd = Math.min(chunkDataStart + chunkSize, buffer.byteLength);
        while (sub + 8 <= listEnd) {
          const subId = readAscii(view, sub, 4);
          const subLen = view.getUint32(sub + 4, true);
          if (subId === 'INAM' && sub + 8 + subLen <= listEnd) {
            embeddedName = readAscii(view, sub + 8, subLen).replace(/\0+$/, '').trim();
          }
          sub += 8 + subLen + (subLen % 2);
        }
      }
    }

    ptr = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) {
    throw new Error(`لم يتم العثور على بيانات PCM داخل ملف WAV: ${fallbackName}`);
  }

  const channels: 1 | 2 = numChannels >= 2 ? 2 : 1;
  const bytesPerSample = Math.max(1, bitsPerSample >> 3);
  const frameStride = numChannels * bytesPerSample;
  const numFrames = Math.floor(dataSize / frameStride);

  if (numFrames <= 0) {
    throw new Error(`ملف WAV فارغ من العينات الصوتية: ${fallbackName}`);
  }

  const pcmFloat32 = new Float32Array(numFrames * channels);

  if (audioFormat === 3 && bitsPerSample === 32) {
    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < channels; c++) {
        const off = dataOffset + f * frameStride + c * 4;
        pcmFloat32[f * channels + c] = Math.max(-1, Math.min(1, view.getFloat32(off, true)));
      }
    }
  } else if (audioFormat === 1 && bitsPerSample === 16) {
    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < channels; c++) {
        const off = dataOffset + f * frameStride + c * 2;
        pcmFloat32[f * channels + c] = view.getInt16(off, true) / 32768;
      }
    }
  } else if (audioFormat === 1 && bitsPerSample === 24) {
    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < channels; c++) {
        const off = dataOffset + f * frameStride + c * 3;
        let val =
          view.getUint8(off) |
          (view.getUint8(off + 1) << 8) |
          (view.getUint8(off + 2) << 16);
        if (val & 0x800000) val -= 0x1000000;
        pcmFloat32[f * channels + c] = val / 8388608;
      }
    }
  } else if (audioFormat === 1 && bitsPerSample === 32) {
    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < channels; c++) {
        const off = dataOffset + f * frameStride + c * 4;
        pcmFloat32[f * channels + c] = view.getInt32(off, true) / 2147483648;
      }
    }
  } else if (audioFormat === 1 && bitsPerSample === 8) {
    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < channels; c++) {
        const off = dataOffset + f * frameStride + c;
        pcmFloat32[f * channels + c] = (view.getUint8(off) - 128) / 128;
      }
    }
  } else {
    throw new Error(`ترميز WAV غير مدعوم مباشرة (format=${audioFormat}, bits=${bitsPerSample}).`);
  }

  // Clamp loop bounds strictly inside numFrames
  if (loopEnabled) {
    loopStart = Math.max(0, Math.min(loopStart, numFrames - 2));
    loopEnd = Math.max(loopStart + 1, Math.min(loopEnd, numFrames - 1));
    if (loopEnd <= loopStart) loopEnabled = false;
  }

  return {
    name: embeddedName || fallbackName.replace(/\.wav$/i, ''),
    sampleRate,
    channels,
    bitDepth: (bitsPerSample === 8 || bitsPerSample === 24 || bitsPerSample === 32 ? bitsPerSample : 16),
    endianness: 'le',
    startFrame: 0,
    loopStart,
    loopEnd,
    loopEnabled,
    numFrames,
    pcmFloat32,
    rootKey,
  };
}
