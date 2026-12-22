/**
 * Jest transform for ESM-only dependencies (NestJS 12 and others publish `"type": "module"` packages).
 *
 * The API itself runs as CommonJS and loads them with Node's native require(esm) (Node >= 22.12).
 * Jest's module runtime only supports require(esm) on Node >= 24.9; on older Node it hands the file to
 * the configured transform instead. CI and the Docker images run Node 22, so ESM files from
 * node_modules are transpiled to CommonJS here. CommonJS files are returned unchanged.
 */
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const ts = require('typescript');

const packageTypeByDir = new Map();

/** Module type that Node applies to `.js` files in `dir`: the `type` of the nearest package.json. */
function packageType(dir) {
  if (packageTypeByDir.has(dir)) return packageTypeByDir.get(dir);
  let type = 'commonjs';
  try {
    type = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).type ?? 'commonjs';
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(dir);
    type = parent === dir ? 'commonjs' : packageType(parent);
  }
  packageTypeByDir.set(dir, type);
  return type;
}

function isEsm(filename) {
  if (filename.endsWith('.mjs')) return true;
  if (filename.endsWith('.cjs')) return false;
  return packageType(path.dirname(filename)) === 'module';
}

module.exports = {
  process(source, filename) {
    if (!isEsm(filename)) return { code: source };
    const cjsSource = source
      // A top-level `const require = createRequire(import.meta.url)` would redeclare the `require`
      // parameter of the CommonJS module wrapper; that wrapper `require` already resolves from this file.
      .replace(
        /^(?:const|let|var)\s+require\s*=\s*createRequire\(\s*import\.meta\.url\s*\);?[ \t]*$/gm,
        '',
      )
      .replace(/\bimport\.meta\.url\b/g, "require('node:url').pathToFileURL(__filename).href")
      .replace(/\bimport\.meta\.filename\b/g, '__filename')
      .replace(/\bimport\.meta\.dirname\b/g, '__dirname');
    const { outputText } = ts.transpileModule(cjsSource, {
      fileName: filename,
      compilerOptions: {
        allowJs: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        inlineSourceMap: true,
      },
    });
    return { code: outputText };
  },
  getCacheKey(source, filename) {
    return createHash('sha256')
      .update(ts.version)
      .update('\0')
      .update(filename)
      .update('\0')
      .update(source)
      .digest('hex');
  },
};
