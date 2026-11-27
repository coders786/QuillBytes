const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

// Run the actual TypeScript export with a tiny fake PDF writer. The data URL
// contains a real PNG header sufficient for the exporter's dimension parser.
const file = path.resolve(__dirname, '../src/lib/instantPdf.ts');
const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const imageCalls = [];
class FakePDF {
  addPage() {}
  addImage(...args) { imageCalls.push(args); }
  output() { return new Blob(['pdf']); }
}
const source = new Module(file, module);
source.filename = file;
source.paths = module.paths;
source.require = (name) => {
  if (name === 'jspdf') return { jsPDF: FakePDF };
  if (name === '@/lib/imageDownscale') return { safeFileName: (s) => s };
  return require(name);
};
source._compile(js, file);
const { buildA4PdfBlob } = source.exports;
function shot(w, h) {
  const bytes = Buffer.alloc(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47]);
  bytes.writeUInt32BE(w, 16); bytes.writeUInt32BE(h, 20);
  return 'data:image/png;base64,' + bytes.toString('base64');
}
test('A4 pages are placed at identical physical dimensions', async () => {
  imageCalls.length = 0;
  await buildA4PdfBlob([shot(1588, 2246), shot(1588, 2246)], 'test');
  assert.equal(imageCalls.length, 2);
  assert.deepEqual(imageCalls.map((x) => x.slice(2, 6)), [[0, 0, 210, 297], [0, 0, 210, 297]]);
});
test('oversized pages are rejected instead of silently shrunk', async () => {
  await assert.rejects(buildA4PdfBlob([shot(1588, 3000)], 'test'), /not A4-sized/);
});
test('empty capture is rejected', async () => {
  await assert.rejects(buildA4PdfBlob([], 'test'), /no rendered pages/);
});
