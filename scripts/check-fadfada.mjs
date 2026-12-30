import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const html = readFileSync('fikraty_app/index.html', 'utf8');
const app = readFileSync('fikraty_app/app.js', 'utf8');
const sw = readFileSync('fikraty_app/sw.js', 'utf8');

const ids = [...html.matchAll(/\\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'HTML must not contain duplicate IDs');

const missing = [...new Set(
  [...app.matchAll(/getElementById\\(['"]([^'"]+)['"]\\)/g)]
    .map(match => match[1])
    .filter(id => !ids.includes(id))
)];
assert.deepEqual(missing, [], 'Every statically referenced element ID must exist in HTML');

assert.match(app, /const DB_VERSION = 4;/, 'IndexedDB schema version should be 4');
assert.match(app, /createObjectStore\\('vents'/, 'Venting store must be created');
assert.match(app, /async function renderAll\\(/, 'Main renderer must be async');
assert.match(app, /async function init\\(/, 'Initialization must be async');
assert.match(app, /SpeechRecognition/, 'Speech input fallback must be present');
assert.match(app, /vent-video-experience/, 'Experience video draft action must be present');
assert.match(app, /vent-video-wisdom/, 'General wisdom draft action must be present');
assert.match(html, /ليست مشفّرة/, 'Local-only storage privacy notice must be present');
assert.match(sw, /fikraty-shell-v4/, 'Service worker cache must be versioned for this update');

console.log('Fadfada static checks passed.');
