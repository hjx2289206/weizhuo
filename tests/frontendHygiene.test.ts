import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results.sort();
}

function relativeToRoot(filePath: string): string {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function linearizeChannel(channel255: number): number {
  const c = channel255 / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function hexLuminance(hex: string): number {
  const match = hex.trim().match(/^#([0-9a-f]{6})$/i);
  assert.ok(match, `Expected 6-digit hex color, got: ${hex}`);
  const value = match[1]!;
  const r = linearizeChannel(Number.parseInt(value.slice(0, 2), 16));
  const g = linearizeChannel(Number.parseInt(value.slice(2, 4), 16));
  const b = linearizeChannel(Number.parseInt(value.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = hexLuminance(hexA);
  const lumB = hexLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

interface StyleBlock {
  file: string;
  content: string;
}

function collectStyleBlocks(): { vueFiles: string[]; styleBlocks: StyleBlock[] } {
  const files = walkFiles(SRC_DIR);
  const vueFiles: string[] = [];
  const styleBlocks: StyleBlock[] = [];

  for (const file of files) {
    const rel = relativeToRoot(file);
    if (file.endsWith('.css')) {
      styleBlocks.push({ file: rel, content: fs.readFileSync(file, 'utf8') });
    } else if (file.endsWith('.vue')) {
      vueFiles.push(rel);
      const { descriptor } = parse(fs.readFileSync(file, 'utf8'), { filename: rel });
      for (const block of descriptor.styles) {
        styleBlocks.push({ file: rel, content: block.content });
      }
    }
  }
  return { vueFiles, styleBlocks };
}

test('design tokens exist, load first in main.ts, and meet WCAG AA ink contrast on paper', () => {
  const tokensPath = path.join(SRC_DIR, 'styles', 'tokens.css');
  assert.equal(fs.existsSync(tokensPath), true, 'src/styles/tokens.css must exist');
  const tokensCss = fs.readFileSync(tokensPath, 'utf8');

  const mainPath = path.join(SRC_DIR, 'main.ts');
  const mainTs = fs.readFileSync(mainPath, 'utf8');
  const cssImports = [...mainTs.matchAll(/import\s+['"]([^'"]+\.css)['"]/g)].map((m) => m[1]);
  assert.equal(cssImports[0], './styles/tokens.css', 'tokens.css must be the first CSS import in src/main.ts');

  const tokenValue = (name: string): string => {
    const match = tokensCss.match(new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`));
    assert.ok(match, `Missing hex token ${name} in tokens.css`);
    return match[1]!;
  };

  const paper = tokenValue('--surface-paper');
  for (const inkToken of ['--ink-primary', '--ink-secondary', '--ink-muted', '--ink-subtle']) {
    const ink = tokenValue(inkToken);
    const ratio = contrastRatio(ink, paper);
    assert.ok(
      ratio >= 4.5,
      `${inkToken} (${ink}) on --surface-paper (${paper}) contrast ${ratio.toFixed(2)} < 4.5`,
    );
  }
});

test('src CSS and Vue <style> blocks avoid sub-10px fonts, magic z-index values, and unloaded font names', () => {
  const { styleBlocks } = collectStyleBlocks();
  const smallFonts: string[] = [];
  const magicZIndexes: string[] = [];
  const unloadedFonts: string[] = [];

  for (const { file, content } of styleBlocks) {
    const clean = content.replace(/\/\*[\s\S]*?\*\//g, '');

    for (const match of clean.matchAll(/font-size\s*:\s*([^;}\n]+)/gi)) {
      const value = match[1]!.trim();
      const px = value.match(/^(\d+(?:\.\d+)?)px$/i);
      if (px && Number(px[1]) > 0 && Number(px[1]) <= 10) {
        smallFonts.push(`${file}: font-size: ${value}`);
      }
    }

    for (const match of clean.matchAll(/z-index\s*:\s*([^;}\n]+)/gi)) {
      const value = match[1]!.trim();
      const allowed = /^(?:0|-1|auto|var\([^)]+\)|calc\([^;}\n]+\))$/i.test(value);
      if (!allowed) {
        magicZIndexes.push(`${file}: z-index: ${value}`);
      }
    }

    if (file !== 'src/styles/tokens.css') {
      for (const fontName of ['Songti SC', 'Noto Serif SC', 'Inter']) {
        if (new RegExp(`\\b${fontName}\\b`).test(clean)) {
          unloadedFonts.push(`${file}: ${fontName}`);
        }
      }
    }
  }

  assert.deepEqual(smallFonts, [], `Found non-zero font-size <= 10px:\n${smallFonts.join('\n')}`);
  assert.deepEqual(magicZIndexes, [], `Found non-token magic z-index:\n${magicZIndexes.join('\n')}`);
  assert.deepEqual(unloadedFonts, [], `Found raw unloaded font names outside tokens.css:\n${unloadedFonts.join('\n')}`);
});

test('every Vue SFC has at most one <style> block and key SFCs parse with zero compiler errors', () => {
  const { vueFiles } = collectStyleBlocks();
  const multiStyleFiles: string[] = [];

  for (const rel of vueFiles) {
    const { descriptor } = parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'), { filename: rel });
    if (descriptor.styles.length > 1) {
      multiStyleFiles.push(`${rel} (${descriptor.styles.length} <style> blocks)`);
    }
  }
  assert.deepEqual(multiStyleFiles, [], `Found Vue SFCs with >1 <style> block:\n${multiStyleFiles.join('\n')}`);

  const keySfcs = [
    'src/App.vue',
    'src/components/BoardGameShell.vue',
    'src/components/TabletInviteDialog.vue',
    'src/components/TabletControlsDialog.vue',
    'src/screens/ChessScreen.vue',
    'src/screens/XiangqiScreen.vue',
    'src/screens/StoneScreen.vue',
    'src/screens/ReversiScreen.vue',
    'src/screens/JunqiScreen.vue',
  ];

  for (const rel of keySfcs) {
    const full = path.join(ROOT, rel);
    assert.equal(fs.existsSync(full), true, `Missing key SFC: ${rel}`);
    const { errors } = parse(fs.readFileSync(full, 'utf8'), { filename: rel });
    assert.deepEqual(errors, [], `SFC parse errors in ${rel}: ${errors.map((e) => e.message).join('; ')}`);
  }
});
