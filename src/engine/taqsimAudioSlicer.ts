import type { TaqsimAudioSlice, TaqsimPackRecord } from './taqsimSliceDB';

export interface YinPitchResult {
  hz: number;
  confidence: number;
  rms: number;
}

/**
 * Lightweight pure TypeScript YIN pitch detector.
 * Used solely to measure the real fundamental frequency of:
 *   1) each original audio slice, and
 *   2) the live singer's voice for automatic pitch matching.
 */
export function detectPitchYin(
  frame: Float32Array,
  sampleRate: number,
  minHz = 75,
  maxHz = 1200,
  yinThreshold = 0.16
): YinPitchResult {
  const n = frame.length;
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const s = frame[i];
    energy += s * s;
  }
  const rms = Math.sqrt(energy / n);
  if (rms < 0.006) {
    return { hz: 0, confidence: 0, rms };
  }

  const maxLag = Math.min(Math.floor(n / 2), Math.floor(sampleRate / minHz));
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  if (minLag >= maxLag) {
    return { hz: 0, confidence: 0, rms };
  }

  const cmnd = new Float32Array(maxLag + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  const halfN = Math.min(n - maxLag, Math.floor(n / 2));

  for (let tau = 1; tau <= maxLag; tau++) {
    let diff = 0;
    for (let i = 0; i < halfN; i++) {
      const delta = frame[i] - frame[i + tau];
      diff += delta * delta;
    }
    runningSum += diff;
    cmnd[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
  }

  let bestTau = -1;
  let minVal = 1;
  let minTau = minLag;
  for (let tau = minLag; tau < maxLag; tau++) {
    const v = cmnd[tau];
    if (v < minVal) {
      minVal = v;
      minTau = tau;
    }
    if (v < yinThreshold) {
      while (tau + 1 < maxLag && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    if (minVal < 0.32) bestTau = minTau;
    else return { hz: 0, confidence: 0, rms };
  }

  // Parabolic interpolation for sub-sample frequency precision
  let refinedTau = bestTau;
  if (bestTau > 0 && bestTau < maxLag - 1) {
    const s0 = cmnd[bestTau - 1];
    const s1 = cmnd[bestTau];
    const s2 = cmnd[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-6) {
      refinedTau = bestTau + (s2 - s0) / denom;
    }
  }

  const hz = sampleRate / refinedTau;
  if (!Number.isFinite(hz) || hz < minHz || hz > maxHz) {
    return { hz: 0, confidence: 0, rms };
  }

  return {
    hz,
    confidence: Math.max(0, Math.min(1, 1 - cmnd[bestTau])),
    rms,
  };
}

export function hzToMidi(hz: number): number {
  if (!Number.isFinite(hz) || hz <= 0) return 62;
  return Math.max(24, Math.min(96, Math.round(69 + 12 * Math.log2(hz / 440))));
}

/**
 * Downsamples an AudioBuffer to mono ~22,050 Hz (preserving full acoustic warmth
 * of Ney/Violin/Oud/Saz while keeping IndexedDB packs fast and compact).
 */
function mixdownToMono(
  buffer: AudioBuffer,
  maxDurationSec = 120
): { samples: Float32Array; sampleRate: number } {
  const targetSr = buffer.sampleRate > 28000 ? 22050 : buffer.sampleRate;
  const step = buffer.sampleRate / targetSr;
  const maxFrames = Math.min(buffer.length, Math.floor(buffer.sampleRate * maxDurationSec));
  const outLen = Math.max(1, Math.floor(maxFrames / step));
  const out = new Float32Array(outLen);
  const channels = buffer.numberOfChannels;

  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(maxFrames - 1, Math.floor(i * step));
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      sum += buffer.getChannelData(ch)[srcIdx];
    }
    out[i] = sum / channels;
  }

  return { samples: out, sampleRate: targetSr };
}

/**
 * Estimates the dominant fundamental pitch (Hz) of a real audio slice
 * using a weighted median of high-confidence YIN frames.
 */
function measureSliceDominantHz(samples: Float32Array, sampleRate: number): number {
  const frameSize = sampleRate >= 20000 ? 2048 : 1024;
  if (samples.length < frameSize) return 293.66; // D4 fallback

  const hop = Math.max(frameSize, Math.floor(samples.length / 26));
  const buf = new Float32Array(frameSize);
  const readings: { hz: number; weight: number }[] = [];

  for (let start = 0; start + frameSize <= samples.length; start += hop) {
    buf.set(samples.subarray(start, start + frameSize));
    const res = detectPitchYin(buf, sampleRate, 75, 1100, 0.16);
    if (res.hz > 0 && res.confidence >= 0.58) {
      // Slightly emphasize later frames (resting note / قرار)
      const posWeight = 0.7 + (start / Math.max(1, samples.length)) * 0.9;
      readings.push({ hz: res.hz, weight: res.rms * res.confidence * posWeight });
    }
  }

  if (readings.length === 0) return 293.66; // D4 fallback

  // Weighted median gives a rock-solid, octave-error-resistant tonic pitch
  readings.sort((a, b) => a.hz - b.hz);
  const totalW = readings.reduce((s, r) => s + r.weight, 0);
  let acc = 0;
  for (const r of readings) {
    acc += r.weight;
    if (acc >= totalW * 0.5) {
      return Number(r.hz.toFixed(2));
    }
  }
  return Number(readings[Math.floor(readings.length / 2)].hz.toFixed(2));
}

/**
 * Measures the dominant pitch (Hz) within a specific time window of a stored PCM16 track.
 * Lets the engine match the singer's exact vocal pitch against the upcoming phrase at cursorSec.
 */
export function measureWindowDominantHz(
  pcm16: ArrayBuffer,
  sampleRate: number,
  startSec: number,
  windowSec = 6,
  fallbackHz = 293.66
): number {
  const pcm = new Int16Array(pcm16);
  const startIdx = Math.max(0, Math.min(pcm.length - 1, Math.floor(startSec * sampleRate)));
  const len = Math.min(pcm.length - startIdx, Math.floor(windowSec * sampleRate));
  const frameSize = sampleRate >= 20000 ? 2048 : 1024;
  if (len < frameSize) return fallbackHz;

  const hop = Math.max(frameSize, Math.floor(len / 14));
  const buf = new Float32Array(frameSize);
  const readings: { hz: number; weight: number }[] = [];

  for (let off = 0; off + frameSize <= len; off += hop) {
    for (let i = 0; i < frameSize; i++) {
      buf[i] = pcm[startIdx + off + i] / 32768;
    }
    const res = detectPitchYin(buf, sampleRate, 75, 1100, 0.16);
    if (res.hz > 0 && res.confidence >= 0.56) {
      readings.push({ hz: res.hz, weight: res.rms * res.confidence });
    }
  }

  if (readings.length === 0) return fallbackHz;
  readings.sort((a, b) => a.hz - b.hz);
  const totalW = readings.reduce((s, r) => s + r.weight, 0);
  let acc = 0;
  for (const r of readings) {
    acc += r.weight;
    if (acc >= totalW * 0.5) return Number(r.hz.toFixed(2));
  }
  return Number(readings[Math.floor(readings.length / 2)].hz.toFixed(2));
}

export interface TaqsimExpressivePhrase {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  dominantHz: number;
  dominantMidi: number;
  /** Melodic movement score (higher = richer ascents, descents, ornaments & vibrato) */
  movementScore: number;
  /** Pitch span covered inside this phrase in semitones */
  pitchRangeSemitones: number;
}

/**
 * Extracts multiple expressive, moving melodic phrases (4–8 seconds each) from a single
 * continuous full audio track. Heavily favors energetic phrases with ascending/descending
 * runs, ornaments, and vibrato while rejecting silent tails or static single hits.
 */
export function extractExpressivePhrasesFromPcm(
  pcm16: ArrayBuffer,
  sampleRate: number,
  maxPhrases = 8
): TaqsimExpressivePhrase[] {
  const pcm = new Int16Array(pcm16);
  const totalSec = pcm.length / sampleRate;
  if (totalSec <= 0.5) return [];

  // Very short audio clip fallback: return the entire clip as one expressive phrase
  if (totalSec <= 8.2) {
    const domHz = measureWindowDominantHz(pcm16, sampleRate, 0, totalSec, 293.66);
    return [
      {
        id: `phr_0`,
        index: 0,
        startSec: 0,
        endSec: Number(totalSec.toFixed(2)),
        durationSec: Number(totalSec.toFixed(2)),
        dominantHz: domHz,
        dominantMidi: hzToMidi(domHz),
        movementScore: 1,
        pitchRangeSemitones: 0,
      },
    ];
  }

  // Step 1: Fast pitch + RMS profile sampled every 200ms across the entire track
  const hopSec = 0.2;
  const hopSamples = Math.max(1, Math.floor(sampleRate * hopSec));
  const frameSize = sampleRate >= 20000 ? 2048 : 1024;
  const numSteps = Math.max(1, Math.floor((pcm.length - frameSize) / hopSamples));
  const rmsArr = new Float32Array(numSteps);
  const midiArr = new Float32Array(numSteps); // 0 = unvoiced
  const hzArr = new Float32Array(numSteps);
  const confArr = new Float32Array(numSteps);
  const buf = new Float32Array(frameSize);
  let peakRms = 0;

  for (let i = 0; i < numSteps; i++) {
    const off = i * hopSamples;
    for (let j = 0; j < frameSize; j++) {
      buf[j] = pcm[off + j] / 32768;
    }
    const res = detectPitchYin(buf, sampleRate, 75, 1100, 0.16);
    rmsArr[i] = res.rms;
    if (res.rms > peakRms) peakRms = res.rms;
    if (res.hz > 0 && res.confidence >= 0.54 && res.rms >= 0.01) {
      hzArr[i] = res.hz;
      midiArr[i] = 69 + 12 * Math.log2(res.hz / 440);
      confArr[i] = res.confidence;
    }
  }

  const energyFloor = Math.max(0.012, peakRms * 0.18);

  // Step 2: Score candidate moving phrases (try 6.0s target, also allow 4.5s–7.5s aligned to breath dips)
  interface Candidate {
    startStep: number;
    endStep: number;
    score: number;
    rangeSt: number;
  }

  const candidates: Candidate[] = [];
  const winLengthsSec = totalSec >= 24 ? [6.0, 4.8, 7.2] : [Math.min(6.0, totalSec * 0.42), 4.2];
  const strideSteps = Math.max(2, Math.floor(1.0 / hopSec)); // 1s stride

  for (const wSec of winLengthsSec) {
    const wSteps = Math.max(10, Math.floor(wSec / hopSec));
    if (wSteps >= numSteps) continue;

    for (let s = 0; s + wSteps <= numSteps; s += strideSteps) {
      const e = s + wSteps;
      let rmsSum = 0;
      let voicedCount = 0;
      let midiSum = 0;
      let minM = 999;
      let maxM = -999;
      let prevM = 0;
      let totalTravel = 0;
      const voicedMidis: number[] = [];

      for (let i = s; i < e; i++) {
        rmsSum += rmsArr[i];
        const m = midiArr[i];
        if (m > 0 && rmsArr[i] >= energyFloor) {
          voicedCount++;
          midiSum += m;
          voicedMidis.push(m);
          if (m < minM) minM = m;
          if (m > maxM) maxM = m;
          if (prevM > 0) {
            const diff = Math.abs(m - prevM);
            // Ignore obvious octave glitches (> 10 semitones in 200ms)
            if (diff <= 10) totalTravel += diff;
          }
          prevM = m;
        }
      }

      const avgRms = rmsSum / wSteps;
      const voicedRatio = voicedCount / wSteps;
      if (avgRms < energyFloor * 0.85 || voicedCount < 5 || voicedRatio < 0.25) continue;

      const meanM = midiSum / voicedCount;
      let varSum = 0;
      for (const m of voicedMidis) {
        const d = m - meanM;
        varSum += d * d;
      }
      const stdSt = Math.sqrt(varSum / voicedCount);
      const rangeSt = maxM > minM ? Math.min(18, maxM - minM) : 0;

      // Strongly reward moving melodic phrases with ornaments & dynamic contour (never a flat single note!)
      const score =
        stdSt * 2.6 +
        totalTravel * 0.22 +
        rangeSt * 0.35 +
        voicedRatio * 2.8 +
        (avgRms / Math.max(0.01, peakRms)) * 1.8;

      candidates.push({ startStep: s, endStep: e, score, rangeSt });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Step 3: Greedily pick diverse, expressive phrases spread across the performance
  const chosen: Candidate[] = [];
  const minGapSec = totalSec >= 26 ? 3.2 : 1.6;
  const minGapSteps = Math.floor(minGapSec / hopSec);

  for (const c of candidates) {
    if (chosen.length >= maxPhrases) break;
    const overlaps = chosen.some(
      (k) => !(c.endStep + minGapSteps <= k.startStep || c.startStep >= k.endStep + minGapSteps)
    );
    if (!overlaps) chosen.push(c);
  }

  // Fallback if track was too uniform for strict gap filtering
  if (chosen.length === 0) {
    const segDur = Math.max(4.0, Math.min(6.5, totalSec / Math.min(4, Math.max(1, Math.floor(totalSec / 4.5)))));
    const segSteps = Math.min(numSteps, Math.floor(segDur / hopSec));
    for (let s = 0; s + segSteps <= numSteps && chosen.length < maxPhrases; s += segSteps) {
      chosen.push({ startStep: s, endStep: s + segSteps, score: 1, rangeSt: 0 });
    }
  }

  // Convert step boundaries to seconds, nudge edges gently to local quiet dips for smooth phrasing
  const phrases: TaqsimExpressivePhrase[] = [];
  const ordered = chosen.sort((a, b) => a.startStep - b.startStep);

  for (let idx = 0; idx < ordered.length; idx++) {
    const c = ordered[idx];
    let sStep = c.startStep;
    let eStep = c.endStep;

    // Gentle local snap (±3 steps = ±0.6s) to cleanest breath dip
    const searchSMin = Math.max(0, sStep - 3);
    const searchSMax = Math.min(eStep - 12, sStep + 3);
    let bestS = sStep;
    let bestSRms = rmsArr[sStep];
    for (let i = searchSMin; i <= searchSMax; i++) {
      if (rmsArr[i] < bestSRms) {
        bestSRms = rmsArr[i];
        bestS = i;
      }
    }
    sStep = bestS;

    const searchEMin = Math.max(sStep + 18, eStep - 3);
    const searchEMax = Math.min(numSteps - 1, eStep + 3);
    let bestE = eStep;
    let bestERms = rmsArr[Math.min(numSteps - 1, eStep)];
    for (let i = searchEMin; i <= searchEMax; i++) {
      if (rmsArr[i] < bestERms) {
        bestERms = rmsArr[i];
        bestE = i;
      }
    }
    eStep = bestE;

    const startSec = Number((sStep * hopSec).toFixed(2));
    const endSec = Number(Math.min(totalSec, Math.max(startSec + 3.8, eStep * hopSec)).toFixed(2));
    const durationSec = Number((endSec - startSec).toFixed(2));

    // Weighted median pitch inside this phrase (focus on resting/strongest notes)
    const readings: { hz: number; w: number }[] = [];
    for (let i = sStep; i <= Math.min(numSteps - 1, eStep); i++) {
      if (hzArr[i] > 0 && confArr[i] >= 0.56) {
        const posW = 0.75 + ((i - sStep) / Math.max(1, eStep - sStep)) * 0.7;
        readings.push({ hz: hzArr[i], w: rmsArr[i] * confArr[i] * posW });
      }
    }
    let dominantHz = measureWindowDominantHz(pcm16, sampleRate, startSec, durationSec, 293.66);
    if (readings.length > 0) {
      readings.sort((a, b) => a.hz - b.hz);
      const totW = readings.reduce((sum, r) => sum + r.w, 0);
      let acc = 0;
      for (const r of readings) {
        acc += r.w;
        if (acc >= totW * 0.5) {
          dominantHz = Number(r.hz.toFixed(2));
          break;
        }
      }
    }

    phrases.push({
      id: `phr_${idx}_${Math.round(startSec * 10)}`,
      index: idx,
      startSec,
      endSec,
      durationSec,
      dominantHz,
      dominantMidi: hzToMidi(dominantHz),
      movementScore: Number(c.score.toFixed(2)),
      pitchRangeSemitones: Number(c.rangeSt.toFixed(1)),
    });
  }

  return phrases;
}

export interface ClonedTimbreSamplerData {
  baseHz: number;
  baseMidi: number;
  startSec: number;
  durationSec: number;
  qualityPct: number;
  loopedSamples: Float32Array;
  sampleRate: number;
}

/**
 * Finds nearest upward zero-crossing index around `targetIdx` within `±radius` samples
 * so the cloned sampler loop has zero phase clicks.
 */
function findNearestZeroCrossing(
  samples: Float32Array,
  targetIdx: number,
  radius: number
): number {
  const start = Math.max(1, targetIdx - radius);
  const end = Math.min(samples.length - 2, targetIdx + radius);
  let bestIdx = Math.max(1, Math.min(samples.length - 2, targetIdx));
  let bestDist = radius + 1;
  for (let i = start; i <= end; i++) {
    if (samples[i - 1] <= 0 && samples[i] > 0) {
      const d = Math.abs(i - targetIdx);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

/**
 * Scans the musician's REAL original full audio track to extract the single purest,
 * cleanest sustained note (high YIN confidence, steady RMS, ultra-low pitch jitter),
 * then builds a seamless equal-power crossfaded looped buffer ready to play ANY new
 * note or quarter-tone in the musician's exact authentic instrument timbre!
 */
export function extractSustainedCleanNoteSampler(
  pcm16: ArrayBuffer,
  sampleRate: number
): ClonedTimbreSamplerData {
  const pcm = new Int16Array(pcm16);
  const totalSec = pcm.length / sampleRate;
  const full = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    full[i] = pcm[i] / 32768;
  }

  // Fallback for ultra-short clip
  if (totalSec < 0.7 || full.length < 4096) {
    const domHz = measureWindowDominantHz(pcm16, sampleRate, 0, Math.max(0.2, totalSec), 293.66);
    return {
      baseHz: domHz,
      baseMidi: hzToMidi(domHz),
      startSec: 0,
      durationSec: Number(totalSec.toFixed(2)),
      qualityPct: 60,
      loopedSamples: full,
      sampleRate,
    };
  }

  // Analyze every 60ms across the track for pure sustained single-note stability
  const hopSec = 0.06;
  const hopSamples = Math.max(1, Math.floor(sampleRate * hopSec));
  const frameSize = sampleRate >= 20000 ? 2048 : 1024;
  const numSteps = Math.max(1, Math.floor((full.length - frameSize) / hopSamples));
  const rmsArr = new Float32Array(numSteps);
  const hzArr = new Float32Array(numSteps);
  const midiArr = new Float32Array(numSteps);
  const confArr = new Float32Array(numSteps);
  const frameBuf = new Float32Array(frameSize);
  let peakRms = 0;

  for (let i = 0; i < numSteps; i++) {
    const off = i * hopSamples;
    frameBuf.set(full.subarray(off, off + frameSize));
    const res = detectPitchYin(frameBuf, sampleRate, 110, 980, 0.14);
    rmsArr[i] = res.rms;
    if (res.rms > peakRms) peakRms = res.rms;
    if (res.hz > 0 && res.confidence >= 0.65 && res.rms >= 0.014) {
      hzArr[i] = res.hz;
      midiArr[i] = 69 + 12 * Math.log2(res.hz / 440);
      confArr[i] = res.confidence;
    }
  }

  const rmsMin = Math.max(0.016, peakRms * 0.28);
  let bestScore = -1;
  let bestStartStep = 0;
  let bestEndStep = Math.min(numSteps - 1, Math.floor(0.65 / hopSec));
  let bestHz = 293.66;
  let bestConf = 0.7;

  // Test 0.55s and 0.85s sustained windows
  for (const wSec of [0.85, 0.58]) {
    const wSteps = Math.max(6, Math.floor(wSec / hopSec));
    if (wSteps >= numSteps) continue;

    for (let s = 0; s + wSteps <= numSteps; s++) {
      let voiced = 0;
      let confSum = 0;
      let rmsSum = 0;
      let midiSum = 0;
      const midis: number[] = [];
      const hzs: number[] = [];

      for (let i = s; i < s + wSteps; i++) {
        rmsSum += rmsArr[i];
        if (midiArr[i] > 0 && rmsArr[i] >= rmsMin) {
          voiced++;
          confSum += confArr[i];
          midiSum += midiArr[i];
          midis.push(midiArr[i]);
          hzs.push(hzArr[i]);
        }
      }

      if (voiced < Math.floor(wSteps * 0.85)) continue;

      const avgRms = rmsSum / wSteps;
      const avgConf = confSum / voiced;
      const meanM = midiSum / voiced;

      let pitchVar = 0;
      for (const m of midis) {
        const d = m - meanM;
        pitchVar += d * d;
      }
      const pitchStdSt = Math.sqrt(pitchVar / voiced);
      // Reject unstable glides/runs (we want a clean sustained single note!)
      if (pitchStdSt > 0.65) continue;

      let rmsVar = 0;
      for (let i = s; i < s + wSteps; i++) {
        const d = rmsArr[i] - avgRms;
        rmsVar += d * d;
      }
      const rmsCv = Math.sqrt(rmsVar / wSteps) / Math.max(0.001, avgRms);

      // Prefer clear mid-range fundamentals (190–560 Hz) so shifting up/down stays silky!
      hzs.sort((a, b) => a - b);
      const medHz = hzs[Math.floor(hzs.length / 2)];
      const rangeBonus = medHz >= 180 && medHz <= 560 ? 1.4 : 0.7;

      const score =
        avgConf * 4.5 +
        (avgRms / Math.max(0.01, peakRms)) * 2.0 +
        (1 / (1 + pitchStdSt * 6.5)) * 4.0 +
        (1 / (1 + rmsCv * 3.0)) * 2.0 +
        (wSec > 0.7 ? 0.6 : 0) +
        rangeBonus;

      if (score > bestScore) {
        bestScore = score;
        bestStartStep = s;
        bestEndStep = s + wSteps;
        bestHz = medHz;
        bestConf = avgConf;
      }
    }
  }

  // Extract raw sustained segment snapped gently to matching upward zero-crossings
  const periodSamples = Math.max(16, Math.round(sampleRate / Math.max(80, bestHz)));
  const rawStart = Math.min(full.length - 2048, bestStartStep * hopSamples);
  const rawEnd = Math.max(rawStart + 2048, Math.min(full.length - 1, bestEndStep * hopSamples));
  const zStart = findNearestZeroCrossing(full, rawStart, Math.min(periodSamples * 2, 1000));
  const zEnd = findNearestZeroCrossing(full, rawEnd, Math.min(periodSamples * 2, 1000));
  const segLen = Math.max(periodSamples * 4, zEnd - zStart);
  const seg = full.slice(zStart, Math.min(full.length, zStart + segLen));

  // Build seamless equal-power crossfade loop (tail overlaps head smoothly for zero click/seam!)
  const xfLen = Math.min(Math.floor(sampleRate * 0.14), Math.floor(seg.length * 0.28));
  const outLen = Math.max(periodSamples * 2, seg.length - xfLen);
  const looped = new Float32Array(outLen);

  // Copy core body
  for (let i = 0; i < outLen; i++) {
    looped[i] = seg[i];
  }
  // Equal-power blend: start smoothly receives faded tail so loop wrap from end -> 0 is invisible
  for (let i = 0; i < xfLen; i++) {
    const t = i / Math.max(1, xfLen - 1);
    const fadeInHead = Math.sin(t * Math.PI * 0.5);
    const fadeOutTail = Math.cos(t * Math.PI * 0.5);
    looped[i] = seg[i] * fadeInHead + seg[outLen + i] * fadeOutTail;
  }

  // Remove any tiny DC offset & normalize cleanly to 0.90 peak
  let sum = 0;
  for (let i = 0; i < outLen; i++) sum += looped[i];
  const dc = sum / outLen;
  let peak = 0;
  for (let i = 0; i < outLen; i++) {
    const v = looped[i] - dc;
    looped[i] = v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  if (peak > 0.005) {
    const norm = Math.min(3.5, 0.9 / peak);
    for (let i = 0; i < outLen; i++) {
      looped[i] = Math.max(-1, Math.min(1, looped[i] * norm));
    }
  }

  const qualityPct = Math.max(55, Math.min(99, Math.round(bestConf * 100)));

  return {
    baseHz: Number(bestHz.toFixed(2)),
    baseMidi: hzToMidi(bestHz),
    startSec: Number((zStart / sampleRate).toFixed(2)),
    durationSec: Number((outLen / sampleRate).toFixed(2)),
    qualityPct,
    loopedSamples: looped,
    sampleRate,
  };
}

export interface MultiNoteBankEntry {
  id: string;
  /** Quarter-tone quantized MIDI pitch (e.g. 64.5 or 63.5 for Arabic half-flat) */
  qMidi: number;
  /** Real measured frequency (Hz) of this recorded note */
  hz: number;
  noteNameEn: string;
  labelAr: string;
  durationSec: number;
  qualityPct: number;
  /** Real recorded Attack & Ornament start segment (zero-crossing aligned) */
  attackSamples: Float32Array;
  /** Real recorded Natural Vibrato Sustain segment (equal-power loop ready) */
  sustainSamples: Float32Array;
  /** Target RMS energy of this note for smooth continuity matching */
  rmsLevel: number;
  sampleRate: number;
}

export interface MultiPitchBankData {
  entries: MultiNoteBankEntry[];
  /** Real Markov transition map learned from the musician's own note-to-note movements */
  markovNext: Record<string, number[]>;
  sampleRate: number;
}

const NOTE_LATIN_ARR = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_AR_ARR = ['دو', 'دو#', 'ري', 'مي♭', 'مي', 'فا', 'فا#', 'صول', 'صول#', 'لا', 'سي♭', 'سي'];

function qMidiToLabels(qMidi: number): { en: string; ar: string } {
  const isHalf = Math.abs(qMidi - Math.round(qMidi)) > 0.25;
  const upper = Math.max(24, Math.min(96, isHalf ? Math.ceil(qMidi) : Math.round(qMidi)));
  const pc = ((upper % 12) + 12) % 12;
  const oct = Math.floor(upper / 12) - 1;
  return {
    en: isHalf ? `${NOTE_LATIN_ARR[pc]}𝄳${oct}` : `${NOTE_LATIN_ARR[pc]}${oct}`,
    ar: isHalf ? `${NOTE_AR_ARR[pc]}𝄳` : NOTE_AR_ARR[pc],
  };
}

/**
 * Extracts a full Multi-Pitch Concatenative Audio Bank from the musician's REAL recording:
 *  - Captures every distinct pitch played (including Arabic quarter-tones!)
 *  - For each pitch, saves BOTH the real Attack & Ornament segment AND a seamless
 *    Natural Vibrato Sustain segment
 *  - Learns a real Markov transition map directly from how this musician moves between notes!
 */
export function extractMultiNoteBank(
  pcm16: ArrayBuffer,
  sampleRate: number
): MultiPitchBankData {
  const pcm = new Int16Array(pcm16);
  const full = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) full[i] = pcm[i] / 32768;

  const hopSec = 0.03; // 30ms precision
  const hopSamples = Math.max(1, Math.floor(sampleRate * hopSec));
  const frameSize = sampleRate >= 20000 ? 2048 : 1024;
  const numSteps = Math.max(1, Math.floor((full.length - frameSize) / hopSamples));
  const buf = new Float32Array(frameSize);

  const rmsArr = new Float32Array(numSteps);
  const hzArr = new Float32Array(numSteps);
  const qMidiArr = new Float32Array(numSteps);
  const confArr = new Float32Array(numSteps);
  let peakRms = 0;

  for (let i = 0; i < numSteps; i++) {
    const off = i * hopSamples;
    buf.set(full.subarray(off, off + frameSize));
    const res = detectPitchYin(buf, sampleRate, 90, 1020, 0.16);
    rmsArr[i] = res.rms;
    if (res.rms > peakRms) peakRms = res.rms;
    if (res.hz > 0 && res.confidence >= 0.58 && res.rms >= 0.012) {
      hzArr[i] = res.hz;
      const mf = 69 + 12 * Math.log2(res.hz / 440);
      qMidiArr[i] = Math.round(mf * 2) / 2;
      confArr[i] = res.confidence;
    }
  }

  const rmsGate = Math.max(0.014, peakRms * 0.18);

  // Segment continuous same-pitch regions into real played note instances
  interface RawNote {
    startStep: number;
    endStep: number;
    qMidi: number;
    hz: number;
    avgConf: number;
    avgRms: number;
    score: number;
  }

  const rawNotes: RawNote[] = [];
  let curStart = -1;
  let curQMidi = 0;
  let hzs: number[] = [];
  let confSum = 0;
  let rmsSum = 0;

  const flushNote = (endStep: number) => {
    const lenSteps = endStep - curStart;
    if (curStart >= 0 && lenSteps >= 6 && hzs.length >= 4) {
      // >= 180ms genuine played note
      hzs.sort((a, b) => a - b);
      const medHz = hzs[Math.floor(hzs.length / 2)];
      const mf = 69 + 12 * Math.log2(medHz / 440);
      const qMidi = Math.round(mf * 2) / 2;
      const avgConf = confSum / hzs.length;
      const avgRms = rmsSum / hzs.length;
      const durSec = lenSteps * hopSec;
      const durBonus = Math.min(1.6, durSec) * 1.4;
      const score = avgConf * 4.5 + (avgRms / Math.max(0.01, peakRms)) * 2.2 + durBonus;
      rawNotes.push({
        startStep: curStart,
        endStep,
        qMidi,
        hz: medHz,
        avgConf,
        avgRms,
        score,
      });
    }
    curStart = -1;
    hzs = [];
    confSum = 0;
    rmsSum = 0;
  };

  for (let i = 0; i < numSteps; i++) {
    const q = qMidiArr[i];
    const loud = q > 0 && rmsArr[i] >= rmsGate;
    if (!loud) {
      if (curStart >= 0) flushNote(i);
      continue;
    }
    if (curStart < 0) {
      curStart = i;
      curQMidi = q;
      hzs = [hzArr[i]];
      confSum = confArr[i];
      rmsSum = rmsArr[i];
    } else if (Math.abs(q - curQMidi) <= 0.6) {
      hzs.push(hzArr[i]);
      confSum += confArr[i];
      rmsSum += rmsArr[i];
    } else {
      flushNote(i);
      curStart = i;
      curQMidi = q;
      hzs = [hzArr[i]];
      confSum = confArr[i];
      rmsSum = rmsArr[i];
    }
  }
  if (curStart >= 0) flushNote(numSteps);

  // Build real Markov transition map directly from the musician's played sequence
  const markovNext: Record<string, number[]> = {};
  for (let i = 0; i + 1 < rawNotes.length; i++) {
    const a = rawNotes[i].qMidi;
    const b = rawNotes[i + 1].qMidi;
    if (a === b || Math.abs(b - a) > 9) continue;
    const key = a.toFixed(1);
    if (!markovNext[key]) markovNext[key] = [];
    if (markovNext[key].length < 16) markovNext[key].push(b);
  }

  // Pick the SINGLE BEST real recorded instance per distinct quarter-tone pitch bucket
  const byPitch = new Map<string, RawNote>();
  for (const rn of rawNotes) {
    const key = rn.qMidi.toFixed(1);
    const existing = byPitch.get(key);
    if (!existing || rn.score > existing.score) {
      byPitch.set(key, rn);
    }
  }

  const entries: MultiNoteBankEntry[] = [];
  const sortedNotes = Array.from(byPitch.values()).sort((a, b) => a.qMidi - b.qMidi);

  // Extract Attack & Ornament + Natural Vibrato Sustain for every real pitch in the bank
  for (let idx = 0; idx < sortedNotes.length; idx++) {
    const rn = sortedNotes[idx];
    const period = Math.max(16, Math.round(sampleRate / Math.max(85, rn.hz)));
    const sRaw = Math.max(0, rn.startStep * hopSamples);
    const eRaw = Math.min(full.length - 1, rn.endStep * hopSamples);
    const zS = findNearestZeroCrossing(full, sRaw, Math.min(period * 2, 700));
    const zE = findNearestZeroCrossing(full, eRaw, Math.min(period * 2, 700));
    const totalLen = Math.max(period * 4, zE - zS);
    const seg = full.slice(zS, Math.min(full.length, zS + totalLen));

    // Peak-normalize gently per note while tracking RMS so transitions stay super natural
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < seg.length; i++) {
      const v = seg[i];
      sumSq += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    const segRms = Math.sqrt(sumSq / Math.max(1, seg.length));
    const gain = peak > 0.008 ? Math.min(2.8, 0.85 / peak) : 1;
    for (let i = 0; i < seg.length; i++) seg[i] = Math.max(-1, Math.min(1, seg[i] * gain));

    // 1) Attack & Ornament segment (real first ~220ms with gentle 8ms fade-in)
    const atkLen = Math.min(seg.length, Math.max(period * 2, Math.floor(sampleRate * 0.22)));
    const attackSamples = seg.slice(0, atkLen);
    const atkFade = Math.min(Math.floor(sampleRate * 0.008), Math.floor(attackSamples.length * 0.15));
    for (let i = 0; i < atkFade; i++) {
      attackSamples[i] *= i / Math.max(1, atkFade);
    }

    // 2) Natural Vibrato Sustain segment (equal-power self-crossfaded body for seamless hold)
    const susOffset = seg.length > Math.floor(sampleRate * 0.34)
      ? Math.floor(sampleRate * 0.12)
      : 0;
    const susRaw = seg.slice(susOffset);
    const xfLen = Math.min(Math.floor(sampleRate * 0.055), Math.floor(susRaw.length * 0.28));
    const susOutLen = Math.max(period * 2, susRaw.length - xfLen);
    const sustainSamples = new Float32Array(susOutLen);
    for (let i = 0; i < susOutLen; i++) sustainSamples[i] = susRaw[i];
    for (let i = 0; i < xfLen; i++) {
      const t = i / Math.max(1, xfLen - 1);
      sustainSamples[i] =
        susRaw[i] * Math.sin(t * Math.PI * 0.5) +
        susRaw[susOutLen + i] * Math.cos(t * Math.PI * 0.5);
    }

    const labels = qMidiToLabels(rn.qMidi);
    entries.push({
      id: `bnk_${idx}_${Math.round(rn.qMidi * 10)}`,
      qMidi: rn.qMidi,
      hz: Number(rn.hz.toFixed(2)),
      noteNameEn: labels.en,
      labelAr: labels.ar,
      durationSec: Number((seg.length / sampleRate).toFixed(2)),
      qualityPct: Math.max(55, Math.min(99, Math.round(rn.avgConf * 100))),
      attackSamples,
      sustainSamples,
      rmsLevel: Number(segRms.toFixed(4)),
      sampleRate,
    });
  }

  // Guaranteed fallback if track was completely noisy / unpitched
  if (entries.length === 0) {
    const fallback = extractSustainedCleanNoteSampler(pcm16, sampleRate);
    const qMidi = Math.round((69 + 12 * Math.log2(fallback.baseHz / 440)) * 2) / 2;
    const labels = qMidiToLabels(qMidi);
    entries.push({
      id: 'bnk_fallback_0',
      qMidi,
      hz: fallback.baseHz,
      noteNameEn: labels.en,
      labelAr: labels.ar,
      durationSec: fallback.durationSec,
      qualityPct: fallback.qualityPct,
      attackSamples: fallback.loopedSamples.slice(0, Math.min(fallback.loopedSamples.length, Math.floor(sampleRate * 0.2))),
      sustainSamples: fallback.loopedSamples,
      rmsLevel: 0.25,
      sampleRate,
    });
  }

  return { entries, markovNext, sampleRate };
}

export interface LiveStitchPhrase {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  startHz: number;
  startQMidi: number;
  startLabelAr: string;
  startLabelEn: string;
  endHz: number;
  endQMidi: number;
  endLabelAr: string;
  endLabelEn: string;
  dominantHz: number;
  movementScore: number;
  rmsLevel: number;
  samples: Float32Array;
  sampleRate: number;
}

/**
 * Extracts real connected phrases (2.0–4.0 seconds) from the original musician recording
 * and classifies every phrase by its REAL opening pitch (`startHz`) and resting pitch
 * / ركوز (`endHz`) so the Hybrid AI Engine can stitch 2–3 authentic phrases with a
 * deep 150ms equal-power crossfade!
 */
export function extractLiveStitchPhrases(
  pcm16: ArrayBuffer,
  sampleRate: number,
  maxPhrases = 14
): LiveStitchPhrase[] {
  const pcm = new Int16Array(pcm16);
  const totalSec = pcm.length / sampleRate;
  if (totalSec < 0.8 || pcm.length < 2048) return [];

  const full = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) full[i] = pcm[i] / 32768;

  const measureEdgeHz = (startIdx: number, endIdx: number, fallbackHz: number): number => {
    const len = endIdx - startIdx;
    const frameSize = sampleRate >= 20000 ? 2048 : 1024;
    if (len < frameSize) return fallbackHz;
    const hop = Math.max(256, Math.floor(len / 8));
    const buf = new Float32Array(frameSize);
    const readings: { hz: number; w: number }[] = [];
    for (let pos = startIdx; pos + frameSize <= endIdx; pos += hop) {
      buf.set(full.subarray(pos, pos + frameSize));
      const res = detectPitchYin(buf, sampleRate, 80, 1050, 0.16);
      if (res.hz > 0 && res.confidence >= 0.56 && res.rms >= 0.01) {
        readings.push({ hz: res.hz, w: res.rms * res.confidence });
      }
    }
    if (readings.length === 0) return fallbackHz;
    readings.sort((a, b) => a.hz - b.hz);
    const totalW = readings.reduce((s, r) => s + r.w, 0);
    let acc = 0;
    for (const r of readings) {
      acc += r.w;
      if (acc >= totalW * 0.5) return Number(r.hz.toFixed(2));
    }
    return Number(readings[Math.floor(readings.length / 2)].hz.toFixed(2));
  };

  // Very short audio clip fallback: return the clip itself as a single real phrase
  if (totalSec <= 4.3) {
    const domHz = measureWindowDominantHz(pcm16, sampleRate, 0, totalSec, 293.66);
    const edgeLen = Math.min(full.length, Math.floor(sampleRate * 0.75));
    const startHz = measureEdgeHz(0, edgeLen, domHz);
    const endHz = measureEdgeHz(Math.max(0, full.length - edgeLen), full.length, domHz);
    const startQ = Math.round((69 + 12 * Math.log2(startHz / 440)) * 2) / 2;
    const endQ = Math.round((69 + 12 * Math.log2(endHz / 440)) * 2) / 2;
    const sLbl = qMidiToLabels(startQ);
    const eLbl = qMidiToLabels(endQ);
    let sumSq = 0;
    for (let i = 0; i < full.length; i++) sumSq += full[i] * full[i];
    return [
      {
        id: 'sp_0',
        index: 0,
        startSec: 0,
        endSec: Number(totalSec.toFixed(2)),
        durationSec: Number(totalSec.toFixed(2)),
        startHz,
        startQMidi: startQ,
        startLabelAr: sLbl.ar,
        startLabelEn: sLbl.en,
        endHz,
        endQMidi: endQ,
        endLabelAr: eLbl.ar,
        endLabelEn: eLbl.en,
        dominantHz: domHz,
        movementScore: 1,
        rmsLevel: Number(Math.sqrt(sumSq / Math.max(1, full.length)).toFixed(4)),
        samples: full,
        sampleRate,
      },
    ];
  }

  // Profile pitch + energy every 120ms for accurate phrase segmentation
  const hopSec = 0.12;
  const hopSamples = Math.max(1, Math.floor(sampleRate * hopSec));
  const frameSize = sampleRate >= 20000 ? 2048 : 1024;
  const numSteps = Math.max(1, Math.floor((full.length - frameSize) / hopSamples));
  const rmsArr = new Float32Array(numSteps);
  const midiArr = new Float32Array(numSteps);
  const hzArr = new Float32Array(numSteps);
  const confArr = new Float32Array(numSteps);
  const buf = new Float32Array(frameSize);
  let peakRms = 0;

  for (let i = 0; i < numSteps; i++) {
    const off = i * hopSamples;
    buf.set(full.subarray(off, off + frameSize));
    const res = detectPitchYin(buf, sampleRate, 80, 1050, 0.16);
    rmsArr[i] = res.rms;
    if (res.rms > peakRms) peakRms = res.rms;
    if (res.hz > 0 && res.confidence >= 0.54 && res.rms >= 0.01) {
      hzArr[i] = res.hz;
      midiArr[i] = 69 + 12 * Math.log2(res.hz / 440);
      confArr[i] = res.confidence;
    }
  }

  const energyFloor = Math.max(0.012, peakRms * 0.16);

  interface Cand {
    sStep: number;
    eStep: number;
    score: number;
  }
  const cands: Cand[] = [];
  const winSecs = [2.6, 3.2, 3.8, 2.2];
  const strideSteps = Math.max(2, Math.floor(0.75 / hopSec));

  for (const wSec of winSecs) {
    const wSteps = Math.max(10, Math.floor(wSec / hopSec));
    if (wSteps >= numSteps) continue;

    for (let s = 0; s + wSteps <= numSteps; s += strideSteps) {
      const e = s + wSteps;
      let rmsSum = 0;
      let voiced = 0;
      let travel = 0;
      let prevM = 0;
      const midis: number[] = [];

      for (let i = s; i < e; i++) {
        rmsSum += rmsArr[i];
        const m = midiArr[i];
        if (m > 0 && rmsArr[i] >= energyFloor) {
          voiced++;
          midis.push(m);
          if (prevM > 0) {
            const d = Math.abs(m - prevM);
            if (d <= 9) travel += d;
          }
          prevM = m;
        }
      }
      const avgRms = rmsSum / wSteps;
      const voicedRatio = voiced / wSteps;
      if (avgRms < energyFloor * 0.9 || voicedRatio < 0.34) continue;

      const meanM = midis.reduce((a, b) => a + b, 0) / midis.length;
      const stdM = Math.sqrt(midis.reduce((a, b) => a + (b - meanM) ** 2, 0) / midis.length);

      // Gently reward edges that start/end on quieter breath points so 150ms crossfade is silky
      const edgePenalty = (rmsArr[s] + rmsArr[Math.min(numSteps - 1, e - 1)]) / Math.max(0.02, peakRms * 2);
      const score = stdM * 2.2 + travel * 0.18 + voicedRatio * 2.6 - edgePenalty * 0.45;
      cands.push({ sStep: s, eStep: e, score });
    }
  }

  cands.sort((a, b) => b.score - a.score);

  const chosen: Cand[] = [];
  const minOverlapGapSteps = Math.floor(0.8 / hopSec);
  for (const c of cands) {
    if (chosen.length >= maxPhrases) break;
    const overlaps = chosen.some(
      (k) => !(c.eStep + minOverlapGapSteps <= k.sStep || c.sStep >= k.eStep + minOverlapGapSteps)
    );
    if (!overlaps) chosen.push(c);
  }

  // Fallback evenly-spaced 3s phrases if recording is extremely uniform
  if (chosen.length === 0) {
    const segSteps = Math.min(numSteps, Math.floor(3.0 / hopSec));
    for (let s = 0; s + segSteps <= numSteps && chosen.length < maxPhrases; s += Math.max(4, segSteps)) {
      chosen.push({ sStep: s, eStep: s + segSteps, score: 1 });
    }
  }

  const ordered = chosen.sort((a, b) => a.sStep - b.sStep);
  const out: LiveStitchPhrase[] = [];

  for (let idx = 0; idx < ordered.length; idx++) {
    const c = ordered[idx];
    const startSample = findNearestZeroCrossing(full, Math.max(0, c.sStep * hopSamples), 420);
    const endSample = findNearestZeroCrossing(
      full,
      Math.min(full.length - 1, c.eStep * hopSamples),
      420
    );
    const rawSeg = full.slice(startSample, Math.min(full.length, Math.max(startSample + 2048, endSample)));

    // Gentle per-phrase peak normalization while tracking natural RMS energy
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < rawSeg.length; i++) {
      const v = rawSeg[i];
      sumSq += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    const segRms = Math.sqrt(sumSq / Math.max(1, rawSeg.length));
    const gain = peak > 0.01 ? Math.min(2.4, 0.88 / peak) : 1;
    for (let i = 0; i < rawSeg.length; i++) {
      rawSeg[i] = Math.max(-1, Math.min(1, rawSeg[i] * gain));
    }

    const startSec = Number((startSample / sampleRate).toFixed(2));
    const endSec = Number(((startSample + rawSeg.length) / sampleRate).toFixed(2));
    const domHz = measureWindowDominantHz(pcm16, sampleRate, startSec, endSec - startSec, 293.66);

    const edgeLen = Math.min(Math.floor(rawSeg.length * 0.35), Math.floor(sampleRate * 0.72));
    const startHz = measureEdgeHz(startSample, Math.min(full.length, startSample + edgeLen), domHz);
    const endHz = measureEdgeHz(
      Math.max(startSample, startSample + rawSeg.length - edgeLen),
      Math.min(full.length, startSample + rawSeg.length),
      domHz
    );

    const startQMidi = Math.round((69 + 12 * Math.log2(startHz / 440)) * 2) / 2;
    const endQMidi = Math.round((69 + 12 * Math.log2(endHz / 440)) * 2) / 2;
    const sLbl = qMidiToLabels(startQMidi);
    const eLbl = qMidiToLabels(endQMidi);

    out.push({
      id: `sp_${idx}_${Math.round(startSec * 10)}`,
      index: idx,
      startSec,
      endSec,
      durationSec: Number((rawSeg.length / sampleRate).toFixed(2)),
      startHz,
      startQMidi,
      startLabelAr: sLbl.ar,
      startLabelEn: sLbl.en,
      endHz,
      endQMidi,
      endLabelAr: eLbl.ar,
      endLabelEn: eLbl.en,
      dominantHz: domHz,
      movementScore: Number(c.score.toFixed(2)),
      rmsLevel: Number(segRms.toFixed(4)),
      samples: rawSeg,
      sampleRate,
    });
  }

  return out;
}

/**
 * Encodes a Float32 audio slice as normalized mono 16-bit PCM with gentle click-free fade-in/out.
 */
function encodeSlicePcm16(
  raw: Float32Array,
  sampleRate: number
): ArrayBuffer {
  let peak = 0;
  for (let i = 0; i < raw.length; i++) {
    const a = Math.abs(raw[i]);
    if (a > peak) peak = a;
  }
  const gain = peak > 0.008 ? Math.min(3.0, 0.9 / peak) : 1;
  const fadeIn = Math.min(Math.floor(sampleRate * 0.015), Math.floor(raw.length * 0.08));
  const fadeOut = Math.min(Math.floor(sampleRate * 0.05), Math.floor(raw.length * 0.12));

  const pcm = new Int16Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    let env = 1;
    if (i < fadeIn) env = i / Math.max(1, fadeIn);
    else if (i >= raw.length - fadeOut) env = Math.max(0, (raw.length - 1 - i) / Math.max(1, fadeOut));
    const v = Math.max(-1, Math.min(1, raw[i] * gain * env));
    pcm[i] = Math.round(v * 32767);
  }
  return pcm.buffer;
}

/**
 * Decodes an uploaded MP3 / WAV / MP4 / MOV / WebM / M4A file, keeps the musician's REAL audio
 * untouched (no MIDI conversion!), automatically slices it at silence/breath pauses, and measures
 * each slice's dominant pitch (Hz) for live pitch-matched vocal replies.
 */
export async function sliceAudioFileIntoTaqsimPack(
  file: File,
  customName: string,
  onProgress?: (pct: number) => void
): Promise<TaqsimPackRecord> {
  onProgress?.(8);
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable in this browser.');
  }

  const rawBuf = await file.arrayBuffer();
  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(rawBuf.slice(0));
  } finally {
    void decodeCtx.close().catch(() => {});
  }

  onProgress?.(32);
  const { samples, sampleRate } = mixdownToMono(decoded, 120);
  const totalDurationSec = Number((samples.length / sampleRate).toFixed(2));

  // Find a natural breath pause between 6s and 22s to hand off from Intro to Singer Listening
  // without chopping the rest of the musician's continuous performance!
  let introEndSec = totalDurationSec <= 5 ? totalDurationSec : Math.min(12, totalDurationSec * 0.45);
  if (totalDurationSec > 7) {
    const winSize = Math.floor(sampleRate * 0.05); // 50ms window
    const numWins = Math.floor(samples.length / winSize);
    const rmsArr = new Float32Array(numWins);
    let peakRms = 0;
    for (let w = 0; w < numWins; w++) {
      const start = w * winSize;
      let sum = 0;
      for (let i = 0; i < winSize; i++) {
        const s = samples[start + i];
        sum += s * s;
      }
      const r = Math.sqrt(sum / winSize);
      rmsArr[w] = r;
      if (r > peakRms) peakRms = r;
    }

    const silenceGate = Math.max(0.009, peakRms * 0.14);
    const minPauseWins = 8; // >= 400ms natural breath pause
    const searchStartWin = Math.floor((6 * sampleRate) / winSize);
    const searchEndWin = Math.min(numWins - 1, Math.floor((22 * sampleRate) / winSize));
    let silentRun = 0;
    let foundPauseSec: number | null = null;

    for (let w = searchStartWin; w <= searchEndWin; w++) {
      if (rmsArr[w] < silenceGate) {
        silentRun++;
        if (silentRun >= minPauseWins) {
          foundPauseSec = Number((((w - Math.floor(silentRun / 2)) * winSize) / sampleRate).toFixed(2));
          break;
        }
      } else {
        silentRun = 0;
      }
    }

    if (foundPauseSec !== null) {
      introEndSec = foundPauseSec;
    } else if (totalDurationSec > 16) {
      introEndSec = 12;
    }
  }

  onProgress?.(60);
  const dominantHz = measureSliceDominantHz(samples, sampleRate);
  const dominantMidi = hzToMidi(dominantHz);

  onProgress?.(78);
  const pcm16 = encodeSlicePcm16(samples, sampleRate);

  const fullTrackSlice: TaqsimAudioSlice = {
    id: `full_${Date.now()}_0`,
    index: 0,
    durationSec: totalDurationSec,
    dominantHz,
    dominantMidi,
    pcm16,
    sampleRate,
  };

  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  const cleanName = customName.trim() || file.name.replace(/\.[^.]+$/, '') || 'Taqsim Audio';
  onProgress?.(100);

  return {
    id: `pack_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    sourceFileName: file.name,
    totalDurationSec: Number(totalDurationSec.toFixed(1)),
    sliceCount: 1,
    isFullTrack: true,
    introEndSec: Number(introEndSec.toFixed(2)),
    slices: [fullTrackSlice],
    assignedInstrumentId: null,
    createdAt: Date.now(),
  };
}
