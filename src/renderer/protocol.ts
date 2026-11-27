// Created by Autokaka (qq1909698494@gmail.com) on 2026/04/01.

import type { Debugger, Size } from "electron";
import { protocol } from "electron";
import { buildStegoHTML } from "./stego";

const PUP_SCHEME = "pup";
const FRAME_SCHEME = "pup-frame";
const STEGO_PATH = "/__pup_stego__";

// registerSchemesAsPrivileged honors only the LAST call — register every custom scheme in this one list below.
const PRIVILEGED_PRIVILEGES = {
  standard: true,
  secure: true,
  // A page's own CSP would otherwise refuse the video hook's fetch of pup-frame:// stubs (connect-src).
  bypassCSP: true,
  supportFetchAPI: true,
  corsEnabled: true,
  stream: true,
  codeCache: true,
} as const;

// Must be called synchronously before app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: PUP_SCHEME, privileges: PRIVILEGED_PRIVILEGES },
  { scheme: FRAME_SCHEME, privileges: PRIVILEGED_PRIVILEGES },
]);

// Must be called after app is ready.
export function setupPupProtocol(): void {
  protocol.handle(PUP_SCHEME, (req) => new Response(stegoHTML(req.url), { headers: { "content-type": "text/html" } }));
}

// Serves the same-origin wrapper from the page's own origin; needs an attached debugger before the wrapper loads.
export async function serveStego(cdp: Debugger): Promise<void> {
  cdp.on("message", (_event, method, params) => {
    if (method !== "Fetch.requestPaused") {
      return;
    }
    void cdp.sendCommand("Fetch.fulfillRequest", {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [{ name: "content-type", value: "text/html" }],
      body: Buffer.from(stegoHTML(params.request.url)).toString("base64"),
    });
  });
  await cdp.sendCommand("Fetch.enable", { patterns: [{ urlPattern: `*${STEGO_PATH}?*`, requestStage: "Request" }] });
}

function stegoHTML(href: string): string {
  const url = new URL(href);
  const src = url.searchParams.get("src") ?? "";
  const width = parseInt(url.searchParams.get("w") ?? "0", 10);
  const height = parseInt(url.searchParams.get("h") ?? "0", 10);
  return buildStegoHTML(src, { width, height });
}

export function createStegoURL(src: string, size: Size): string {
  const page = src.replace("http://", "https://");
  // A cross-origin page is an out-of-process iframe whose paint the wrapper's frame commit does not wait for.
  const url = page.startsWith("https://") ? new URL(STEGO_PATH, page) : new URL(`${PUP_SCHEME}://stego`);
  url.searchParams.set("src", page);
  url.searchParams.set("w", String(size.width));
  url.searchParams.set("h", String(size.height));
  return url.toString();
}
