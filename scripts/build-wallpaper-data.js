import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'src/assets/wallpapers/wallpapers.json');
const outputPath = path.join(root, 'dist-electron/newtab-wallpapers.js');
const wallpapers = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
if (!Array.isArray(wallpapers) || wallpapers.length === 0 || wallpapers.some((item) =>
  typeof item.file !== 'string' || typeof item.name !== 'string' || typeof item.location !== 'string' || typeof item.source !== 'string'
)) throw new Error('Invalid wallpaper metadata.');

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `window.baginWallpapers = Object.freeze(${JSON.stringify(wallpapers)});\n`);
