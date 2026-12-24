import { defineConfig, mergeConfig } from "vitest/config";

import baseConfig from "../../vitest.config.js";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      name: "@verixa/cli",
      coverage: {
        exclude: ["src/bin.ts", "**/*.spec.ts"],
      },
    },
  }),
);
