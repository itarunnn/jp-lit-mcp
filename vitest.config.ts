import { defineConfig } from "vitest/config";

// 作業先に保管した別プロジェクトのテストを実行対象に含めない。
export default defineConfig({
  test: { dir: "tests" }
});
