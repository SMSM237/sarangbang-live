import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { powerPointManifest } from '../site/powerpoint.mjs';

const [room, origin, language = 'ko', extra] = process.argv.slice(2);
if (!room || !origin || extra !== undefined) {
  console.error('사용 방법  node scripts/make-office-manifest.mjs 참여코드 https://운영주소 [ko|en]');
  process.exitCode = 1;
} else {
  try {
    const code = room.trim().toUpperCase();
    const content = await powerPointManifest(code, origin.replace(/\/$/, ''), { language });
    const output = new URL('../dist/office-addin/', import.meta.url);
    const file = new URL(`sarangbang-${code}${language === 'en' ? '-en' : ''}.xml`, output);
    await mkdir(output, { recursive: true });
    await writeFile(file, content, 'utf8');
    console.log(fileURLToPath(file));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
