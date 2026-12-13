import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const srcDocs = path.resolve(siteRoot, '..', 'v5notes-docs');
const destDocs = path.resolve(siteRoot, 'public', 'docs');

if (!fs.existsSync(srcDocs)) {
  console.warn(`[sync-docs] 跳过：未找到文档目录 ${srcDocs}`);
  process.exit(0);
}

fs.rmSync(destDocs, { recursive: true, force: true });
fs.cpSync(srcDocs, destDocs, {
  recursive: true,
  filter: (src) => {
    if (path.basename(src) === '.DS_Store') return false;
    return true;
  },
});

const docBrand = path.join(destDocs, 'assets', 'brand');
fs.mkdirSync(docBrand, { recursive: true });
fs.copyFileSync(
  path.resolve(siteRoot, 'public', 'assets', 'brand', 'brand-icon.png'),
  path.join(docBrand, 'brand-icon.png'),
);

console.log(`[sync-docs] 已同步 ${srcDocs} -> ${destDocs}`);
