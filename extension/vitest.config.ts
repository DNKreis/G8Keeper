import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";

/** `browser.*` is replaced by WXT's fake browser (in-memory storage). */
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    include: ["test/**/*.test.ts"],
  },
});
