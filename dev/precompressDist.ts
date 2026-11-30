import { promises as fs } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

// Served by `gzip_static` in `nginx/nginx.conf`, so the file list mirrors its `gzip_types`
const COMPRESSIBLE_EXTENSIONS = new Set([
  '.css', '.js', '.json', '.map', '.svg', '.txt', '.wasm', '.webmanifest', '.html', '.strings',
]);
// Below this size gzip hardly pays off, matching `gzip_min_length`
const MIN_SIZE = 1024;
// Precompression happens once per build, so use the slowest and smallest setting
const GZIP_LEVEL = 9;
// Emoji images alone amount to thousands of incompressible files; compress in bounded batches
const BATCH_SIZE = 32;

async function main() {
  const distPath = path.resolve(process.cwd(), process.argv[2] ?? 'dist');
  const files = await collectFiles(distPath);

  let compressedCount = 0;
  let totalRaw = 0;
  let totalGzipped = 0;

  for (let i = 0; i < files.length; i += BATCH_SIZE) {
    const results = await Promise.all(files.slice(i, i + BATCH_SIZE).map(compressFile));

    for (const result of results) {
      if (!result) continue;
      compressedCount += 1;
      totalRaw += result.rawSize;
      totalGzipped += result.gzippedSize;
    }
  }

  const savedMb = (totalRaw - totalGzipped) / 1024 / 1024;
  // eslint-disable-next-line no-console
  console.log(`Precompressed ${compressedCount} of ${files.length} files, saving ${savedMb.toFixed(1)} MB`);
}

async function collectFiles(dirPath: string): Promise<string[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const entryPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      files.push(...await collectFiles(entryPath));
    } else if (entry.isFile() && COMPRESSIBLE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(entryPath);
    }
  }

  return files;
}

async function compressFile(filePath: string) {
  const contents = await fs.readFile(filePath);
  if (contents.length < MIN_SIZE) return undefined;

  const gzipped = gzipSync(contents, { level: GZIP_LEVEL });
  // A `.gz` that is not smaller would make nginx serve more bytes than the original
  if (gzipped.length >= contents.length) return undefined;

  await fs.writeFile(`${filePath}.gz`, gzipped);

  return { rawSize: contents.length, gzippedSize: gzipped.length };
}

await main();
