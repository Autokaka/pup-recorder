// Created by Autokaka (qq1909698494@gmail.com) on 2026/03/02.

import type { WebContents } from "electron";
import type { EncoderPipeline } from "../base/encoder/pipeline";

export const AUDIO_META_CHANNEL = "audio-meta";
export const AUDIO_CHUNK_CHANNEL = "audio-chunk";

export interface AudioListenerOptions {
  wc: WebContents;
  encoder: EncoderPipeline;
  getVideoTimeMs: () => number;
  onError: (error: Error) => void;
}

export type AudioDisposal = () => void;

// A render quantum is 128 stereo floats; anything past a second of audio came from a page abusing the bridge.
const MAX_CHUNK_BYTES = 48_000 * 2 * 4;
const MAX_SAMPLE_RATE = 192_000;

export function attachAudioListeners({ wc, encoder, getVideoTimeMs, onError }: AudioListenerOptions): AudioDisposal {
  const onMeta = async (_e: unknown, data: { sampleRate: number }) => {
    const sampleRate = data.sampleRate;
    if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate > MAX_SAMPLE_RATE) {
      return;
    }
    const startMs = getVideoTimeMs();
    encoder.setupAudio(sampleRate);
    const silenceSamples = Math.ceil((startMs * sampleRate) / 1000);
    if (silenceSamples <= 0) {
      return;
    }
    try {
      await encoder.encodeAudio(Buffer.alloc(silenceSamples * 2 * 4));
    } catch (error) {
      onError(error as Error);
    }
  };

  const onChunk = async (_e: unknown, pcm: ArrayBufferView) => {
    // Page-world code owns this channel, so treat its payload as input: wrong size means it is not our worklet's PCM.
    const bytes = ArrayBuffer.isView(pcm) ? pcm.byteLength : 0;
    if (bytes === 0 || bytes > MAX_CHUNK_BYTES || bytes % 8 !== 0) {
      return;
    }
    try {
      await encoder.encodeAudio(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    } catch (error) {
      onError(error as Error);
    }
  };

  wc.ipc.on(AUDIO_META_CHANNEL, onMeta);
  wc.ipc.on(AUDIO_CHUNK_CHANNEL, onChunk);

  return () => {
    wc.ipc.removeListener(AUDIO_META_CHANNEL, onMeta);
    wc.ipc.removeListener(AUDIO_CHUNK_CHANNEL, onChunk);
  };
}
