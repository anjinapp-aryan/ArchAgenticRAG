/** @type {import('next').NextConfig} */
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const nextConfig = {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  webpack(config, { isServer, webpack }) {
    config.resolve.alias["@huggingface/transformers"] = path.resolve(
      __dirname,
      "node_modules/@huggingface/transformers/dist/transformers.web.js"
    );
    config.resolve.alias = {
      ...config.resolve.alias,
      sharp$: false,
      "onnxruntime-node$": false,
      "onnxruntime-web/node$": false,
      // Optional peer of langsmith (pulled in by @langchain/core); never used here.
      ws$: false,
    };
    if (!isServer) {
      config.resolve.alias["onnxruntime-web$"] = path.resolve(
        __dirname,
        "node_modules/onnxruntime-web/dist/ort.min.js"
      );
    }
    config.plugins.push({
      apply(compiler) {
        compiler.hooks.thisCompilation.tap("SkipOrtMjsMinifyPlugin", (compilation) => {
          compilation.hooks.processAssets.tap(
            {
              name: "SkipOrtMjsMinifyPlugin",
              stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE - 1,
            },
            (assets) => {
              for (const name of Object.keys(assets)) {
                if (/(^|\/)static\/media\/ort[^/]*\.mjs(\?.*)?$/i.test(name)) {
                  const asset = compilation.getAsset(name);
                  if (asset && !asset.info.minimized) {
                    compilation.updateAsset(name, asset.source, {
                      ...asset.info,
                      minimized: true,
                    });
                  }
                }
              }
            }
          );
        });
      },
    });
    config.experiments = {
      asyncWebAssembly: true,
      layers: true,
    };
    return config;
  },
};

export default nextConfig;
