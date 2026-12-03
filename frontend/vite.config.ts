import { defineConfig, loadEnv } from "vite";
import Ajv from "ajv";
import standalone from "ajv/dist/standalone/index.js";
import contract from "./src/types/contract.json" with { type: "json" };

export default defineConfig(({ mode }) => {
  const origin = loadEnv(mode, process.cwd()).VITE_PUBLIC_ORIGIN || "https://perigee-7t3.pages.dev";
  const base = (() => {
    const u = new URL(origin);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.origin !== origin.replace(/\/$/, "")
    )
      throw Error("VITE_PUBLIC_ORIGIN must be an HTTP(S) origin");
    if (u.hostname === "perigee.pages.dev")
      throw Error("VITE_PUBLIC_ORIGIN points to an unrelated Pages site; use the Perigee encounter register origin");
    return u.origin;
  })();
  return {
    build: { assetsDir: "assets/hashed", chunkSizeWarningLimit: 700 },
    plugins: [
      {
        name: "verified-wire",
        resolveId(id) {
          if (id === "virtual:wire-validators") return "\0" + id;
        },
        load(id) {
          if (id !== "\0virtual:wire-validators") return;
          const compiler = new Ajv({ code: { source: true, esm: true } });
          const { "risk_history.json": _history, ...display } = contract.BundleFiles.properties;
          compiler
            .addSchema(contract.Manifest, "Manifest")
            .addSchema({ ...contract.BundleFiles, properties: display,
              required: Object.keys(display) }, "DisplayFiles");
          return standalone(compiler, {
            isManifest: "Manifest",
            hasShape: "DisplayFiles",
          });
        },
        transformIndexHtml() {
          return [
                { tag: "link", attrs: { rel: "canonical", href: base + "/" } },
                {
                  tag: "meta",
                  attrs: { property: "og:url", content: base + "/" },
                },
                {
                  tag: "meta",
                  attrs: {
                    property: "og:image",
                    content: base + "/og-preview.png",
                  },
                },
                {
                  tag: "meta",
                  attrs: {
                    name: "twitter:image",
                    content: base + "/og-preview.png",
                  },
                },
              ];
        },
      },
    ],
  };
});
