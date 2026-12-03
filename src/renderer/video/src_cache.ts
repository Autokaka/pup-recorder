// Created by Autokaka (qq1909698494@gmail.com) on 2026/12/03.

import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { app } from "electron";
import { logger } from "../../base/logging";

const TAG = "[VideoSrcCache]";
const BUDGET = 1024 * 1024 * 1024; // disk bytes per recording; a source past the remainder keeps streaming remotely

// Re-opens (seek, loop, retry) read the local copy once it lands; the first pass streams byte ranges without waiting for it.
export class SrcCache {
  // Lives in the per-process --user-data-dir, which the parent wipes when this process exits, even on a crash.
  private readonly _dir = join(app.getPath("userData"), "video-cache");
  private readonly _local = new Map<string, string>();
  private readonly _inFlight = new Map<string, Promise<void>>();
  private readonly _ctrl = new AbortController();
  private _seq = 0;
  private _reserved = 0;

  // Local path once downloaded, else the source itself.
  resolve(src: string): string {
    return this._local.get(src) ?? src;
  }

  // Starts a background download at most once per source; a failure only logs and leaves it remote.
  prefetch(src: string): void {
    if (this._ctrl.signal.aborted || this._inFlight.has(src) || !/^https?:\/\//.test(src)) {
      return;
    }
    this._inFlight.set(
      src,
      this.download(src).catch((e) => {
        if (!this._ctrl.signal.aborted) {
          logger.warn(TAG, `download failed, keep streaming: ${e instanceof Error ? e.message : String(e)}`);
        }
      }),
    );
  }

  // Sessions are closed first, so nothing reads the files while they go.
  async [Symbol.asyncDispose](): Promise<void> {
    this._ctrl.abort();
    await Promise.all(this._inFlight.values());
    await rm(this._dir, { recursive: true, force: true });
  }

  private async download(src: string): Promise<void> {
    const signal = this._ctrl.signal;
    const res = await fetch(src, { signal });
    const size = Number(res.headers.get("content-length"));
    if (!res.ok || !res.body || !size || this._reserved + size > BUDGET) {
      await res.body?.cancel();
      return;
    }
    this._reserved += size;
    await mkdir(this._dir, { recursive: true });
    const dst = join(this._dir, String(++this._seq));
    const part = `${dst}.part`;
    const t0 = Date.now();
    try {
      {
        await using file = await open(part, "w");
        const reader = res.body.getReader();
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          await file.write(value);
          total += value.byteLength;
        }
        if (total !== size) {
          throw new Error(`short body: got ${total}, expected ${size}`);
        }
      }
      await rename(part, dst);
    } catch (e) {
      this._reserved -= size;
      await rm(part, { force: true });
      throw e;
    }
    this._local.set(src, dst);
    logger.debug(TAG, `cached ${size} bytes in ${Date.now() - t0}ms`);
  }
}
