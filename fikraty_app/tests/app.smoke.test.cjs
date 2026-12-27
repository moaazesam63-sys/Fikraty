const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { JSDOM } = require('jsdom');
const { indexedDB, IDBKeyRange } = require('fake-indexeddb');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, message) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await wait(20);
  }
  assert.fail(message || 'Timed out waiting for the app');
}
function setValue(dom, id, value) {
  const element = dom.window.document.getElementById(id);
  element.value = value;
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}
function submit(dom, id) {
  const form = dom.window.document.getElementById(id);
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}
function click(dom, selector) {
  const element = dom.window.document.querySelector(selector);
  assert.ok(element, `Missing clickable element: ${selector}`);
  element.click();
}
async function readAll(name) {
  const open = indexedDB.open('fikraty-local', 3);
  const db = await new Promise((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const values = await new Promise((resolve, reject) => {
    const request = db.transaction(name, 'readonly').objectStore(name).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return values;
}
function launchApp(Recognition) {
  const dom = new JSDOM(html, {
    url: 'https://fikraty.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  Object.defineProperty(dom.window, 'indexedDB', { value: indexedDB, configurable: true });
  Object.defineProperty(dom.window, 'IDBKeyRange', { value: IDBKeyRange, configurable: true });
  if (Recognition) Object.defineProperty(dom.window, 'SpeechRecognition', { value: Recognition, configurable: true });
  dom.window.crypto.randomUUID = randomUUID;
  dom.window.confirm = () => true;
  dom.window.scrollTo = () => {};
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  dom.window.__fikratyReady = new Promise(resolve => dom.window.addEventListener('fikraty:ready', resolve, { once: true }));
  dom.window.eval(appSource);
  return dom;
}

test('core ideas, links, projects, tasks, and reload persistence', async t => {
  const dom = launchApp();
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  await dom.window.__fikratyReady;
  assert.equal(doc.getElementById('ideas-count').textContent, '0', 'App did not initialize');

  // Create two ideas, then make their relationship reciprocal through the edit form.
  setValue(dom, 'idea-title', 'فكرة أولى');
  setValue(dom, 'idea-notes', 'تفاصيل أولى');
  submit(dom, 'idea-form');
  await until(() => doc.querySelectorAll('#all-ideas .idea-card').length === 1, 'First idea was not rendered');

  setValue(dom, 'quick-capture-text', 'فكرة ثانية\nتفاصيل سريعة');
  submit(dom, 'quick-capture-form');
  await until(() => doc.querySelectorAll('#all-ideas .idea-card').length === 2, 'Quick capture did not save');

  const ideasBeforeLink = await readAll('ideas');
  const firstIdea = ideasBeforeLink.find(item => item.title === 'فكرة أولى');
  const secondIdea = ideasBeforeLink.find(item => item.title === 'فكرة ثانية');
  assert.ok(firstIdea && secondIdea);

  click(dom, `#all-ideas [data-action="edit"][data-id="${firstIdea.id}"]`);
  await until(() => doc.getElementById('idea-id').value === firstIdea.id, 'Idea edit form did not open');
  const related = doc.getElementById('idea-related');
  Array.from(related.options).find(option => option.value === secondIdea.id).selected = true;
  submit(dom, 'idea-form');
  await until(async () => (await readAll('ideas')).find(item => item.id === firstIdea.id)?.relatedIds?.includes(secondIdea.id), 'Idea relationship was not saved');

  let ideas = await readAll('ideas');
  assert.ok(ideas.find(item => item.id === secondIdea.id).relatedIds.includes(firstIdea.id), 'Related idea link must be reciprocal');

  // Create and edit a project linked to the second idea.
  const projectIdeas = doc.getElementById('project-ideas');
  Array.from(projectIdeas.options).find(option => option.value === secondIdea.id).selected = true;
  setValue(dom, 'project-title', 'مشروع تجريبي');
  setValue(dom, 'project-description', 'وصف المشروع');
  submit(dom, 'project-form');
  await until(async () => (await readAll('projects')).length === 1, 'Project was not saved');

  let projects = await readAll('projects');
  const project = projects[0];
  assert.ok(project.ideaIds.includes(secondIdea.id));
  click(dom, `[data-edit-project="${project.id}"]`);
  await until(() => doc.getElementById('project-id').value === project.id, 'Project edit form did not open');
  setValue(dom, 'project-title', 'مشروع بعد التعديل');
  submit(dom, 'project-form');
  await until(async () => (await readAll('projects')).find(item => item.id === project.id)?.title === 'مشروع بعد التعديل', 'Project edit did not persist');

  // Create and edit a task linked to the project and idea.
  setValue(dom, 'task-title', 'مهمة تجريبية');
  setValue(dom, 'task-notes', 'قبل التعديل');
  doc.getElementById('task-project').value = project.id;
  doc.getElementById('task-idea').value = secondIdea.id;
  submit(dom, 'task-form');
  await until(async () => (await readAll('tasks')).length === 1, 'Task was not saved');

  let tasks = await readAll('tasks');
  const task = tasks[0];
  click(dom, `[data-edit-task="${task.id}"]`);
  await until(() => doc.getElementById('task-id').value === task.id, 'Task edit form did not open');
  setValue(dom, 'task-notes', 'بعد التعديل');
  submit(dom, 'task-form');
  await until(async () => (await readAll('tasks')).find(item => item.id === task.id)?.notes === 'بعد التعديل', 'Task edit did not persist');

  // Deleting an idea must unlink it from other ideas, projects, and tasks.
  click(dom, `#all-ideas [data-action="delete"][data-id="${secondIdea.id}"]`);
  await until(async () => !(await readAll('ideas')).some(item => item.id === secondIdea.id), 'Idea was not deleted');
  ideas = await readAll('ideas');
  projects = await readAll('projects');
  tasks = await readAll('tasks');
  assert.ok(!ideas.find(item => item.id === firstIdea.id).relatedIds.includes(secondIdea.id));
  assert.ok(!projects.find(item => item.id === project.id).ideaIds.includes(secondIdea.id));
  assert.equal(tasks.find(item => item.id === task.id).ideaId, '');

  // Deleting a project must retain its tasks and clear only their project reference.
  click(dom, `[data-delete-project="${project.id}"]`);
  await until(async () => !(await readAll('projects')).some(item => item.id === project.id), 'Project was not deleted');
  tasks = await readAll('tasks');
  assert.equal(tasks.length, 1, 'Deleting a project must not delete its tasks');
  assert.equal(tasks[0].projectId, '');

  // A fresh app instance must render the same local records after reload.
  const reloaded = launchApp();
  t.after(() => reloaded.window.close());
  await reloaded.window.__fikratyReady;
  await until(() => reloaded.window.document.querySelectorAll('#all-ideas .idea-card').length === 1, 'Ideas did not survive reload');
  await until(() => reloaded.window.document.querySelectorAll('#tasks-list .task-card').length === 1, 'Tasks did not survive reload');
});


test('offline shell manifest and precache assets are consistent', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'فكرتي');
  assert.equal(manifest.lang, 'ar');
  assert.equal(manifest.dir, 'rtl');

  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const cacheName = sw.match(/const CACHE_NAME = '([^']+)'/)?.[1];
  assert.ok(cacheName, 'Service worker cache version is declared');
  assert.match(cacheName, /^fikraty-shell-v\d+$/);

  const precacheMatch = sw.match(/const APP_FILES = \[(.*?)\];/s);
  assert.ok(precacheMatch, 'Service worker precache list is declared');
  const precacheFiles = [...precacheMatch[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.ok(precacheFiles.includes('./index.html'));
  assert.ok(precacheFiles.includes('./styles.css'));
  assert.ok(precacheFiles.includes('./app.js'));
  assert.ok(precacheFiles.includes('./manifest.webmanifest'));
  for (const file of precacheFiles) {
    const localPath = path.resolve(root, file.startsWith('./') ? file.slice(2) : file);
    assert.ok(fs.existsSync(localPath), `Precache asset is missing: ${file}`);
  }
});


test('voice input falls back to writing when speech recognition is unavailable', async t => {
  const dom = launchApp();
  t.after(() => dom.window.close());
  await dom.window.__fikratyReady;
  const button = dom.window.document.getElementById('voice-idea-btn');
  const status = dom.window.document.getElementById('voice-status');
  assert.equal(button.disabled, true);
  assert.match(button.textContent, /غير مدعوم/);
  assert.match(status.textContent, /يمكنك استخدام الكتابة/);
});

test('voice input appends final Arabic transcription without replacing existing notes', async t => {
  let recognition;
  class FakeRecognition {
    constructor() { recognition = this; }
    start() { this.onstart?.(); }
    stop() { this.onend?.(); }
  }

  const dom = launchApp(FakeRecognition);
  t.after(() => dom.window.close());
  await dom.window.__fikratyReady;
  const doc = dom.window.document;
  const button = doc.getElementById('voice-idea-btn');
  const notes = doc.getElementById('idea-notes');
  const status = doc.getElementById('voice-status');

  assert.equal(recognition.lang, 'ar-EG');
  assert.equal(recognition.continuous, false);
  assert.equal(recognition.interimResults, false);

  notes.value = 'ملاحظات مكتوبة';
  click(dom, '#voice-idea-btn');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.match(status.textContent, /جارٍ الاستماع/);

  const finalResult = [{ transcript: 'فكرة أريد تسجيلها' }];
  finalResult.isFinal = true;
  recognition.onresult({ resultIndex: 0, results: [finalResult] });
  assert.equal(notes.value, 'ملاحظات مكتوبة\nفكرة أريد تسجيلها');
  assert.match(status.textContent, /أُضيف النص/);

  recognition.onerror({ error: 'network' });
  assert.match(status.textContent, /تعذر الاتصال بخدمة التعرف على الكلام/);
  assert.equal(notes.value, 'ملاحظات مكتوبة\nفكرة أريد تسجيلها');
  click(dom, '#voice-idea-btn');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(button.textContent, '🎙 إدخال صوتي');
});


test('weekly report reflects ideas, projects, new tasks, and completed tasks', async t => {
  const reset = indexedDB.deleteDatabase('fikraty-local');
  await new Promise((resolve, reject) => { reset.onsuccess = resolve; reset.onerror = () => reject(reset.error); reset.onblocked = () => reject(new Error('Database reset was blocked by an open test connection')); });
  const dom = launchApp();
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  await dom.window.__fikratyReady;

  setValue(dom, 'idea-title', 'فكرة التقرير الأسبوعي');
  submit(dom, 'idea-form');
  await until(async () => (await readAll('ideas')).length === 1, 'Idea for weekly report was not saved');

  setValue(dom, 'project-title', 'مشروع التقرير الأسبوعي');
  submit(dom, 'project-form');
  await until(async () => (await readAll('projects')).length === 1, 'Project for weekly report was not saved');

  setValue(dom, 'task-title', 'مهمة التقرير الأسبوعي');
  submit(dom, 'task-form');
  await until(async () => (await readAll('tasks')).length === 1, 'Task for weekly report was not saved');

  const task = (await readAll('tasks'))[0];
  click(dom, `[data-toggle-task="${task.id}"]`);
  await until(async () => (await readAll('tasks'))[0]?.status === 'done', 'Task completion was not saved');

  click(dom, '[data-view="reports"]');
  await until(() => {
    const values = Array.from(doc.querySelectorAll('#reports-content .report-card strong')).map(node => node.textContent);
    return values.length === 4 && values.every(value => value === '1');
  }, 'Weekly report did not reflect all four saved records');
  const values = Array.from(doc.querySelectorAll('#reports-content .report-card strong')).map(node => node.textContent);
  assert.deepEqual(values, ['1', '1', '1', '1']);
  assert.match(doc.getElementById('reports-content').textContent, /الأسبوع الحالي/);
});


test('encrypted backup round-trips and rejects an incorrect passphrase', async t => {
  const { webcrypto } = require('node:crypto');
  const dom = launchApp();
  t.after(() => dom.window.close());
  Object.defineProperty(dom.window.crypto, 'subtle', { value: webcrypto.subtle, configurable: true });
  const { TextEncoder, TextDecoder } = require('node:util');
  dom.window.TextEncoder = TextEncoder;
  dom.window.TextDecoder = TextDecoder;
  await dom.window.__fikratyReady;
  const payload = {format:'fikraty-backup',version:1,exportedAt:new Date().toISOString(),data:{
    ideas:[{id:'idea-1',title:'فكرة'}],projects:[{id:'project-1',title:'مشروع'}],tasks:[{id:'task-1',title:'مهمة'}]
  }};
  const envelope = await dom.window.FikratyBackup.encryptBackupData(payload, 'عبارة مرور اختبار قوية 123');
  assert.equal(envelope.format, 'fikraty-encrypted-backup');
  const restored = await dom.window.FikratyBackup.decryptBackupData(envelope, 'عبارة مرور اختبار قوية 123');
  assert.deepEqual(JSON.parse(JSON.stringify(restored.data)), payload.data);
  await assert.rejects(
    dom.window.FikratyBackup.decryptBackupData(envelope, 'عبارة مرور خاطئة تمامًا'),
    /تعذر فتح النسخة/
  );
});

test('encrypted backup limits account for ciphertext and Base64 file expansion', async t => {
  const dom = launchApp();
  t.after(() => dom.window.close());
  const { TextEncoder } = require('node:util');
  dom.window.TextEncoder = TextEncoder;
  await dom.window.__fikratyReady;
  const limits = dom.window.FikratyBackup.limits;
  assert.equal(limits.maxCipherBytes, limits.maxPlainBytes + 16);
  assert.ok(limits.maxFileBytes > Math.ceil(limits.maxCipherBytes * 4 / 3));
  await assert.rejects(
    dom.window.FikratyBackup.encryptBackupData({large:'x'.repeat(limits.maxPlainBytes)}, 'عبارة مرور اختبار قوية 123'),
    /حجم النسخة الاحتياطية أكبر من الحد المسموح/
  );
});

test('mobile navigation includes weekly reports', async t => {
  const dom = launchApp();
  t.after(() => dom.window.close());
  await dom.window.__fikratyReady;
  const reportsButton = dom.window.document.querySelector('.mobile-nav [data-view="reports"]');
  assert.ok(reportsButton, 'Reports should be reachable from mobile navigation');
  assert.equal(reportsButton.dataset.view, 'reports');
  assert.ok(dom.window.document.getElementById('view-reports'), 'Reports view should exist');
});

test('overdue reminders are checked on foreground return without duplicate notifications', async t => {
  const dom = launchApp();
  t.after(() => dom.window.close());
  class FakeNotification {
    static permission = 'granted';
    static sent = [];
    constructor(title, options) { FakeNotification.sent.push({title, options}); }
  }
  Object.defineProperty(dom.window, 'Notification', {value:FakeNotification, configurable:true});
  await dom.window.__fikratyReady;

  const dbRequest = indexedDB.open('fikraty-local', 3);
  const testDb = await new Promise((resolve, reject) => {
    dbRequest.onsuccess = () => resolve(dbRequest.result);
    dbRequest.onerror = () => reject(dbRequest.error);
  });
  await new Promise((resolve, reject) => {
    const tx = testDb.transaction('tasks', 'readwrite');
    tx.objectStore('tasks').put({
      id:'reminder-test', title:'تذكير اختبار', status:'open',
      reminderAt:'2000-01-01T00:00:00.000Z', reminderShownAt:null,
      createdAt:Date.now(), updatedAt:Date.now()
    });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  testDb.close();

  dom.window.dispatchEvent(new dom.window.Event('focus'));
  await until(async () => Boolean((await readAll('tasks'))[0]?.reminderShownAt), 'Reminder was not checked when app regained focus');
  assert.equal(FakeNotification.sent.length, 1);
  assert.equal(FakeNotification.sent[0].title, 'تذكير من فكرتي');

  dom.window.dispatchEvent(new dom.window.Event('focus'));
  dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
  await wait(60);
  assert.equal(FakeNotification.sent.length, 1, 'A reminder should not be shown twice after it is marked as shown');
});

test('backup validation rejects duplicate IDs and restore replaces all stores atomically', async t => {
  const dom = launchApp();
  t.after(() => dom.window.close());
  await dom.window.__fikratyReady;
  const api = dom.window.FikratyBackup;
  const payload = {format:'fikraty-backup',version:1,data:{
    ideas:[{id:'new-idea',title:'فكرة مستعادة'}],
    projects:[{id:'new-project',title:'مشروع مستعاد'}],
    tasks:[{id:'new-task',title:'مهمة مستعادة'}]
  }};
  assert.throws(() => api.validateBackupPayload({...payload,data:{...payload.data,ideas:[{id:'same'},{id:'same'}]}}), /معرّف مكرر/);
  await api.restoreBackupData(payload);
  assert.deepEqual((await readAll('ideas')).map(item=>item.id), ['new-idea']);
  assert.deepEqual((await readAll('projects')).map(item=>item.id), ['new-project']);
  assert.deepEqual((await readAll('tasks')).map(item=>item.id), ['new-task']);
});


test('idea categories and favorites are saved and filter the ideas list', async t => {
  const dom = launchApp();
  t.after(() => dom.window.close());
  await dom.window.__fikratyReady;
  assert.ok(dom.window.document.getElementById('idea-category'), 'Idea category selector should exist');
  assert.ok(dom.window.document.getElementById('idea-category-filter'), 'Category filter should exist');
  assert.ok(dom.window.document.getElementById('idea-favorites-only'), 'Favorites filter should exist');

  setValue(dom, 'idea-title', 'فكرة العمل');
  setValue(dom, 'idea-notes', 'تفاصيل');
  dom.window.document.getElementById('idea-category').value = 'عمل';
  submit(dom, 'idea-form');
  await until(async () => (await readAll('ideas')).some(item => item.title === 'فكرة العمل'), 'Categorized idea was not saved');
  let saved = (await readAll('ideas')).find(item => item.title === 'فكرة العمل');
  assert.equal(saved.category, 'عمل');
  assert.equal(saved.favorite, false);

  await until(() => Boolean(dom.window.document.querySelector('[data-action="favorite"][data-id="' + saved.id + '"]')), 'Favorite action should appear on the idea card');
  const favoriteButton = dom.window.document.querySelector('[data-action="favorite"][data-id="' + saved.id + '"]');
  assert.ok(favoriteButton, 'Favorite action should appear on the idea card');
  favoriteButton.click();
  await until(async () => (await readAll('ideas')).find(item => item.id === saved.id)?.favorite === true, 'Favorite state was not saved');

  dom.window.document.getElementById('idea-category-filter').value = 'تعلم';
  dom.window.document.getElementById('idea-category-filter').dispatchEvent(new dom.window.Event('change', {bubbles:true}));
  assert.match(dom.window.document.getElementById('all-ideas').textContent, /لا توجد أفكار تطابق البحث/);

  dom.window.document.getElementById('idea-category-filter').value = 'all';
  dom.window.document.getElementById('idea-category-filter').dispatchEvent(new dom.window.Event('change', {bubbles:true}));
  dom.window.document.getElementById('idea-favorites-only').checked = true;
  dom.window.document.getElementById('idea-favorites-only').dispatchEvent(new dom.window.Event('change', {bubbles:true}));
  assert.match(dom.window.document.getElementById('all-ideas').textContent, /فكرة العمل/);
  assert.doesNotMatch(dom.window.document.getElementById('all-ideas').textContent, /فكرة أخرى غير مفضلة/);
});
