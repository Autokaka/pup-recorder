// Created by Autokaka (qq1909698494@gmail.com) on 2026/04/03.

import { ok } from "node:assert";
import {
  AV_PIX_FMT_BGRA,
  AV_PIX_FMT_YUVA420P,
  Codec,
  CodecContext,
  FF_DECODER_PNG,
  FFmpegError,
  type Frame,
  type Packet,
  SoftwareScaleContext,
} from "node-av";
import { AVCOL_PRI_BT709, AVCOL_RANGE_MPEG, AVCOL_SPC_BT709, AVCOL_TRC_BT709 } from "node-av/constants";
import { makeFrame, makePacket } from "./misc";

export class CodecState implements Disposable {
  readonly src: Frame;
  readonly dst: Frame;
  readonly pkt: Packet;
  private _sws?: SoftwareScaleContext;
  private _png?: Codec;

  static async create(width: number, height: number) {
    const codec = Codec.findDecoderByName(FF_DECODER_PNG);
    ok(codec, "png decoder unavailable");
    return new CodecState(width, height, codec);
  }

  private constructor(width: number, height: number, png: Codec) {
    this._png = png;
    this.src = makeFrame(width, height, AV_PIX_FMT_BGRA);
    this.dst = makeFrame(width, height, AV_PIX_FMT_YUVA420P);
    this.dst.colorSpace = AVCOL_SPC_BT709;
    this.dst.colorPrimaries = AVCOL_PRI_BT709;
    this.dst.colorTrc = AVCOL_TRC_BT709;
    this.dst.colorRange = AVCOL_RANGE_MPEG;
    this.pkt = makePacket();
  }

  /**
   * Create a fresh PNG decoder context.
   * The FFmpeg PNG decoder accumulates APNG blending state
   * across frames, so a shared instance corrupts output when decoding standalone PNGs.
   */
  async png(): Promise<CodecContext> {
    // Partial-construction safety: free the ctx if open2 throws; move() disowns on success.
    using stack = new DisposableStack();
    const png = new CodecContext();
    png.allocContext3(this._png);
    stack.use(png);
    FFmpegError.throwIfError(await png.open2(this._png), "pngDecoder.open2");
    stack.move();
    return png;
  }

  async decodePNG(pngData: Buffer): Promise<Frame> {
    using png = await this.png();
    this.pkt.data = pngData;
    FFmpegError.throwIfError(await png.sendPacket(this.pkt), "pngDecoder.sendPacket");
    this.pkt.unref();
    FFmpegError.throwIfError(await png.receiveFrame(this.src), "pngDecoder.receiveFrame");
    return this.src;
  }

  get sws() {
    if (!this._sws) {
      // Left uninitialized so scaleFrame sets up from the frames' own tags; sws_getContext always converts BT.601.
      const sws = new SoftwareScaleContext();
      sws.allocContext();
      sws.setOption("sws_flags", "bilinear");
      this._sws = sws;
    }
    return this._sws;
  }

  [Symbol.dispose](): void {
    this.src[Symbol.dispose]();
    this.dst[Symbol.dispose]();
    this.pkt[Symbol.dispose]();
    this._sws?.[Symbol.dispose]();
  }
}
