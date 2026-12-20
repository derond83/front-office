#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const { evaluate } = require("../js/decision-replay");
try {
  const [journal, finals, ...extra] = process.argv.slice(2);
  if (!journal || !finals || extra.length) throw new Error("Usage: node scripts/grade-decisions.js <private-export.json> <verified-finals.json>");
  const rows = JSON.parse(fs.readFileSync(journal, "utf8"));
  const outcomes = JSON.parse(fs.readFileSync(finals, "utf8"));
  if (!Array.isArray(rows) || !outcomes || typeof outcomes !== "object" ||
      ["nba", "nfl"].some(s => outcomes[s] != null && !Array.isArray(outcomes[s]))) throw new Error("Invalid input shape.");
  console.log(JSON.stringify(evaluate(rows, outcomes), null, 2));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
