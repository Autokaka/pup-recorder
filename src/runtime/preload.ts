// Created by Autokaka (qq1909698494@gmail.com) on 2026/07/27.

import { contextBridge, ipcRenderer, webFrame } from "electron";

import { AUDIO_CHUNK_CHANNEL, AUDIO_META_CHANNEL } from "../renderer/audio";
import { STEGO_TICK_CHANNEL } from "../renderer/stego";
import type { PupAudioBridge } from "./audio/capture";
import { AUDIO_ARG, WORLD_ARG, WORLD_CHANNEL } from "./world";

const audio: PupAudioBridge = {
  meta: (sampleRate) => ipcRenderer.send(AUDIO_META_CHANNEL, { sampleRate }),
  // A sandboxed preload has no Buffer, so send the samples as they are and let main wrap them.
  chunk: (pcm) => ipcRenderer.send(AUDIO_CHUNK_CHANNEL, pcm),
};

// Guards the whole design: without isolation the page shares this scope and can fish ipcRenderer out of it.
if (!process.contextIsolated) {
  throw new Error("preload requires contextIsolation");
}

// Each channel reaches only the frame that owns it: the wrapper draws the stego row, the target page makes the sound.
const isWrapper = window.self === window.top;
if (isWrapper) {
  contextBridge.exposeInMainWorld("__pup_stego_tick__", () => ipcRenderer.send(STEGO_TICK_CHANNEL));
} else if (process.argv.includes(AUDIO_ARG)) {
  contextBridge.exposeInMainWorld("__pup_audio__", audio);
}

// Hooks must patch page globals, so they run in the main world — main ships the source, since the sandbox denies file reads.
const worldMode = process.argv.find((a) => a.startsWith(WORLD_ARG))?.slice(WORLD_ARG.length);
if (worldMode) {
  const worldSource: string = ipcRenderer.sendSync(WORLD_CHANNEL, worldMode);
  if (worldSource) {
    webFrame.executeJavaScript(worldSource);
  }
}
