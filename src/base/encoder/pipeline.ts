// Created by Autokaka (qq1909698494@gmail.com) on 2026/04/01.

import { FFmpegError, type Frame } from "node-av";
import { HardwareContext } from "node-av/api";
import { AV_PIX_FMT_BGRA, FF_HWDEVICE_TYPE_CUDA, FF_HWDEVICE_TYPE_VIDEOTOOLBOX } from "node-av/constants";

import { ConcurrencyLimiter } from "../limiter";
import { withTimeout } from "../timing";
import { CodecState } from "./codec";
import { makeFrame } from "./misc";
import { OutputSink } from "./sink";

const DRAIN_TIMEOUT_MS = 5_000;
// Normal frame/audio encode lands in tens of ms; the bound only bites a wedged native encode.
const ENCODE_TIMEOUT_MS = 3_000;
// Index (alpha << 8 | channel) → straight channel; Chromium hands over premultiplied BGRA, encoders store straight.
const STRAIGHT = new Uint8Array(1 << 16).map((_, i) =>
  i >> 8 ? Math.min(255, Math.round(((i & 255) * 255) / (i >> 8))) : 0,
);

export interface EncoderPipelineOptions {
  width: number;
  height: number;
  fps: number;
  outFiles: string[];
  withAudio?: boolean;
  disableHwCodec?: boolean;
}

interface PipelineState {
  sinks: OutputSink[];
  sharedHw?: HardwareContext;
  limiter: ConcurrencyLimiter;
  pngCodec?: CodecState;
  // fromBuffer only views its bytes, so the straight copy a frame reads must outlive that frame's native encode.
  pixels?: Buffer;
  outFiles: string[];
  opts: EncoderPipelineOptions;
}

export class EncoderPipeline {
  private _s: PipelineState;
  private _disposed = false;

  private constructor(s: PipelineState) {
    this._s = s;
  }

  static async create(opts: EncoderPipelineOptions): Promise<EncoderPipeline> {
    const { width, height, fps, outFiles, withAudio = false, disableHwCodec = false } = opts;
    if (outFiles.length === 0) {
      throw new Error("outFiles must contain at least one path");
    }

    const kinds = outFiles.map((p) => OutputSink.kindFromPath(p));
    const needsMp4Hw = !disableHwCodec && kinds.includes("mp4");
    // Partial-construction safety: dispose sharedHw + any sinks already built if a later sink throws; move() disowns on success.
    await using stack = new AsyncDisposableStack();
    const sharedHw = needsMp4Hw ? (HardwareContext.auto() ?? undefined) : undefined;
    if (sharedHw) {
      stack.use(sharedHw);
    }
    const isHwAlphaCapable =
      sharedHw?.deviceTypeName === FF_HWDEVICE_TYPE_VIDEOTOOLBOX || sharedHw?.deviceTypeName === FF_HWDEVICE_TYPE_CUDA;

    const sinks: OutputSink[] = [];
    for (let i = 0; i < outFiles.length; i++) {
      const sink = await OutputSink.create({
        outFile: outFiles[i]!,
        kind: kinds[i]!,
        width,
        height,
        fps,
        withAudio,
        disableHwCodec,
        sharedHw: kinds[i] === "mp4" && isHwAlphaCapable ? sharedHw : undefined,
      });
      stack.use(sink);
      sinks.push(sink);
    }

    stack.move();
    return new EncoderPipeline({
      sinks,
      sharedHw,
      limiter: new ConcurrencyLimiter(1),
      outFiles,
      opts,
    });
  }

  setupAudio(sampleRate: number): void {
    for (const sink of this._s.sinks) {
      sink.setInputRate(sampleRate);
    }
  }

  async encodeBGRA(input: Buffer): Promise<void> {
    await this.enqueue("encodeBGRA", async () => {
      using frame = this.bgraFrame(input);
      await Promise.all(this._s.sinks.map((sink) => sink.encodeBGRA(frame)));
    });
  }

  async encodePNG(pngData: Buffer): Promise<void> {
    await this.enqueue("encodePNG", async () => {
      const { width, height } = this._s.opts;
      this._s.pngCodec ??= await CodecState.create(width, height);
      const src = await this._s.pngCodec.decodePNG(pngData);
      for (const sink of this._s.sinks) {
        await sink.encodeDecodedFrame(src);
      }
    });
  }

  async encodeAudio(pcm: Buffer): Promise<void> {
    await this.enqueue("encodeAudio", async () => {
      for (const sink of this._s.sinks) {
        await sink.encodeAudio(pcm);
      }
    });
  }

  private enqueue(label: string, fn: () => Promise<void>): Promise<void> {
    return withTimeout(this._s.limiter.schedule(fn), ENCODE_TIMEOUT_MS, label);
  }

  async finish(): Promise<string[]> {
    try {
      await withTimeout(
        this._s.limiter.drain(),
        DRAIN_TIMEOUT_MS,
        "encoder drain (outputs incomplete — native encode wedged)",
      );
      for (const sink of this._s.sinks) {
        await sink.flush();
      }
    } finally {
      await this.free();
    }
    return this._s.outFiles;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (this._disposed) {
      return;
    }
    await withTimeout(
      this._s.limiter.drain(),
      DRAIN_TIMEOUT_MS,
      "encoder drain (outputs incomplete — native encode wedged)",
    );
    await this.free();
  }

  private async free(): Promise<void> {
    if (this._disposed) {
      return;
    }
    this._disposed = true;
    // Dispose every sink before rethrowing, so one failure cannot leave later outputs unfinalized/leaked.
    let failure: unknown;
    for (const sink of this._s.sinks) {
      try {
        await sink[Symbol.asyncDispose]();
      } catch (e) {
        failure ??= e;
      }
    }
    this._s.pngCodec?.[Symbol.dispose]();
    this._s.sharedHw?.dispose();
    if (failure) {
      throw failure;
    }
  }

  private straight(input: Buffer): Buffer {
    const out = this._s.pixels?.length === input.length ? this._s.pixels : Buffer.allocUnsafe(input.length);
    this._s.pixels = out;
    input.copy(out);
    for (let i = 3; i < out.length; i += 4) {
      const a = out[i]!;
      if (a !== 255) {
        const row = a << 8;
        out[i - 3] = STRAIGHT[row | out[i - 3]!]!;
        out[i - 2] = STRAIGHT[row | out[i - 2]!]!;
        out[i - 1] = STRAIGHT[row | out[i - 1]!]!;
      }
    }
    return out;
  }

  private bgraFrame(input: Buffer): Frame {
    // Partial-construction safety: free frame if fromBuffer throws before we return it.
    using stack = new DisposableStack();
    const frame = stack.use(makeFrame(this._s.opts.width, this._s.opts.height, AV_PIX_FMT_BGRA));
    FFmpegError.throwIfError(frame.fromBuffer(this.straight(input)), "bgraFrame.fromBuffer");
    stack.move();
    return frame;
  }
}
