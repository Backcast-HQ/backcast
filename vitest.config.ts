import { defineConfig } from "vitest/config";

const include = ["{apps,packages}/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"];
const exclude = ["**/node_modules/**", "**/.next/**", "**/dist/**"];
// Files named *.serial.test.ts change something every database on the cluster shares, such as a
// role's attributes, so they run on their own once every other file has finished.
const serial = "**/*.serial.test.ts";

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "parallel",
          include,
          exclude: [...exclude, serial],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: "serial",
          include: [serial],
          exclude,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
