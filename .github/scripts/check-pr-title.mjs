// Fails unless the PR title is a Conventional Commit header, e.g. "feat(db): add tenant tables".
const title = process.argv[2] ?? "";
const types = [
  "build",
  "chore",
  "ci",
  "docs",
  "feat",
  "fix",
  "perf",
  "refactor",
  "revert",
  "style",
  "test",
];
const pattern = new RegExp(`^(${types.join("|")})(\\([a-z0-9-]+\\))?!?: \\S.{0,99}$`);

if (pattern.test(title)) {
  console.log(`Title OK: ${title}`);
} else {
  console.log(
    `::error title=PR title::"${title}" is not a Conventional Commit title. ` +
      `Use "<type>(<optional scope>): <summary>" with type one of ${types.join(", ")}.`,
  );
  process.exit(1);
}
