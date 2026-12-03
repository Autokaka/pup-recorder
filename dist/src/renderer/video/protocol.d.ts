export interface FrameProtocol extends AsyncDisposable {
    closeSessions(): Promise<void>;
}
export declare function useFrameProtocol(useInnerProxy: boolean, hwDecode: boolean): FrameProtocol;
