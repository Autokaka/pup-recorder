import type { VideoMeta } from "./frame_server";
export interface DecodedFrame {
    idx: number;
    buf: Buffer;
}
export interface DecodeFramesOptions {
    src: string;
    meta: VideoMeta;
    signal: AbortSignal;
    /** 1-based content frame to resume decoding from; a failed seek falls back to decoding the whole head. */
    fromIdx?: number;
    /** Decode on VideoToolbox/CUDA first; alpha sources stay in software, hardware failure resumes in software. */
    hwDecode?: boolean;
}
export declare function decodeFrames(opts: DecodeFramesOptions): AsyncGenerator<DecodedFrame>;
