type Vec4 = [number, number, number, number];
interface Box {
    width: number;
    height: number;
}
export declare function syncOverlay(video: HTMLVideoElement, cv: HTMLCanvasElement): boolean;
export declare function shownPixels(video: HTMLVideoElement): Box;
export declare function setupCanvas(video: HTMLVideoElement, snap: OffscreenCanvas | undefined): HTMLCanvasElement;
export declare function overlayScale(cv: HTMLCanvasElement, srcW: number, srcH: number): number;
export declare function backingRect(bm: ImageBitmap, cv: HTMLCanvasElement): Vec4;
export declare function releaseCanvas(video: HTMLVideoElement, cv: HTMLCanvasElement): void;
export {};
