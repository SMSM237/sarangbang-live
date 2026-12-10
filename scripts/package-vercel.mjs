import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const raw = process.argv[2];
let worker;
try {
  worker = new URL(raw);
  if (worker.protocol !== 'https:' || worker.origin !== raw || worker.username || worker.password) {
    throw new Error('A bare HTTPS origin is required.');
  }
} catch {
  console.error('사용 방법  node scripts/package-vercel.mjs https://WORKER_HOST');
  process.exit(1);
}

const source = new URL('../site/', import.meta.url);
const target = new URL('../dist/sarangbang-live/', import.meta.url);
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });
const frame = new URL('powerpoint.html', target);
const html = await readFile(frame, 'utf8');
await writeFile(frame, html.replace('<title>','<link rel="preconnect" href="'+worker.origin+'" crossorigin>\n  <title>'));
await writeFile(new URL('config.mjs', target), 'export const API_ORIGIN = ' + JSON.stringify(worker.origin) + ';\n');
console.log('Vercel 배포 파일  ' + fileURLToPath(target));
