#!/usr/bin/env node
// Fails when CodeQL SARIF results contain findings that GitHub code scanning blocks on by default:
// security alerts with severity high or critical (security-severity >= 7.0) and any error-level result.
// Used by .github/workflows/codeql.yml when SARIF cannot be uploaded (private repository without GHAS).
// Reviewed false positives are listed in .github/codeql/dismissed-alerts.json (the equivalent of
// dismissing an alert in the code scanning UI): each entry needs a rule, an exact path and a reason.
// Dismissed results are still printed, and a dismissal that no longer matches anything fails the gate
// on full analyses (push / schedule). Pull-request analyses are diff-informed and only report alerts in
// changed code, so there an unmatched dismissal is only a warning.
// Usage: node scripts/codeql-gate.mjs <directory-with-sarif-files> [dismissals-json]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const dismissalsFile = process.argv[3] ?? '.github/codeql/dismissed-alerts.json';
if (!dir) {
  console.error('usage: codeql-gate.mjs <sarif-directory> [dismissals-json]');
  process.exit(2);
}

const dismissals = existsSync(dismissalsFile)
  ? JSON.parse(readFileSync(dismissalsFile, 'utf8')).map((d) => ({ ...d, used: false }))
  : [];
for (const d of dismissals) {
  if (!d.rule || !d.path || !d.reason) {
    console.error(`::error file=${dismissalsFile}::Each dismissal needs rule, path and reason.`);
    process.exit(2);
  }
}

const files = readdirSync(dir).filter((f) => f.endsWith('.sarif'));
if (files.length === 0) {
  console.error(
    `::error::No SARIF files found in ${dir}; the CodeQL analysis did not produce results.`,
  );
  process.exit(1);
}

let total = 0;
const blocking = [];
const dismissed = [];
for (const file of files) {
  const sarif = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  for (const run of sarif.runs ?? []) {
    const rules = new Map();
    for (const rule of run.tool?.driver?.rules ?? []) rules.set(rule.id, rule);
    for (const ext of run.tool?.extensions ?? []) {
      for (const rule of ext.rules ?? []) rules.set(rule.id, rule);
    }
    for (const result of run.results ?? []) {
      total++;
      const rule = rules.get(result.ruleId) ?? {};
      const severity = Number.parseFloat(rule.properties?.['security-severity'] ?? '');
      const level = result.level ?? rule.defaultConfiguration?.level ?? 'warning';
      if ((Number.isFinite(severity) && severity >= 7.0) || level === 'error') {
        const loc = result.locations?.[0]?.physicalLocation;
        const finding = {
          rule: result.ruleId,
          severity: Number.isFinite(severity) ? severity : null,
          level,
          file: loc?.artifactLocation?.uri,
          line: loc?.region?.startLine,
          message: result.message?.text,
        };
        const dismissal = dismissals.find(
          (d) => d.rule === finding.rule && d.path === finding.file,
        );
        if (dismissal) {
          dismissal.used = true;
          dismissed.push({ ...finding, reason: dismissal.reason });
        } else {
          blocking.push(finding);
        }
      }
    }
  }
}

const stale = dismissals.filter((d) => !d.used);
const partialAnalysis = process.env.GITHUB_EVENT_NAME === 'pull_request';
console.log(
  `CodeQL results: ${total} total, ${blocking.length} blocking, ${dismissed.length} dismissed as reviewed false positives.`,
);
for (const d of dismissed) {
  console.log(`::notice file=${d.file},line=${d.line ?? 1}::Dismissed [${d.rule}]: ${d.reason}`);
}
for (const d of stale) {
  console.log(
    `::${partialAnalysis ? 'warning' : 'error'} file=${dismissalsFile}::Dismissal for [${d.rule}] in ${d.path} matches no finding${partialAnalysis ? ' in this diff-informed pull request analysis' : '; remove it'}.`,
  );
}
for (const b of blocking) {
  const sev = b.severity === null ? b.level : `security-severity ${b.severity}`;
  console.log(`::error file=${b.file},line=${b.line ?? 1}::[${b.rule}] (${sev}) ${b.message}`);
}
process.exit(blocking.length > 0 || (stale.length > 0 && !partialAnalysis) ? 1 : 0);
