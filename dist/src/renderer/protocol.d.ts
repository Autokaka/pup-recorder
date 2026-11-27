import type { Debugger, Size } from "electron";
export declare function setupPupProtocol(): void;
export declare function serveStego(cdp: Debugger): Promise<void>;
export declare function createStegoURL(src: string, size: Size): string;
