#!/usr/bin/env node
// Backcast is written in US English. This fails on British spellings in the docs, the UI copy, the
// READMEs and code comments, so they can't come back. It reads every file git tracks except the
// ones listed in SKIPPED, and matches whole words, any case.
//
// A spelling that belongs to someone else (a library's or a platform's own name for something, such
// as GitHub's "cancelled" conclusion) is allowed on a line with the comment `us-english-ignore`, and
// GitHub Actions' `cancelled()` function is never matched.
// Run: node scripts/us-english.mjs [files...]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// -ise and -yse stems: each also matches the -ize forms' usual endings (s, d, r, rs, ing, ation...).
const ISE = [
  "acclimatis",
  "agonis",
  "amortis",
  "analys",
  "annualis",
  "anonymis",
  "apologis",
  "authoris",
  "capitalis",
  "categoris",
  "centralis",
  "characteris",
  "civilis",
  "colonis",
  "commercialis",
  "contextualis",
  "criticis",
  "customis",
  "decentralis",
  "demonetis",
  "deserialis",
  "digitis",
  "economis",
  "emphasis",
  "energis",
  "equalis",
  "finalis",
  "formalis",
  "fraternis",
  "generalis",
  "globalis",
  "harmonis",
  "hospitalis",
  "humanis",
  "idealis",
  "immunis",
  "incentivis",
  "initialis",
  "internationalis",
  "itemis",
  "jeopardis",
  "legalis",
  "legitimis",
  "liberalis",
  "localis",
  "materialis",
  "maximis",
  "memoris",
  "minimis",
  "mobilis",
  "modernis",
  "monetis",
  "neutralis",
  "normalis",
  "optimis",
  "organis",
  "paralys",
  "penalis",
  "personalis",
  "polaris",
  "popularis",
  "prioritis",
  "publicis",
  "randomis",
  "rationalis",
  "realis",
  "recategoris",
  "recognis",
  "regularis",
  "reorganis",
  "sanitis",
  "scrutinis",
  "sensitis",
  "serialis",
  "socialis",
  "specialis",
  "stabilis",
  "standardis",
  "sterilis",
  "subsidis",
  "summaris",
  "symbolis",
  "sympathis",
  "synchronis",
  "systematis",
  "theoris",
  "tokenis",
  "trivialis",
  "unauthoris",
  "uncategoris",
  "unorganis",
  "unrecognis",
  "utilis",
  "visualis",
];
// The ending after the stem: -ise, -ises, -ised, -iser(s), -ising, -isation(s), -yse, -ysed...
const ISE_ENDINGS = "(?:e|es|ed|er|ers|ing|ation|ations|able)";
// "analyses" is also the plural of the noun, spelled the same in US English.
const NOUN_SAFE = new Set(["analys"]);

// Whole words, any case: the British spelling and its usual inflections.
const WORDS = [
  "acknowledgement",
  "acknowledgements",
  "aeroplane",
  "ageing",
  "aluminium",
  "amongst",
  "analogue",
  "armour",
  "artefact",
  "artefacts",
  "behaviour",
  "behaviours",
  "behavioural",
  "cancelled",
  "cancelling",
  "catalogue",
  "catalogues",
  "catalogued",
  "centre",
  "centres",
  "centred",
  "cheque",
  "cheques",
  "colour",
  "colours",
  "coloured",
  "colouring",
  "colourful",
  "counsellor",
  "defence",
  "endeavour",
  "endeavours",
  "enquiry",
  "enquiries",
  "enrolment",
  "favour",
  "favours",
  "favoured",
  "favourite",
  "favourites",
  "favourable",
  "fibre",
  "flavour",
  "flavours",
  "flavoured",
  "fulfil",
  "fulfils",
  "fulfilment",
  "grey",
  "greyed",
  "harbour",
  "honour",
  "honours",
  "honoured",
  "humour",
  "instalment",
  "instalments",
  "jewellery",
  "judgement",
  "judgements",
  "labelled",
  "unlabelled",
  "labelling",
  "labour",
  "learnt",
  "levelled",
  "levelling",
  "licence",
  "licences",
  "litre",
  "litres",
  "manoeuvre",
  "meagre",
  "modelled",
  "modelling",
  "mould",
  "neighbour",
  "neighbours",
  "neighbouring",
  "odour",
  "offence",
  "practise",
  "practised",
  "practising",
  "programme",
  "programmes",
  "rumour",
  "sceptical",
  "signalled",
  "signalling",
  "skilful",
  "sombre",
  "spelt",
  "storey",
  "theatre",
  "totalled",
  "totalling",
  "travelled",
  "travelling",
  "traveller",
  "tyre",
  "vapour",
  "whilst",
  "wilful",
];

const pattern = new RegExp(`\\b(?:${WORDS.join("|")}|(?:${ISE.join("|")})${ISE_ENDINGS})\\b`, "gi");
// GitHub Actions' own function, `cancelled()`, in a workflow's `if:`.
const isCall = (word, line, index) =>
  word === "cancelled" && line.slice(index + word.length).startsWith("()");
const isNoun = (word) =>
  [...NOUN_SAFE].some((stem) => new RegExp(`^${stem}(?:is|es)$`, "i").test(word));

// Not checked: other people's words (recorded API responses, fixtures, lockfiles, license texts),
// released history (changelogs), migrations already applied, and binaries.
const SKIPPED = [
  /(^|\/)CHANGELOG\.md$/,
  /(^|\/)LICENSE(\.\w+)?$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)(fixtures|recordings|__recordings__)\//,
  /^packages\/db\/migrations\//,
  /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|pdf|zip|gz|csv|sql\.gz)$/i,
  /^scripts\/us-english\.(mjs|test\.ts)$/,
];

const files =
  process.argv.length > 2
    ? process.argv.slice(2)
    : execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);

let found = 0;
for (const file of files) {
  if (SKIPPED.some((skip) => skip.test(file))) continue;
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;
  text.split("\n").forEach((line, i) => {
    if (line.includes("us-english-ignore")) return;
    for (const match of line.matchAll(pattern)) {
      if (isNoun(match[0]) || isCall(match[0], line, match.index)) continue;
      found++;
      console.log(`${file}:${i + 1}:${match.index + 1}: "${match[0]}" is British spelling`);
    }
  });
}
if (found > 0) {
  console.error(
    `\n${found} British spelling${found === 1 ? "" : "s"}. Backcast is written in US English.`,
  );
  process.exit(1);
}
