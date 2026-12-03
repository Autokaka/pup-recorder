// Created by Autokaka (qq1909698494@gmail.com) on 2026/05/18.

import { Decoder } from "node-av/api";
import { AVMEDIA_TYPE_VIDEO, type AVPixelFormat } from "node-av/constants";
import { avGetPixFmtName } from "node-av/lib";
import { openInput } from "./open";

export interface ProbeResult {
  width: number;
  height: number;
  duration: number;
  /** PTS (s) of the first decodable frame; a corrupt/empty leading run is held on it, like Chrome. */
  leadGap: number;
  /** WebM VP8/VP9 alpha, or a source FFmpeg decodes with alpha (HEVC alpha, ProRes 4444); hardware drops it. */
  alpha: boolean;
}

const ALPHA_PIX_FMT = /^(yuva|gbrap|ya\d|argb|rgba|abgr|bgra)/;

// No wall-clock cap: openInput's per-read rw_timeout bounds a stuck source, and the caller retries on throw.
export async function probe(src: string): Promise<ProbeResult> {
  await using d = await openInput(src);
  const stream = d.streams?.find((s) => s.codecpar.codecType === AVMEDIA_TYPE_VIDEO);
  if (!stream) {
    throw new Error("probe: no video stream");
  }
  const duration = Number.isFinite(d.duration) ? Math.max(d.duration, 0) : 0;
  const tb = stream.timeBase.num / stream.timeBase.den;
  using dec = await Decoder.create(stream, { threadCount: 1 });
  let leadGap = 0;
  let alpha = stream.metadata?.get("alpha_mode") === "1";
  // First clean frame's PTS = where content begins; skip corrupt frames like a browser.
  outer: for await (using pkt of d.packets(stream.index)) {
    try {
      for await (using frame of dec.frames(pkt)) {
        if (frame?.decodeErrorFlags !== 0) {
          continue;
        }
        leadGap = Math.max(0, Number(frame.pts) * tb);
        alpha ||= ALPHA_PIX_FMT.test(avGetPixFmtName(frame.format as AVPixelFormat) ?? "");
        break outer;
      }
    } catch {
      // corrupt packet — skip to the next
    }
  }
  return { width: stream.codecpar.width, height: stream.codecpar.height, duration, leadGap, alpha };
}
