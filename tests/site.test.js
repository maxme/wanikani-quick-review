// Consistency checks of the site files: what the service worker caches, what the page loads and what
// GitHub Pages publishes must stay in sync.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

const swFiles = () => {
  const list = read('sw.js').match(/const APP_FILES = \[([\s\S]*?)\];/)[1];
  return [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
};

describe('service worker', () => {
  it('caches every module of js/', () => {
    const modules = readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`);
    const cached = swFiles();
    for (const file of modules) assert.ok(cached.includes(file), `${file} is not in APP_FILES of sw.js`);
  });

  it('only lists files that exist', () => {
    for (const file of swFiles().filter((f) => f !== './')) {
      assert.ok(existsSync(new URL(file, root)), `${file} is listed in sw.js but does not exist`);
    }
  });

  it('caches the icons of the manifest', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'));
    const cached = swFiles();
    for (const icon of manifest.icons) assert.ok(cached.includes(icon.src), `${icon.src} is not cached`);
  });
});

describe('index.html', () => {
  it('only references local files that exist', () => {
    const html = read('index.html');
    const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u));
    assert.ok(refs.length > 0);
    for (const ref of refs) assert.ok(existsSync(new URL(ref, root)), `${ref} is referenced but missing`);
  });

  it('has every element the scripts look up by id', () => {
    const html = read('index.html');
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const file of readdirSync(new URL('js/', root))) {
      for (const [, id] of read(`js/${file}`).matchAll(/\$\('#([a-z0-9-]+)'\)/g)) {
        assert.ok(ids.has(id), `#${id} (used in js/${file}) is not in index.html`);
      }
    }
  });
});

describe('GitHub Pages workflow', () => {
  it('publishes every file the service worker caches', () => {
    const copy = read('.github/workflows/pages.yml').match(/cp -r ([^\n]+) _site\//)[1].split(/\s+/);
    for (const file of swFiles().filter((f) => f !== './')) {
      const top = file.split('/')[0];
      assert.ok(copy.includes(top), `${top} is not copied to the site by pages.yml`);
    }
    assert.ok(copy.includes('sw.js'), 'sw.js is not published');
  });
});
