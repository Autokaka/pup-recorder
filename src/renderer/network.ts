// Created by Autokaka (qq1909698494@gmail.com) on 2026/02/09.

import type { BrowserWindow } from "electron";
import { isProxyTarget, proxiedUrl } from "../base/inner_proxy";
import { ConcurrencyLimiter } from "../base/limiter";
import { logger } from "../base/logging";
import { WaitableEvent } from "../base/waitable_event";

const TAG = "[Network]";

const LOCAL_SCHEMES = ["pup:", "pup-frame:", "file:", "data:", "blob:", "chrome-extension:", "devtools:"];

function isLocalScheme(url: string): boolean {
  for (const s of LOCAL_SCHEMES) {
    if (url.startsWith(s)) {
      return true;
    }
  }
  return false;
}

export interface NetworkOptions {
  source: string;
  window: BrowserWindow;
  useInnerProxy?: boolean;
  stubMedia?: boolean;
  /** Added to requests same-origin with source. */
  headers?: Record<string, string>;
}

function originOf(url: string): string | undefined {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? undefined : origin;
  } catch {
    return undefined;
  }
}

export function setInterceptor({ source, window, useInnerProxy, stubMedia, headers }: NetworkOptions) {
  const req = window.webContents.session.webRequest;
  const sourceOrigin = originOf(source);
  if (headers && Object.keys(headers).length > 0 && sourceOrigin) {
    // Header names are case-insensitive: drop Chromium's own before adding ours, or both get sent.
    const names = new Set(Object.keys(headers).map((k) => k.toLowerCase()));
    req.onBeforeSendHeaders(({ url, requestHeaders }, callback) => {
      if (originOf(url) !== sourceOrigin) {
        callback({ requestHeaders });
        return;
      }
      const kept = Object.entries(requestHeaders).filter(([k]) => !names.has(k.toLowerCase()));
      callback({ requestHeaders: { ...Object.fromEntries(kept), ...headers } });
    });
  }
  const limiter = new ConcurrencyLimiter(256);
  const events = new Map<string, WaitableEvent>();

  async function wait(key: string, onTimeout?: () => void) {
    const event = new WaitableEvent();
    events.set(key, event);
    await event.wait({ timeout: 5_000, onTimeout }).finally(() => events.delete(key));
  }

  function signal(key: string) {
    events.get(key)?.signal();
  }

  req.onBeforeRequest((details, callback) => {
    const url = details.url;
    // Swap media for a frame-server stub (true intrinsic size/duration) so Blink lays out like Chrome.
    if (stubMedia && details.resourceType === "media" && !url.startsWith("pup-frame:")) {
      callback({
        redirectURL: `pup-frame://stub?src=${encodeURIComponent(url)}`,
      });
      return;
    }
    const proxied = useInnerProxy ? proxiedUrl(url) : url;
    limiter.schedule(() => {
      const key = `${window.id}_${details.id}`;
      logger.debug(TAG, `start:`, {
        key,
        url,
        proxied,
        method: details.method,
        source,
        stats: limiter.stats,
      });
      if (proxied === url) {
        callback({ cancel: false });
      } else {
        callback({ cancel: false, redirectURL: proxied });
      }
      if (isLocalScheme(url)) {
        return Promise.resolve();
      }
      return wait(key, () => {
        logger.debug(TAG, `maybe timeout:`, {
          key,
          url,
          proxied,
          method: details.method,
          source,
        });
      });
    });
  });

  req.onHeadersReceived(({ url, responseHeaders }, callback) => {
    delete responseHeaders?.["x-frame-options"];
    delete responseHeaders?.["X-Frame-Options"];
    delete responseHeaders?.["content-security-policy"];
    delete responseHeaders?.["Content-Security-Policy"];
    // Proxying rewrote the origin, so fonts and other CORS-mode fetches need the grant the original host would have had.
    if (useInnerProxy && isProxyTarget(url)) {
      callback({ cancel: false, responseHeaders: { ...responseHeaders, "access-control-allow-origin": ["*"] } });
      return;
    }
    callback({ cancel: false, responseHeaders });
  });

  req.onCompleted((details) => {
    const key = `${window.id}_${details.id}`;
    signal(key);
    logger.debug(TAG, `completed:`, {
      key,
      url: details.url,
      method: details.method,
      statusCode: details.statusCode,
      source,
    });
  });

  req.onErrorOccurred((details) => {
    const key = `${window.id}_${details.id}`;
    signal(key);
    const { url, method, error, resourceType } = details;
    logger.debug(TAG, `error:`, { key, url, method, error, resourceType, source });
  });
}

export function unsetInterceptor(window: BrowserWindow) {
  const req = window.webContents.session.webRequest;
  req.onBeforeRequest(null);
  req.onBeforeSendHeaders(null);
  req.onHeadersReceived(null);
  req.onCompleted(null);
  req.onErrorOccurred(null);
}
