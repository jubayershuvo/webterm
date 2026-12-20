import type { NextConfig } from "next";

/**
 * QEMU-WASM needs SharedArrayBuffer + pthreads, which requires the page to be
 * cross-origin isolated (COOP + COEP).
 *
 * IMPORTANT: when a document is served with `COEP: require-corp`, Chrome also
 * refuses to start any dedicated Worker whose *script response* does not carry
 * a COEP header (net::ERR_BLOCKED_BY_RESPONSE). The Emscripten pthread worker
 * (`/emulator/<arch>/*.worker.js`) is such a script, so the same headers must
 * be sent for every static asset that the isolated page or its workers load.
 */
const isolationHeaders = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
  // Lets same-origin subresources (wasm, workers, disk images) load under COEP.
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,

  async headers() {
    return [
      {
        // Every route: the main terminal page and /qemu-test must be isolated.
        source: "/:path*",
        headers: isolationHeaders,
      },
    ];
  },

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
