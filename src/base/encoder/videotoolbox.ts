// Created by Autokaka (qq1909698494@gmail.com) on 2026/04/12.

import { type CodecContext, FFmpegError, type Frame, type Packet, type Stream } from "node-av";
import type { HardwareContext } from "node-av/api";
import { AV_PIX_FMT_BGRA, AVCOL_RANGE_JPEG } from "node-av/constants";
import { drainPackets, makePacket, openVideoCtx } from "./misc";
import type { FormatMuxer } from "./muxer";

// Prefix SEI header (type 39, tid 1) + alpha_channel_info payload type 165, size 4.
const ALPHA_SEI = Buffer.from([0x4e, 0x01, 0xa5, 0x04]);

export interface HwVideoEncoderOptions {
  width: number;
  height: number;
  fps: number;
  hw: HardwareContext;
  bitrate: number;
  muxer: FormatMuxer;
}

export class VideoToolboxEncoder implements Disposable {
  private _ctx: CodecContext;
  private _pkt: Packet;
  private _stream: Stream;
  private _pts = 0n;

  private constructor(ctx: CodecContext, pkt: Packet, stream: Stream) {
    this._ctx = ctx;
    this._pkt = pkt;
    this._stream = stream;
  }

  static async create(opts: HwVideoEncoderOptions): Promise<VideoToolboxEncoder> {
    const { width, height, fps, hw, bitrate, muxer } = opts;

    const codec = hw.getEncoderCodec("hevc");
    if (!codec) {
      throw new Error("hevc_videotoolbox encoder not found");
    }

    const ctx = await openVideoCtx(
      {
        codec,
        width,
        height,
        fps,
        bitrate,
        pixelFormat: AV_PIX_FMT_BGRA,
        colorRange: AVCOL_RANGE_JPEG,
        codecTag: "hvc1",
        options: { alpha_quality: "1" },
      },
      "vtEnc.open2",
    );
    // Partial-construction safety: stack disposes ctx/pkt if a later step throws; move() disowns on success.
    using stack = new DisposableStack();
    stack.use(ctx);
    ctx.extraData = VideoToolboxEncoder.straightAlpha(ctx.extraData);
    const pkt = stack.use(makePacket());
    const stream = muxer.addStream(ctx, "hvc1");
    stack.move();
    return new VideoToolboxEncoder(ctx, pkt, stream);
  }

  async encode(bgraFrame: Frame, muxer: FormatMuxer): Promise<void> {
    bgraFrame.pts = this._pts++;
    bgraFrame.duration = 1n;
    FFmpegError.throwIfError(await this._ctx.sendFrame(bgraFrame), "vtEnc.sendFrame");
    await this.drain(muxer);
  }

  async flush(muxer: FormatMuxer): Promise<void> {
    await this._ctx.sendFrame(null);
    await this.drain(muxer);
  }

  [Symbol.dispose](): void {
    this._pkt.free();
    this._ctx.freeContext();
  }

  /** VideoToolbox labels alpha premultiplied (alpha_channel_use_idc 1); the pipeline feeds it straight pixels (idc 0). */
  private static straightAlpha(extraData: Buffer | null): Buffer | null {
    const at = extraData?.indexOf(ALPHA_SEI) ?? -1;
    if (!extraData || at < 0) {
      throw new Error("vtEnc: no alpha_channel_info SEI in extradata");
    }
    const patched = Buffer.from(extraData);
    patched[at + ALPHA_SEI.length] = patched[at + ALPHA_SEI.length]! & ~0x70;
    return patched;
  }

  private drain(muxer: FormatMuxer): Promise<void> {
    return drainPackets(this._ctx, this._pkt, this._stream, muxer);
  }
}
