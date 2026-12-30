const DB_NAME = 'fikraty-local';
const DB_VERSION = 4;
let db;
let toastTimer;

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('المتصفح لا يدعم التخزين المحلي المطلوب.'));
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('ideas')) {
        const ideas = database.createObjectStore('ideas', { keyPath: 'id' });
        ideas.createIndex('createdAt', 'createdAt');
      }
      if (!database.objectStoreNames.contains('projects')) {
        const projects = database.createObjectStore('projects', { keyPath: 'id' });
        projects.createIndex('createdAt', 'createdAt');
        projects.createIndex('status', 'status');
      }
      if (!database.objectStoreNames.contains('vents')) database.createObjectStore('vents', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('tasks')) {
        const tasks = database.createObjectStore('tasks', { keyPath: 'id' });
        tasks.createIndex('createdAt', 'createdAt');
        tasks.createIndex('projectId', 'projectId');
        tasks.createIndex('status', 'status');
        tasks.createIndex('dueDate', 'dueDate');
        tasks.createIndex('reminderAt', 'reminderAt');
      }
    };
    request.onsuccess = () => { db = request.result; db.onversionchange = () => db.close(); resolve(db); };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('أغلق أي تبويب آخر مفتوح للتطبيق ثم أعد تحميل الصفحة.'));
  });
}
function objectStore(name, mode = 'readonly') { return db.transaction(name, mode).objectStore(name); }
function getAll(name) {
  return new Promise((resolve, reject) => {
    const request = objectStore(name).getAll();
    request.onsuccess = () => resolve(request.result.sort((a,b) => (b.createdAt || 0) - (a.createdAt || 0)));
    request.onerror = () => reject(request.error);
  });
}
function putRecord(name, record) {
  return new Promise((resolve, reject) => {
    const request = objectStore(name, 'readwrite').put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}
function deleteRecord(name, id) {
  return new Promise((resolve, reject) => {
    const request = objectStore(name, 'readwrite').delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}
const getAllIdeas = () => getAll('ideas');
const saveIdea = idea => putRecord('ideas', idea);
const deleteIdea = id => deleteRecord('ideas', id);
const getAllProjects = () => getAll('projects');
const getAllTasks = () => getAll('tasks');
const saveProject = project => putRecord('projects', project);
const saveTask = task => putRecord('tasks', task);
const deleteProject = id => deleteRecord('projects', id);
const deleteTask = id => deleteRecord('tasks', id);
function newId() { return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function formatDate(timestamp) {
  return new Intl.DateTimeFormat('ar-EG', { day:'numeric', month:'short', year:'numeric' }).format(new Date(timestamp));
}
function statusLabel(status, type='project') {
  const labels = type === 'task' ? {open:'مفتوحة',done:'مكتملة'} : {planned:'مخطط',active:'قيد التنفيذ',paused:'متوقف مؤقتًا',done:'مكتمل'};
  return labels[status] || status;
}
async function renderIdeas() {
  const ideas = await getAllIdeas();
  const query = (document.getElementById('idea-search')?.value || '').trim().toLocaleLowerCase('ar');
  const filtered = ideas.filter(idea => `${idea.title} ${idea.notes || ''}`.toLocaleLowerCase('ar').includes(query));
  document.getElementById('ideas-count').textContent = ideas.length;
  const recent = document.getElementById('recent-ideas');
  const all = document.getElementById('all-ideas');
  if (!ideas.length) {
    recent.innerHTML = '<div class="empty-state">لسه مفيش أفكار هنا. ابدأ بتسجيل أول فكرة.</div>';
    all.innerHTML = '<div class="empty-state">لم تضف أفكارًا بعد.</div>';
    document.getElementById('search-count').textContent = '0 فكرة';
    return;
  }
  const markup = idea => `<article class="idea-row"><b>${escapeHtml(idea.title)}</b><small>${formatDate(idea.createdAt)}</small>${idea.notes ? `<p>${escapeHtml(idea.notes)}</p>` : ''}</article>`;
  recent.innerHTML = ideas.slice(0, 4).map(markup).join('');
  document.getElementById('search-count').textContent = query ? `${filtered.length} نتيجة` : `${ideas.length} فكرة`;
  all.innerHTML = filtered.length ? filtered.map(idea => `<article class="idea-card" data-idea-id="${escapeHtml(idea.id)}"><div class="idea-card-head"><b>${escapeHtml(idea.title)}</b><small>أضيفت في ${formatDate(idea.createdAt)}</small></div>${idea.notes ? `<p>${escapeHtml(idea.notes)}</p>` : '<p>لا توجد تفاصيل إضافية بعد.</p>'}<div class="idea-actions"><button type="button" data-action="edit" data-id="${escapeHtml(idea.id)}">تعديل</button><button type="button" class="danger" data-action="delete" data-id="${escapeHtml(idea.id)}">حذف</button></div></article>`).join('') : '<div class="empty-state">لا توجد أفكار تطابق البحث.</div>';
}
function resetIdeaForm() {
  const form = document.getElementById('idea-form');
  form.reset();
  document.getElementById('idea-id').value = '';
  document.getElementById('save-idea-btn').textContent = 'حفظ الفكرة';
  document.getElementById('cancel-edit').hidden = true;
  document.getElementById('form-hint').textContent = 'ستُحفظ على هذا الجهاز';
}
async function renderProjects() {
  const [projects, tasks, ideas] = await Promise.all([getAllProjects(), getAllTasks(), getAllIdeas()]);
  document.getElementById('projects-count').textContent = projects.length;
  document.getElementById('projects-total').textContent = projects.length;
  const ideaSelect = document.getElementById('project-idea');
  const selectedIdea = ideaSelect.value;
  ideaSelect.innerHTML = '<option value="">بدون ربط حاليًا</option>' + ideas.map(idea => `<option value="${escapeHtml(idea.id)}">${escapeHtml(idea.title)}</option>`).join('');
  if (ideas.some(idea => idea.id === selectedIdea)) ideaSelect.value = selectedIdea;
  const projectSelect = document.getElementById('task-project');
  const selectedProject = projectSelect.value;
  projectSelect.innerHTML = '<option value="">بدون مشروع</option>' + projects.map(project => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.title)}</option>`).join('');
  if (projects.some(project => project.id === selectedProject)) projectSelect.value = selectedProject;
  const list = document.getElementById('projects-list');
  if (!projects.length) { list.innerHTML = '<div class="empty-state">لا توجد مشروعات بعد. أضف أول مشروع من النموذج أعلاه.</div>'; return; }
  list.innerHTML = projects.map(project => {
    const linkedIdea = ideas.find(idea => idea.id === project.ideaId);
    const projectTasks = tasks.filter(task => task.projectId === project.id);
    const completed = projectTasks.filter(task => task.status === 'done').length;
    return `<article class="manager-card"><div class="manager-card-top"><span class="status-pill status-${escapeHtml(project.status)}">${statusLabel(project.status)}</span><small>${formatDate(project.createdAt)}</small></div><h3>${escapeHtml(project.title)}</h3>${project.description ? `<p>${escapeHtml(project.description)}</p>` : ''}${linkedIdea ? `<div class="linked-info">الفكرة: ${escapeHtml(linkedIdea.title)}</div>` : ''}<div class="project-progress"><div><span>إنجاز المهام</span><b>${completed} / ${projectTasks.length}</b></div><div class="progress-track"><i style="width:${projectTasks.length ? Math.round(completed/projectTasks.length*100) : 0}%"></i></div></div><div class="manager-card-actions"><label>الحالة <select data-project-status="${escapeHtml(project.id)}"><option value="planned" ${project.status==='planned'?'selected':''}>مخطط</option><option value="active" ${project.status==='active'?'selected':''}>قيد التنفيذ</option><option value="paused" ${project.status==='paused'?'selected':''}>متوقف مؤقتًا</option><option value="done" ${project.status==='done'?'selected':''}>مكتمل</option></select></label><button class="danger" data-delete-project="${escapeHtml(project.id)}" type="button">حذف المشروع</button></div></article>`;
  }).join('');
}
async function renderTasks() {
  const [tasks, projects] = await Promise.all([getAllTasks(), getAllProjects()]);
  const openTasks = tasks.filter(task => task.status !== 'done');
  const doneTasks = tasks.filter(task => task.status === 'done');
  document.getElementById('tasks-count').textContent = openTasks.length;
  document.getElementById('done-count').textContent = doneTasks.length;
  document.getElementById('tasks-total').textContent = tasks.length;
  const list = document.getElementById('tasks-list');
  if (!tasks.length) { list.innerHTML = '<div class="empty-state">لا توجد مهام بعد. أضف أول خطوة تريد تنفيذها.</div>'; return; }
  const priorityLabels = {urgent:'عاجلة',high:'عالية',normal:'عادية',low:'منخفضة'};
  const sorted = [...tasks].sort((a,b) => (a.status === 'done') - (b.status === 'done') || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || b.createdAt-a.createdAt);
  list.innerHTML = sorted.map(task => {
    const project = projects.find(item => item.id === task.projectId);
    const due = task.dueDate ? new Intl.DateTimeFormat('ar-EG',{day:'numeric',month:'short',year:'numeric'}).format(new Date(`${task.dueDate}T12:00:00`)) : 'بدون موعد';
    return `<article class="manager-card task-card ${task.status==='done'?'is-done':''}"><div class="manager-card-top"><span class="status-pill ${task.status==='done'?'status-done':'status-active'}">${statusLabel(task.status,'task')}</span><small>${escapeHtml(due)}</small></div><h3>${escapeHtml(task.title)}</h3>${task.notes ? `<p>${escapeHtml(task.notes)}</p>` : ''}${project ? `<div class="linked-info">المشروع: ${escapeHtml(project.title)}</div>` : ''}<div class="task-meta"><span class="priority priority-${escapeHtml(task.priority || 'normal')}">الأولوية: ${priorityLabels[task.priority || 'normal']}</span>${task.reminderAt ? `<span class="reminder-meta">تذكير: ${escapeHtml(new Intl.DateTimeFormat('ar-EG',{dateStyle:'short',timeStyle:'short'}).format(new Date(task.reminderAt)))}</span>` : ''}</div><div class="manager-card-actions"><button type="button" data-toggle-task="${escapeHtml(task.id)}">${task.status==='done'?'إعادة فتح المهمة':'تحديد كمكتملة'}</button><button type="button" class="danger" data-delete-task="${escapeHtml(task.id)}">حذف</button></div></article>`;
  }).join('');
}
async function renderCalendar() {
  const tasks = (await getAllTasks()).filter(task => task.status !== 'done');
  const today = new Date(); today.setHours(0,0,0,0);
  const todayKey = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
  const horizon = new Date(today); horizon.setDate(horizon.getDate()+30);
  const horizonKey = `${horizon.getFullYear()}-${String(horizon.getMonth()+1).padStart(2,'0')}-${String(horizon.getDate()).padStart(2,'0')}`;
  const overdue = tasks.filter(t => t.dueDate && t.dueDate < todayKey);
  const upcoming = tasks.filter(t => t.dueDate && t.dueDate >= todayKey && t.dueDate <= horizonKey).sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  const reminders = tasks.filter(t => t.reminderAt).sort((a,b)=>a.reminderAt.localeCompare(b.reminderAt));
  const card = task => `<article class="manager-card"><div class="manager-card-top"><span class="status-pill status-active">${task.dueDate ? escapeHtml(task.dueDate) : 'بدون موعد'}</span><small>${task.priority==='urgent'?'عاجلة':task.priority==='high'?'عالية':task.priority==='low'?'منخفضة':'عادية'}</small></div><h3>${escapeHtml(task.title)}</h3>${task.reminderAt?`<p>التذكير: ${escapeHtml(new Intl.DateTimeFormat('ar-EG',{dateStyle:'medium',timeStyle:'short'}).format(new Date(task.reminderAt)))}</p>`:''}<div class="manager-card-actions"><button type="button" data-toggle-task="${escapeHtml(task.id)}">تم الإنجاز</button></div></article>`;
  document.getElementById('overdue-count').textContent=overdue.length; document.getElementById('upcoming-count').textContent=upcoming.length;
  document.getElementById('overdue-list').innerHTML=overdue.length?overdue.map(card).join(''):'<div class="empty-state">لا توجد مهام متأخرة.</div>';
  document.getElementById('upcoming-list').innerHTML=upcoming.length?upcoming.map(card).join(''):'<div class="empty-state">لا توجد مواعيد خلال الثلاثين يومًا القادمة.</div>';
  document.getElementById('reminders-list').innerHTML=reminders.length?reminders.map(card).join(''):'<div class="empty-state">لم تحدد تذكيرات بعد.</div>';
}
async function checkReminders() {
  const tasks = (await getAllTasks()).filter(t=>t.status!=='done' && t.reminderAt && !t.reminderShownAt && new Date(t.reminderAt).getTime() <= Date.now());
  for (const task of tasks) {
    if ('Notification' in window && Notification.permission === 'granted') new Notification('تذكير من فكرتي', {body:task.title});
    else showToast(`موعد تذكير: ${task.title}`);
    await saveTask({...task, reminderShownAt:Date.now(), updatedAt:Date.now()});
  }
}
async function renderVents() {
  const items = await getAll('vents');
  const list = document.getElementById('vents-list');
  if (!list) return;
  list.innerHTML = items.length ? items.map(item => `<article class="vent-card"><small>${formatDate(item.createdAt)}</small><p>${escapeHtml(item.text)}</p><div class="vent-actions"><button type="button" data-vent-edit="${escapeHtml(item.id)}">تحويل إلى نص فيديو</button><button type="button" class="danger" data-vent-delete="${escapeHtml(item.id)}">حذف</button></div></article>`).join('') : '<div class="empty-state">مساحتك هنا خاصة بك. اكتب ما تريد الاحتفاظ به.</div>';
}
function ventProposal(text, mode) {
  const clean = text.trim().replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  if (mode === 'rewrite') return clean ? 'صياغة مقترحة للمراجعة:\n\n' + clean.replace(/\s*([،؛.!؟])\s*/g, '$1 ').replace(/(^|\n)([ا-ي])/g, '$1$2') : '';
  return clean ? 'أفكار يمكن التفكير فيها:\n• ما الفكرة الأساسية التي تريد أن تصل للقارئ؟\n• هل توجد زاوية أخرى أو درس عملي يمكن إضافته؟\n• ما الخطوة الصغيرة التي يمكن استخلاصها من التجربة؟' : '';
}
async function renderAll() { await Promise.all([renderIdeas(), renderProjects(), renderTasks(), renderCalendar(), renderVents()]); }
function navigate(view) {
  document.querySelectorAll('.view').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  const titles = {home:'مساحة أفكارك',ideas:'أفكاري',projects:'مشروعاتي',tasks:'مهامي',calendar:'التقويم',reports:'تقاريري',settings:'الإعدادات',vents:'فضفضة'};
  document.getElementById('page-title').textContent = titles[view] || 'فكرتي';
  window.scrollTo({top:0,behavior:'smooth'});
}
async function init() {
  try { await openDatabase(); await renderAll(); }
  catch (error) { showToast(error.message || 'تعذر فتح مساحة الحفظ المحلية.'); }
  document.addEventListener('click', async event => {
    const nav = event.target.closest('[data-view]');
    if (nav) { navigate(nav.dataset.view); return; }
    const ideaAction = event.target.closest('#all-ideas [data-action]');
    if (ideaAction) {
      const idea = (await getAllIdeas()).find(item => item.id === ideaAction.dataset.id);
      if (!idea) return showToast('الفكرة لم تعد موجودة.');
      if (ideaAction.dataset.action === 'edit') {
        document.getElementById('idea-id').value = idea.id;
        document.getElementById('idea-title').value = idea.title;
        document.getElementById('idea-notes').value = idea.notes || '';
        document.getElementById('save-idea-btn').textContent = 'حفظ التعديلات';
        document.getElementById('cancel-edit').hidden = false;
        document.getElementById('form-hint').textContent = 'تعديل نسخة الفكرة المحفوظة على الجهاز';
        navigate('home'); document.getElementById('idea-form').scrollIntoView({behavior:'smooth',block:'center'}); document.getElementById('idea-title').focus();
      } else if (ideaAction.dataset.action === 'delete' && window.confirm(`هل تريد حذف الفكرة «${idea.title}»؟`)) {
        try { await deleteIdea(idea.id); await renderAll(); showToast('تم حذف الفكرة من هذا الجهاز.'); } catch { showToast('تعذر حذف الفكرة.'); }
      }
      return;
    }
    const deleteProjectButton = event.target.closest('[data-delete-project]');
    if (deleteProjectButton) {
      const id = deleteProjectButton.dataset.deleteProject;
      const project = (await getAllProjects()).find(item => item.id === id);
      if (!project || !confirm(`حذف المشروع «${project.title}»؟ ستظل المهام محفوظة دون ارتباط بهذا المشروع.`)) return;
      try {
        const tasks = await getAllTasks();
        await Promise.all(tasks.filter(task => task.projectId === id).map(task => saveTask({...task, projectId:'', updatedAt:Date.now()})));
        await deleteProject(id); await renderAll(); showToast('تم حذف المشروع مع الاحتفاظ بمهامه.');
      } catch { showToast('تعذر حذف المشروع.'); }
      return;
    }
    const deleteTaskButton = event.target.closest('[data-delete-task]');
    if (deleteTaskButton) {
      if (!confirm('هل تريد حذف هذه المهمة؟')) return;
      try { await deleteTask(deleteTaskButton.dataset.deleteTask); await renderAll(); showToast('تم حذف المهمة.'); } catch { showToast('تعذر حذف المهمة.'); }
      return;
    }
    const toggleTaskButton = event.target.closest('[data-toggle-task]');
    if (toggleTaskButton) {
      const task = (await getAllTasks()).find(item => item.id === toggleTaskButton.dataset.toggleTask);
      if (!task) return;
      try { await saveTask({...task,status:task.status==='done'?'open':'done',updatedAt:Date.now()}); await renderAll(); showToast(task.status==='done'?'تمت إعادة فتح المهمة.':'أحسنت، تم إكمال المهمة.'); } catch { showToast('تعذر تحديث حالة المهمة.'); }
    }
  });
  document.getElementById('vent-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const field = document.getElementById('vent-text'), text = field.value.trim(), editId=document.getElementById('vent-edit-id').value;
    if (!text) return;
    try { const previous=editId?(await getAll('vents')).find(x=>x.id===editId):null; await putRecord('vents', {id:editId||newId(), text, createdAt:previous?.createdAt||Date.now(), updatedAt:Date.now(), syncState:'local-only'}); field.value=''; document.getElementById('vent-edit-id').value=''; document.getElementById('vent-save-btn').textContent='حفظ النص'; document.getElementById('vent-cancel-edit').hidden=true; await renderVents(); showToast(editId?'تم تحديث النص المحفوظ على الجهاز.':'تم حفظ النص على هذا الجهاز.'); }
    catch { showToast('تعذر حفظ النص. لم يتم تغيير المحتوى السابق.'); }
  });
  document.getElementById('vent-rewrite')?.addEventListener('click', () => {
    const text = document.getElementById('vent-text').value;
    document.getElementById('vent-proposal').textContent = ventProposal(text, 'rewrite') || 'اكتب نصًا أولًا لعرض اقتراح.';
  });
  document.getElementById('vent-video-experience')?.addEventListener('click', () => {
    const source=document.getElementById('vent-text').value.trim();
    if(!source) return showToast('اكتب النص أولًا لإعداد المسودة.');
    document.getElementById('vent-video-draft').value='عنوان مقترح: درس من تجربة\n\nنص أولي للمراجعة:\n'+source+'\n\nقبل المشاركة: احذف الأسماء وأماكن العمل والمدن والتواريخ والتفاصيل التي قد تكشف هويتك. راجع النص كاملًا قبل استخدامه.';
    document.getElementById('vent-video-draft').focus();
  });
  document.getElementById('vent-video-wisdom')?.addEventListener('click', () => {
    document.getElementById('vent-video-draft').value='الحكمة العامة:\n[اكتب الدرس بصيغة عامة لا تشير إلى شخص بعينه]\n\nقصة مستقلة:\n[أنشئ موقفًا خياليًا جديدًا يوضح الحكمة، دون نسخ تفاصيل التجربة الأصلية]\n\nخاتمة:\n[جملة قصيرة تلخص الفكرة]';
    document.getElementById('vent-video-draft').focus();
  });
  document.getElementById('vent-video-copy')?.addEventListener('click', async () => {
    const draft=document.getElementById('vent-video-draft').value;
    if(!draft.trim()) return showToast('لا توجد مسودة لنسخها.');
    try { await navigator.clipboard.writeText(draft); showToast('تم نسخ المسودة.'); } catch { showToast('تعذر النسخ من هذا المتصفح.'); }
  });
  document.getElementById('vent-ideas')?.addEventListener('click', () => {
    const text = document.getElementById('vent-text').value;
    document.getElementById('vent-proposal').textContent = ventProposal(text, 'ideas') || 'اكتب نصًا أولًا لعرض اقتراح.';
  });
  document.getElementById('vent-clear-all')?.addEventListener('click', async () => { const items=await getAll('vents'); if(!items.length) return showToast('لا توجد نصوص محفوظة.'); if(!confirm('سيتم حذف كل نصوص فضفضة المحفوظة على هذا الجهاز. لا يمكن التراجع. هل تريد المتابعة؟')) return; try { for(const item of items) await deleteRecord('vents',item.id); await renderVents(); document.getElementById('vent-text').value=''; document.getElementById('vent-edit-id').value=''; showToast('تم حذف سجل فضفضة من هذا الجهاز.'); } catch { showToast('تعذر حذف السجل بالكامل.'); } });
  document.getElementById('vent-cancel-edit')?.addEventListener('click', () => { document.getElementById('vent-edit-id').value=''; document.getElementById('vent-text').value=''; document.getElementById('vent-save-btn').textContent='حفظ النص'; document.getElementById('vent-cancel-edit').hidden=true; });
  document.getElementById('vent-mic')?.addEventListener('click', () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return showToast('الإدخال الصوتي غير مدعوم في هذا المتصفح.');
    const recognition = new SR(); recognition.lang='ar-EG'; recognition.interimResults=false;
    recognition.onresult = e => { document.getElementById('vent-text').value += (document.getElementById('vent-text').value ? '\n' : '') + e.results[0][0].transcript; };
    recognition.onerror = () => showToast('تعذر التقاط الصوت. يمكنك الكتابة بدلًا من ذلك.');
    recognition.start();
  });
  document.getElementById('vents-list')?.addEventListener('click', async event => {
    const del=event.target.closest('[data-vent-delete]'), edit=event.target.closest('[data-vent-edit]');
    if (del && confirm('حذف هذا النص من الجهاز؟')) { await deleteRecord('vents', del.dataset.ventDelete); await renderVents(); }
    if (edit) { const item=(await getAll('vents')).find(x=>x.id===edit.dataset.ventEdit); if(item){ document.getElementById('vent-edit-id').value=item.id; document.getElementById('vent-text').value=item.text; document.getElementById('vent-save-btn').textContent='حفظ التعديل'; document.getElementById('vent-cancel-edit').hidden=false; document.getElementById('vent-proposal').textContent='أنت تعدّل نسخة النص المحفوظ. لن يتغير الأصل حتى تضغط حفظ التعديل.'; navigate('vents'); document.getElementById('vent-text').focus(); } }
  });
  document.getElementById('welcome-add').addEventListener('click', () => { document.getElementById('idea-title').focus(); document.getElementById('idea-form').scrollIntoView({behavior:'smooth',block:'center'}); });
  document.getElementById('idea-search').addEventListener('input', renderIdeas);
  document.getElementById('all-ideas').addEventListener('click', () => {});
  document.getElementById('cancel-edit').addEventListener('click', resetIdeaForm);
  document.getElementById('idea-form').addEventListener('submit', async event => {
    event.preventDefault(); if (!db) return showToast('مساحة الحفظ غير متاحة حاليًا.');
    const title = document.getElementById('idea-title').value.trim(); const notes = document.getElementById('idea-notes').value.trim(); const existingId = document.getElementById('idea-id').value;
    if (!title) return;
    try { const previous = existingId ? (await getAllIdeas()).find(item => item.id === existingId) : null; await saveIdea({id:existingId || newId(),title,notes,createdAt:previous?.createdAt || Date.now(),updatedAt:Date.now(),syncState:'local-only'}); resetIdeaForm(); await renderAll(); showToast(existingId?'تم تحديث الفكرة على الجهاز.':'اتحفظت فكرتك على الجهاز بنجاح.'); }
    catch { showToast('لم يتم الحفظ. لم نحذف أي بيانات موجودة.'); }
  });
  document.getElementById('project-form').addEventListener('submit', async event => {
    event.preventDefault(); const title = document.getElementById('project-title').value.trim(); if (!title) return;
    try { await saveProject({id:newId(),title,description:document.getElementById('project-description').value.trim(),ideaId:document.getElementById('project-idea').value,status:document.getElementById('project-status').value,createdAt:Date.now(),updatedAt:Date.now(),syncState:'local-only'}); event.target.reset(); await renderAll(); showToast('تم حفظ المشروع على هذا الجهاز.'); }
    catch { showToast('تعذر حفظ المشروع.'); }
  });
  document.getElementById('projects-list').addEventListener('change', async event => {
    const select = event.target.closest('[data-project-status]'); if (!select) return;
    try { const project = (await getAllProjects()).find(item => item.id === select.dataset.projectStatus); if (project) await saveProject({...project,status:select.value,updatedAt:Date.now()}); await renderAll(); showToast('تم تحديث حالة المشروع.'); }
    catch { showToast('تعذر تحديث حالة المشروع.'); }
  });
  document.getElementById('task-form').addEventListener('submit', async event => {
    event.preventDefault(); const title = document.getElementById('task-title').value.trim(); if (!title) return;
    try { await saveTask({id:newId(),title,notes:document.getElementById('task-notes').value.trim(),projectId:document.getElementById('task-project').value,dueDate:document.getElementById('task-due').value,priority:document.getElementById('task-priority').value,reminderAt:document.getElementById('task-reminder').value ? new Date(document.getElementById('task-reminder').value).toISOString() : '',status:'open',createdAt:Date.now(),updatedAt:Date.now(),syncState:'local-only'}); event.target.reset(); await renderAll(); showToast('تم حفظ المهمة على هذا الجهاز.'); }
    catch { showToast('تعذر حفظ المهمة.'); }
  });
  document.getElementById('enable-notifications').addEventListener('click', async () => { if (!('Notification' in window)) return showToast('هذا المتصفح لا يدعم إشعارات النظام.'); const permission = await Notification.requestPermission(); document.getElementById('notification-status').textContent = permission === 'granted' ? 'تم السماح بإشعارات المتصفح' : 'لم يتم السماح بإشعارات المتصفح'; showToast(permission === 'granted' ? 'تم تفعيل الإشعارات.' : 'لم يتم منح إذن الإشعارات.'); });
  await checkReminders();
  setInterval(() => checkReminders().catch(()=>{}), 60000);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => showToast('تعذر تفعيل وضع العمل دون إنترنت في هذا المتصفح.'));
}
window.addEventListener('DOMContentLoaded', init);
