// Flags PRs over about 400 changed lines of source. Tests, fixtures, recordings, docs, generated
// files and lockfiles don't count: they're cheap to review and must never be split away from the
// code they cover. It warns rather than fails; a bigger PR says why in its description.
import { execFileSync } from "node:child_process";

const [base, head] = process.argv.slice(2);
const LIMIT = 400;
const ignored = [
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)LICENSE$/,
  /\.mdx?$/,
  /^docs\//,
  /^\.changeset\//,
  /(^|\/)generated\//,
  /\.snap$/,
  /\.test\.tsx?$/,
  /(^|\/)(test|tests|__tests__|fixtures|__recordings__)\//,
];

const numstat = execFileSync("git", ["diff", "--numstat", `${base}...${head}`], {
  encoding: "utf8",
});
let total = 0;
for (const line of numstat.trim().split("\n").filter(Boolean)) {
  const [added, removed, file] = line.split("\t");
  if (added === "-" || ignored.some((re) => re.test(file))) continue;
  total += Number(added) + Number(removed);
}

console.log(
  `Changed source lines (excluding tests, fixtures, docs, generated files and lockfiles): ${total}`,
);
if (total > LIMIT) {
  console.log(
    `::warning title=Large PR::${total} changed lines, over the ~${LIMIT} guideline. ` +
      `Say why in the description, or split it by behaviour into dependent PRs (keep tests with their code).`,
  );
}
