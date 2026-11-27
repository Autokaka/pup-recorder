import type { BrowserWindow } from "electron";
export interface NetworkOptions {
    source: string;
    window: BrowserWindow;
    useInnerProxy?: boolean;
    stubMedia?: boolean;
    /** Added to requests same-origin with source. */
    headers?: Record<string, string>;
}
export declare function setInterceptor({ source, window, useInnerProxy, stubMedia, headers }: NetworkOptions): void;
export declare function unsetInterceptor(window: BrowserWindow): void;
