export interface ProbeResult {
    width: number;
    height: number;
    duration: number;
    /** PTS (s) of the first decodable frame; a corrupt/empty leading run is held on it, like Chrome. */
    leadGap: number;
    /** WebM VP8/VP9 alpha, or a source FFmpeg decodes with alpha (HEVC alpha, ProRes 4444); hardware drops it. */
    alpha: boolean;
}
export declare function probe(src: string): Promise<ProbeResult>;
