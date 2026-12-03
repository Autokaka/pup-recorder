import { HardwareContext } from "node-av/api";
import { Lazy } from "./lazy";
export declare const canIUseGPU: Lazy<boolean>;
export declare const hwDecodeDevice: Lazy<HardwareContext | null>;
