export declare class SrcCache {
    private readonly _dir;
    private readonly _local;
    private readonly _inFlight;
    private readonly _ctrl;
    private _seq;
    private _reserved;
    resolve(src: string): string;
    prefetch(src: string): void;
    [Symbol.asyncDispose](): Promise<void>;
    private download;
}
