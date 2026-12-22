#!/usr/bin/env node
// Fails when CodeQL SARIF results contain findings that GitHub code scanning blocks on by default:
// security alerts with severity high or critical (security-severity >= 7.0) and any error-level result.
// Used by .github/workflows/codeql.yml when SARIF cannot be uploaded (private repository without GHAS).
// Usage: node scripts/codeql-gate.mjs <directory-with-sarif-files>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: codeql-gate.mjs <sarif-directory>');
  process.exit(2);
}

const files = readdirSync(dir).filter((f) => f.endsWith('.sarif'));
if (files.length === 0) {
  console.error(`::error::No SARIF files found in ${dir}; the CodeQL analysis did not produce results.`);
  process.exit(1);
}

let total = 0;
const blocking = [];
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
        blocking.push({
          rule: result.ruleId,
          severity: Number.isFinite(severity) ? severity : null,
          level,
          file: loc?.artifactLocation?.uri,
          line: loc?.region?.startLine,
          message: result.message?.text,
        });
      }
    }
  }
}

console.log(`CodeQL results: ${total} total, ${blocking.length} blocking.`);
for (const b of blocking) {
  const sev = b.severity === null ? b.level : `security-severity ${b.severity}`;
  console.log(`::error file=${b.file},line=${b.line ?? 1}::[${b.rule}] (${sev}) ${b.message}`);
}
process.exit(blocking.length > 0 ? 1 : 0);
