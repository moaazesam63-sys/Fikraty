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
function runWriteTransaction(name, operation) {
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = db.transaction(name, 'readwrite');
      operation(transaction.objectStore(name));
    } catch (error) {
      reject(error);
      return;
    }

    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('تم إلغاء عملية الحفظ.'));
    transaction.onerror = () => reject(transaction.error || new Error('حدث خطأ أثناء الحفظ.'));
  });
}
function putRecord(name, record) {
  return runWriteTransaction(name, store => store.put(record));
}
function deleteRecord(name, id) {
  return runWriteTransaction(name, store => store.delete(id));
}
const getAllIdeas = () => getAll('ideas');
function saveIdea(idea) {
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = db.transaction('ideas', 'readwrite');
      const store = transaction.objectStore('ideas');
      const request = store.getAll();
      request.onsuccess = () => {
        const existing = request.result;
        const validIds = new Set(existing.map(item => item.id));
        const relatedIds = [...new Set((Array.isArray(idea.relatedIds) ? idea.relatedIds : []).filter(id => id && id !== idea.id && validIds.has(id)))];
        const relatedSet = new Set(relatedIds);
        const now = Date.now();
        existing.forEach(item => {
          if (item.id === idea.id) return;
          const current = Array.isArray(item.relatedIds) ? item.relatedIds : [];
          const shouldLink = relatedSet.has(item.id);
          const hasLink = current.includes(idea.id);
          if (shouldLink === hasLink) return;
          const nextIds = shouldLink ? [...new Set([...current, idea.id])] : current.filter(id => id !== idea.id);
          store.put({...item, relatedIds: nextIds, updatedAt: now});
        });
        store.put({...idea, relatedIds});
      };
    } catch (error) { reject(error); return; }
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('تم إلغاء حفظ الفكرة وروابطها.'));
    transaction.onerror = () => reject(transaction.error || new Error('حدث خطأ أثناء حفظ الفكرة وروابطها.'));
  });
}
function deleteIdea(id) {
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = db.transaction(['ideas', 'projects', 'tasks'], 'readwrite');
      const ideasStore = transaction.objectStore('ideas');
      const projectsStore = transaction.objectStore('projects');
      const tasksStore = transaction.objectStore('tasks');
      const projectsRequest = projectsStore.getAll();
      const tasksRequest = tasksStore.getAll();
      const ideasRequest = ideasStore.getAll();
      let projectsReady = false;
      let tasksReady = false;
      let ideasReady = false;

      const unlinkReferences = () => {
        if (!projectsReady || !tasksReady || !ideasReady) return;

        projectsRequest.result.forEach(project => {
          const linkedIds = Array.isArray(project.ideaIds)
            ? project.ideaIds
            : (project.ideaId ? [project.ideaId] : []);
          if (!linkedIds.includes(id)) return;
          const remainingIds = linkedIds.filter(ideaId => ideaId !== id);
          projectsStore.put({
            ...project,
            ideaIds: remainingIds,
            ideaId: remainingIds[0] || '',
            updatedAt: Date.now()
          });
        });

        tasksRequest.result.forEach(task => {
          if (task.ideaId === id) {
            tasksStore.put({...task, ideaId: '', updatedAt: Date.now()});
          }
        });

        ideasRequest.result.forEach(idea => {
          if (idea.id === id) return;
          const relatedIds = Array.isArray(idea.relatedIds) ? idea.relatedIds : [];
          if (relatedIds.includes(id)) {
            ideasStore.put({...idea, relatedIds: relatedIds.filter(relatedId => relatedId !== id), updatedAt: Date.now()});
          }
        });
        ideasStore.delete(id);
      };

      projectsRequest.onsuccess = () => {
        projectsReady = true;
        unlinkReferences();
      };
      tasksRequest.onsuccess = () => {
        tasksReady = true;
        unlinkReferences();
      };
      ideasRequest.onsuccess = () => {
        ideasReady = true;
        unlinkReferences();
      };
    } catch (error) {
      reject(error);
      return;
    }

    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('تم إلغاء عملية حذف الفكرة.'));
    transaction.onerror = () => reject(transaction.error || new Error('حدث خطأ أثناء حذف الفكرة.'));
  });
}
const getAllProjects = () => getAll('projects');
const getAllTasks = () => getAll('tasks');
const saveProject = project => putRecord('projects', project);
const saveTask = task => putRecord('tasks', task);
function deleteProject(id) {
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = db.transaction(['projects', 'tasks'], 'readwrite');
      const projectsStore = transaction.objectStore('projects');
      const tasksStore = transaction.objectStore('tasks');
      const tasksRequest = tasksStore.getAll();

      tasksRequest.onsuccess = () => {
        tasksRequest.result.forEach(task => {
          if (task.projectId === id) {
            tasksStore.put({...task, projectId: '', updatedAt: Date.now()});
          }
        });
        projectsStore.delete(id);
      };
    } catch (error) {
      reject(error);
      return;
    }

    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('تم إلغاء عملية حذف المشروع.'));
    transaction.onerror = () => reject(transaction.error || new Error('حدث خطأ أثناء حذف المشروع.'));
  });
}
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
  const relatedSelect = document.getElementById('idea-related');
  if (relatedSelect) {
    const selected = Array.from(relatedSelect.selectedOptions).map(option => option.value);
    relatedSelect.innerHTML = ideas.map(idea => `<option value="${escapeHtml(idea.id)}">${escapeHtml(idea.title)}</option>`).join('');
    selected.forEach(id => { const option = Array.from(relatedSelect.options).find(item => item.value === id); if (option) option.selected = true; });
  }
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
  const markup = idea => {
    const relatedTitles = (Array.isArray(idea.relatedIds) ? idea.relatedIds : []).map(id => ideas.find(item => item.id === id)?.title).filter(Boolean);
    return `<article class="idea-row"><b>${escapeHtml(idea.title)}</b><small>${formatDate(idea.createdAt)}</small>${idea.notes ? `<p>${escapeHtml(idea.notes)}</p>` : ''}${relatedTitles.length ? `<small>مرتبطة بـ: ${relatedTitles.map(escapeHtml).join('، ')}</small>` : ''}</article>`;
  };
  recent.innerHTML = ideas.slice(0, 4).map(markup).join('');
  document.getElementById('search-count').textContent = query ? `${filtered.length} نتيجة` : `${ideas.length} فكرة`;
  all.innerHTML = filtered.length ? filtered.map(idea => {
    const relatedTitles = (Array.isArray(idea.relatedIds) ? idea.relatedIds : []).map(id => ideas.find(item => item.id === id)?.title).filter(Boolean);
    return `<article class="idea-card" data-idea-id="${escapeHtml(idea.id)}"><div class="idea-card-head"><b>${escapeHtml(idea.title)}</b><small>أضيفت في ${formatDate(idea.createdAt)}</small></div>${idea.notes ? `<p>${escapeHtml(idea.notes)}</p>` : '<p>لا توجد تفاصيل إضافية بعد.</p>'}${relatedTitles.length ? `<small class="related-ideas">أفكار مرتبطة: ${relatedTitles.map(escapeHtml).join('، ')}</small>` : ''}<div class="idea-actions"><button type="button" data-action="edit" data-id="${escapeHtml(idea.id)}">تعديل</button><button type="button" class="danger" data-action="delete" data-id="${escapeHtml(idea.id)}">حذف</button></div></article>`;
  }).join('') : '<div class="empty-state">لا توجد أفكار تطابق البحث.</div>';
}
function resetIdeaForm() {
  const form = document.getElementById('idea-form');
  form.reset();
  document.getElementById('idea-id').value = '';
  const related = document.getElementById('idea-related');
  if (related) Array.from(related.options).forEach(option => { option.selected = false; });
  document.getElementById('save-idea-btn').textContent = 'حفظ الفكرة';
  document.getElementById('cancel-edit').hidden = true;
  document.getElementById('form-hint').textContent = 'ستُحفظ على هذا الجهاز';
}
function resetProjectForm() {
  const form = document.getElementById('project-form');
  form.reset();
  document.getElementById('project-id').value = '';
  document.getElementById('save-project-btn').textContent = 'حفظ المشروع';
  document.getElementById('cancel-project-edit').hidden = true;
  document.getElementById('project-form-hint').textContent = 'يحفظ محليًا على هذا الجهاز';
}
function resetTaskForm() {
  const form = document.getElementById('task-form');
  form.reset();
  document.getElementById('task-id').value = '';
  document.getElementById('save-task-btn').textContent = 'حفظ المهمة';
  document.getElementById('cancel-task-edit').hidden = true;
  document.getElementById('task-form-hint').textContent = 'يمكنك تحديث حالة المهمة لاحقًا';
}
async function renderProjects() {
  const [projects, tasks, ideas] = await Promise.all([getAllProjects(), getAllTasks(), getAllIdeas()]);
  document.getElementById('projects-count').textContent = projects.length;
  document.getElementById('projects-total').textContent = projects.length;
  const ideaSelect = document.getElementById('project-ideas');
  const selectedIdeas = Array.from(ideaSelect.selectedOptions).map(option => option.value);
  const availableIdeas = ideas.map(idea => `<option value="${escapeHtml(idea.id)}">${escapeHtml(idea.title)}</option>`).join('');
  ideaSelect.innerHTML = availableIdeas || '<option value="" disabled>أضف فكرة أولًا لربطها بمشروع</option>';
  selectedIdeas.forEach(id => { const option = Array.from(ideaSelect.options).find(item => item.value === id); if (option) option.selected = true; });
  const taskIdeaSelect = document.getElementById('task-idea');
  const selectedTaskIdea = taskIdeaSelect.value;
  taskIdeaSelect.innerHTML = '<option value="">بدون فكرة مباشرة</option>' + availableIdeas;
  if (ideas.some(idea => idea.id === selectedTaskIdea)) taskIdeaSelect.value = selectedTaskIdea;
  const projectSelect = document.getElementById('task-project');
  const selectedProject = projectSelect.value;
  projectSelect.innerHTML = '<option value="">بدون مشروع</option>' + projects.map(project => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.title)}</option>`).join('');
  if (projects.some(project => project.id === selectedProject)) projectSelect.value = selectedProject;
  const list = document.getElementById('projects-list');
  if (!projects.length) { list.innerHTML = '<div class="empty-state">لا توجد مشروعات بعد. أضف أول مشروع من النموذج أعلاه.</div>'; return; }
  list.innerHTML = projects.map(project => {
    const linkedIds = Array.isArray(project.ideaIds) ? project.ideaIds : (project.ideaId ? [project.ideaId] : []);
    const linkedIdeas = ideas.filter(idea => linkedIds.includes(idea.id));
    const projectTasks = tasks.filter(task => task.projectId === project.id);
    const completed = projectTasks.filter(task => task.status === 'done').length;
    return `<article class="manager-card"><div class="manager-card-top"><span class="status-pill status-${escapeHtml(project.status)}">${statusLabel(project.status)}</span><small>${formatDate(project.createdAt)}</small></div><h3>${escapeHtml(project.title)}</h3>${project.description ? `<p>${escapeHtml(project.description)}</p>` : ''}${linkedIdeas.length ? `<div class="linked-info">الأفكار المرتبطة: ${linkedIdeas.map(idea => escapeHtml(idea.title)).join('، ')}</div>` : ''}<div class="project-progress"><div><span>إنجاز المهام</span><b>${completed} / ${projectTasks.length}</b></div><div class="progress-track"><i style="width:${projectTasks.length ? Math.round(completed/projectTasks.length*100) : 0}%"></i></div></div><div class="manager-card-actions"><label>الحالة <select data-project-status="${escapeHtml(project.id)}"><option value="planned" ${project.status==='planned'?'selected':''}>مخطط</option><option value="active" ${project.status==='active'?'selected':''}>قيد التنفيذ</option><option value="paused" ${project.status==='paused'?'selected':''}>متوقف مؤقتًا</option><option value="done" ${project.status==='done'?'selected':''}>مكتمل</option></select></label><button type="button" data-edit-project="${escapeHtml(project.id)}">تعديل</button><button class="danger" data-delete-project="${escapeHtml(project.id)}" type="button">حذف المشروع</button></div></article>`;
  }).join('');
}
async function renderTasks() {
  const [tasks, projects, ideasForTask] = await Promise.all([getAllTasks(), getAllProjects(), getAllIdeas()]);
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
    const linkedIdea = ideasForTask.find(item => item.id === task.ideaId);
    const due = task.dueDate ? new Intl.DateTimeFormat('ar-EG',{day:'numeric',month:'short',year:'numeric'}).format(new Date(`${task.dueDate}T12:00:00`)) : 'بدون موعد';
    return `<article class="manager-card task-card ${task.status==='done'?'is-done':''}"><div class="manager-card-top"><span class="status-pill ${task.status==='done'?'status-done':'status-active'}">${statusLabel(task.status,'task')}</span><small>${escapeHtml(due)}</small></div><h3>${escapeHtml(task.title)}</h3>${task.notes ? `<p>${escapeHtml(task.notes)}</p>` : ''}${project ? `<div class="linked-info">المشروع: ${escapeHtml(project.title)}</div>` : ''}${linkedIdea ? `<div class="linked-info">الفكرة: ${escapeHtml(linkedIdea.title)}</div>` : ''}<div class="task-meta"><span class="priority priority-${escapeHtml(task.priority || 'normal')}">الأولوية: ${priorityLabels[task.priority || 'normal']}</span>${task.reminderAt ? `<span class="reminder-meta">تذكير: ${escapeHtml(new Intl.DateTimeFormat('ar-EG',{dateStyle:'short',timeStyle:'short'}).format(new Date(task.reminderAt)))}</span>` : ''}</div><div class="manager-card-actions"><button type="button" data-edit-task="${escapeHtml(task.id)}">تعديل</button><button type="button" data-toggle-task="${escapeHtml(task.id)}">${task.status==='done'?'إعادة فتح المهمة':'تحديد كمكتملة'}</button><button type="button" class="danger" data-delete-task="${escapeHtml(task.id)}">حذف</button></div></article>`;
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
function weekRange(now = new Date()) {
  const start = new Date(now);
  start.setHours(0,0,0,0);
  const day = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - day);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return {start, end};
}
async function renderReports() {
  const [ideas, projects, tasks] = await Promise.all([getAllIdeas(), getAllProjects(), getAllTasks()]);
  const {start, end} = weekRange();
  const inWeek = value => Number.isFinite(Number(value)) && Number(value) >= start.getTime() && Number(value) < end.getTime();
  const newIdeas = ideas.filter(item => inWeek(item.createdAt));
  const newProjects = projects.filter(item => inWeek(item.createdAt));
  const newTasks = tasks.filter(item => inWeek(item.createdAt));
  const completedTasks = tasks.filter(item => inWeek(item.completedAt));
  const dateFormat = new Intl.DateTimeFormat('ar-EG', {day:'numeric', month:'short'});
  const rangeLabel = `${dateFormat.format(start)} – ${dateFormat.format(new Date(end.getTime()-1))}`;
  const metrics = [
    ['أفكار جديدة', newIdeas.length, '✧'],
    ['مشروعات جديدة', newProjects.length, '▣'],
    ['مهام أُضيفت', newTasks.length, '＋'],
    ['مهام أُنجزت', completedTasks.length, '✓']
  ];
  document.getElementById('reports-content').innerHTML =
    `<div class="report-period">الأسبوع الحالي: <b>${rangeLabel}</b></div>
    <div class="report-grid">${metrics.map(([label,count,icon]) => `<article class="report-card"><span aria-hidden="true">${icon}</span><div><small>${label}</small><strong>${count}</strong></div></article>`).join('')}</div>
    <div class="report-note">يعرض التقرير البيانات المحفوظة على هذا الجهاز فقط. بدأ تسجيل تاريخ إنجاز المهام من هذا التحديث؛ لذلك لا تُحتسب المهام القديمة المكتملة التي لا تملك تاريخ إنجاز مسجلًا.</div>`;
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
async function renderAll() { await Promise.all([renderIdeas(), renderProjects(), renderTasks(), renderCalendar(), renderReports(), renderVents()]); }
function navigate(view) {
  document.querySelectorAll('.view').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  const titles = {home:'مساحة أفكارك',ideas:'أفكاري',projects:'مشروعاتي',tasks:'مهامي',calendar:'التقويم',reports:'تقاريري',settings:'الإعدادات',vents:'فضفضة'};
  document.getElementById('page-title').textContent = titles[view] || 'فكرتي';
  if (view === 'reports' && db) renderReports().catch(() => showToast('تعذر تحديث التقرير الأسبوعي.'));
  window.scrollTo({top:0,behavior:'smooth'});
}
let voiceRecognition = null;
let voiceActive = false;
function setupVoiceInput() {
  const button = document.getElementById('voice-idea-btn');
  const status = document.getElementById('voice-status');
  const notes = document.getElementById('idea-notes');
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    button.disabled = true;
    button.textContent = 'الإدخال الصوتي غير مدعوم';
    status.textContent = 'يمكنك استخدام الكتابة؛ هذا المتصفح لا يوفر التعرف على الكلام.';
    return;
  }
  voiceRecognition = new Recognition();
  voiceRecognition.lang = 'ar-EG';
  voiceRecognition.continuous = false;
  voiceRecognition.interimResults = false;
  voiceRecognition.maxAlternatives = 1;
  voiceRecognition.onstart = () => {
    voiceActive = true;
    button.textContent = 'إيقاف التسجيل';
    button.setAttribute('aria-pressed', 'true');
    status.textContent = 'جارٍ الاستماع... تحدث بوضوح ثم انتظر ظهور النص.';
  };
  voiceRecognition.onresult = event => {
    const transcript = Array.from(event.results).slice(event.resultIndex)
      .filter(result => result.isFinal)
      .map(result => result[0].transcript.trim())
      .filter(Boolean).join(' ');
    if (!transcript) return;
    notes.value = [notes.value.trim(), transcript].filter(Boolean).join(notes.value.trim() ? '\n' : '');
    notes.dispatchEvent(new Event('input', {bubbles:true}));
    status.textContent = 'أُضيف النص إلى التفاصيل. راجعه وعدّله قبل حفظ الفكرة.';
  };
  voiceRecognition.onerror = event => {
    const messages = {
      'not-allowed':'لم يُسمح باستخدام الميكروفون. يمكنك متابعة الكتابة.',
      'service-not-allowed':'خدمة التعرف على الكلام غير متاحة. يمكنك متابعة الكتابة.',
      'no-speech':'لم نلتقط كلامًا. حاول مرة أخرى أو اكتب الفكرة.',
      'audio-capture':'تعذر الوصول إلى الميكروفون.',
      'network':'تعذر الاتصال بخدمة التعرف على الكلام.'
    };
    status.textContent = messages[event.error] || 'تعذر إكمال الإدخال الصوتي. يمكنك متابعة الكتابة.';
  };
  voiceRecognition.onend = () => {
    voiceActive = false;
    button.textContent = '🎙 إدخال صوتي';
    button.setAttribute('aria-pressed', 'false');
  };
  button.addEventListener('click', () => {
    if (voiceActive) {
      voiceRecognition.stop();
      status.textContent = 'جارٍ إنهاء التسجيل...';
      return;
    }
    try {
      status.textContent = 'يُرجى السماح للمتصفح باستخدام الميكروفون عند الطلب.';
      voiceRecognition.start();
    } catch {
      status.textContent = 'تعذر بدء التسجيل. انتظر لحظة ثم حاول مرة أخرى.';
    }
  });
}

const BACKUP_FORMAT = 'fikraty-encrypted-backup';
const BACKUP_ITERATIONS = 310000;
const BACKUP_MAX_BYTES = 25 * 1024 * 1024;
function bytesToBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}
function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function deriveBackupKey(password, salt, usages) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {name:'PBKDF2', salt, iterations:BACKUP_ITERATIONS, hash:'SHA-256'},
    material,
    {name:'AES-GCM', length:256},
    false,
    usages
  );
}
async function encryptBackupData(payload, password) {
  if (typeof password !== 'string' || password.length < 12) throw new Error('استخدم عبارة مرور من 12 حرفًا على الأقل.');
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  if (plain.byteLength > BACKUP_MAX_BYTES) throw new Error('حجم النسخة الاحتياطية أكبر من الحد المسموح.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt, ['encrypt']);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, plain);
  return {
    format:BACKUP_FORMAT, version:1, cipher:'AES-256-GCM',
    kdf:'PBKDF2-SHA-256', iterations:BACKUP_ITERATIONS,
    salt:bytesToBase64(salt), iv:bytesToBase64(iv),
    ciphertext:bytesToBase64(new Uint8Array(encrypted))
  };
}
function validateBackupPayload(payload) {
  if (!payload || payload.format !== 'fikraty-backup' || payload.version !== 1 || !payload.data) {
    throw new Error('ملف النسخة الاحتياطية غير صالح أو غير مدعوم.');
  }
  for (const name of ['ideas','projects','tasks', ...(payload.data.vents === undefined ? [] : ['vents'])]) {
    const records = payload.data[name];
    if (!Array.isArray(records) || records.length > 100000) throw new Error('بيانات النسخة الاحتياطية غير مكتملة.');
    const ids = new Set();
    for (const record of records) {
      if (!record || typeof record !== 'object' || Array.isArray(record) || typeof record.id !== 'string' || !record.id || record.id.length > 200 || ids.has(record.id)) {
        throw new Error('تحتوي النسخة الاحتياطية على سجل غير صالح أو معرّف مكرر.');
      }
      ids.add(record.id);
    }
  }
  return payload;
}
async function decryptBackupData(envelope, password) {
  if (!envelope || envelope.format !== BACKUP_FORMAT || envelope.version !== 1 ||
      envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-SHA-256' ||
      !Number.isInteger(envelope.iterations) || envelope.iterations < 100000 || envelope.iterations > 1000000) {
    throw new Error('صيغة النسخة الاحتياطية غير مدعومة.');
  }
  if (typeof password !== 'string' || !password) throw new Error('أدخل عبارة مرور النسخة الاحتياطية.');
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length > BACKUP_MAX_BYTES || ciphertext.length < 16) {
    throw new Error('ملف النسخة الاحتياطية تالف أو غير مكتمل.');
  }
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    {name:'PBKDF2', salt, iterations:envelope.iterations, hash:'SHA-256'},
    keyMaterial, {name:'AES-GCM', length:256}, false, ['decrypt']
  );
  let plain;
  try { plain = await crypto.subtle.decrypt({name:'AES-GCM', iv}, key, ciphertext); }
  catch { throw new Error('تعذر فتح النسخة. تأكد من عبارة المرور وسلامة الملف.'); }
  try { return validateBackupPayload(JSON.parse(new TextDecoder().decode(plain))); }
  catch (error) { if (error instanceof SyntaxError) throw new Error('محتوى النسخة الاحتياطية غير قابل للقراءة.'); throw error; }
}
async function createBackupPayload() {
  const [ideas, projects, tasks, vents] = await Promise.all([getAllIdeas(), getAllProjects(), getAllTasks(), getAll('vents')]);
  return {format:'fikraty-backup', version:1, exportedAt:new Date().toISOString(), appVersion:'0.5.0', data:{ideas,projects,tasks,vents}};
}
async function restoreBackupData(payload) {
  validateBackupPayload(payload);
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      const stores = ['ideas','projects','tasks', ...(Array.isArray(payload.data.vents) ? ['vents'] : [])];
      transaction = db.transaction(stores, 'readwrite');
      for (const name of stores) {
        const store = transaction.objectStore(name);
        store.clear();
        payload.data[name].forEach(record => store.put(record));
      }
    } catch (error) { reject(error); return; }
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error('تعذرت استعادة النسخة؛ لم تكتمل عملية الاستبدال.'));
    transaction.onerror = () => reject(transaction.error || new Error('حدث خطأ أثناء استعادة النسخة.'));
  });
}
window.FikratyBackup = {encryptBackupData, decryptBackupData, validateBackupPayload, restoreBackupData, createBackupPayload};

async function init() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => showToast('تعذر تفعيل وضع العمل دون إنترنت في هذا المتصفح.'));
  }
  try { await openDatabase(); await renderAll(); }
  catch (error) { showToast(error.message || 'تعذر فتح مساحة الحفظ المحلية.'); }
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
    document.addEventListener('click', async event => {
    const nav = event.target.closest('[data-view]');
    if (nav) { navigate(nav.dataset.view); return; }
    const ideaAction = event.target.closest('#all-ideas [data-action]');
    if (ideaAction) {
      const idea = (await getAllIdeas()).find(item => item.id === ideaAction.dataset.id);
      if (!idea) return showToast('الفكرة لم تعد موجودة.');
      if (ideaAction.dataset.action === 'edit') {
        document.getElementById('idea-id').value = idea.id;
        const relatedSelect = document.getElementById('idea-related');
        if (relatedSelect) Array.from(relatedSelect.options).forEach(option => { option.selected = (Array.isArray(idea.relatedIds) ? idea.relatedIds : []).includes(option.value); });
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
    const editProjectButton = event.target.closest('[data-edit-project]');
    if (editProjectButton) {
      const project = (await getAllProjects()).find(item => item.id === editProjectButton.dataset.editProject);
      if (!project) return showToast('المشروع لم يعد موجودًا.');
      document.getElementById('project-id').value = project.id;
      document.getElementById('project-title').value = project.title || '';
      document.getElementById('project-description').value = project.description || '';
      document.getElementById('project-status').value = project.status || 'planned';
      const linkedIds = Array.isArray(project.ideaIds) ? project.ideaIds : (project.ideaId ? [project.ideaId] : []);
      Array.from(document.getElementById('project-ideas').options).forEach(option => { option.selected = linkedIds.includes(option.value); });
      document.getElementById('save-project-btn').textContent = 'حفظ التعديلات';
      document.getElementById('cancel-project-edit').hidden = false;
      document.getElementById('project-form-hint').textContent = 'تعديل المشروع المحفوظ مع الاحتفاظ بتاريخ إنشائه';
      navigate('projects');
      document.getElementById('project-form').scrollIntoView({behavior:'smooth',block:'center'});
      document.getElementById('project-title').focus();
      return;
    }
    const editTaskButton = event.target.closest('[data-edit-task]');
    if (editTaskButton) {
      const task = (await getAllTasks()).find(item => item.id === editTaskButton.dataset.editTask);
      if (!task) return showToast('المهمة لم تعد موجودة.');
      document.getElementById('task-id').value = task.id;
      document.getElementById('task-title').value = task.title || '';
      document.getElementById('task-notes').value = task.notes || '';
      document.getElementById('task-project').value = task.projectId || '';
      document.getElementById('task-idea').value = task.ideaId || '';
      document.getElementById('task-due').value = task.dueDate || '';
      document.getElementById('task-priority').value = task.priority || 'normal';
      if (task.reminderAt) {
        const reminderDate = new Date(task.reminderAt);
        document.getElementById('task-reminder').value = new Date(reminderDate.getTime() - reminderDate.getTimezoneOffset()*60000).toISOString().slice(0,16);
      } else {
        document.getElementById('task-reminder').value = '';
      }
      document.getElementById('save-task-btn').textContent = 'حفظ التعديلات';
      document.getElementById('cancel-task-edit').hidden = false;
      document.getElementById('task-form-hint').textContent = 'تعديل المهمة مع الاحتفاظ بحالتها وتاريخ إنشائها';
      navigate('tasks');
      document.getElementById('task-form').scrollIntoView({behavior:'smooth',block:'center'});
      document.getElementById('task-title').focus();
      return;
    }
    const deleteProjectButton = event.target.closest('[data-delete-project]');
    if (deleteProjectButton) {
      const id = deleteProjectButton.dataset.deleteProject;
      const project = (await getAllProjects()).find(item => item.id === id);
      if (!project || !confirm(`حذف المشروع «${project.title}»؟ ستظل المهام محفوظة دون ارتباط بهذا المشروع.`)) return;
      try {
        await deleteProject(id);
        await renderAll();
        showToast('تم حذف المشروع مع الاحتفاظ بمهامه دون ارتباط به.');
      } catch {
        showToast('تعذر حذف المشروع. لم تُحذف بياناته أو مهامه.');
      }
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
      try { const now = Date.now(); const reopening = task.status === 'done'; await saveTask({...task,status:reopening?'open':'done',completedAt:reopening ? null : now,updatedAt:now}); await renderAll(); showToast(reopening?'تمت إعادة فتح المهمة.':'أحسنت، تم إكمال المهمة.'); } catch { showToast('تعذر تحديث حالة المهمة.'); }
    }
  });
  setupVoiceInput();
  document.getElementById('welcome-add').addEventListener('click', () => { document.getElementById('idea-title').focus(); document.getElementById('idea-form').scrollIntoView({behavior:'smooth',block:'center'}); });
  document.getElementById('idea-search').addEventListener('input', renderIdeas);
  document.getElementById('all-ideas').addEventListener('click', () => {});
  document.getElementById('cancel-edit').addEventListener('click', resetIdeaForm);
  document.getElementById('quick-capture-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!db) return showToast('مساحة الحفظ غير متاحة حاليًا.');
    const raw = document.getElementById('quick-capture-text').value.trim();
    if (!raw) return showToast('اكتب الفكرة أولًا.');
    const lines = raw.split(/\r?\n/);
    const firstLine = (lines.shift() || '').trim();
    const title = (firstLine || raw).slice(0, 100);
    const overflow = firstLine.length > 100 ? firstLine.slice(100) : '';
    const notes = [overflow, ...lines].filter(Boolean).join('\n').trim();
    try {
      const now = Date.now();
      await saveIdea({id:newId(),title,notes,createdAt:now,updatedAt:now,syncState:'local-only',captureMethod:'quick'});
      event.target.reset();
      await renderAll();
      showToast('تم التقاط الفكرة وحفظها على هذا الجهاز.');
    } catch {
      showToast('تعذر حفظ الفكرة السريعة. لم نحذف أي بيانات موجودة.');
    }
  });
  document.getElementById('idea-form').addEventListener('submit', async event => {
    event.preventDefault(); if (!db) return showToast('مساحة الحفظ غير متاحة حاليًا.');
    const title = document.getElementById('idea-title').value.trim(); const notes = document.getElementById('idea-notes').value.trim(); const existingId = document.getElementById('idea-id').value;
    if (!title) return;
    try {
      const ideas = await getAllIdeas();
      const previous = existingId ? ideas.find(item => item.id === existingId) : null;
      if (existingId && !previous) return showToast('الفكرة لم تعد موجودة. حدّث القائمة وحاول مجددًا.');
      const relatedSelect = document.getElementById('idea-related');
      const relatedIds = relatedSelect ? Array.from(relatedSelect.selectedOptions).map(option => option.value).filter(id => id !== existingId) : [];
      const now = Date.now();
      await saveIdea({...(previous || {}),id:previous?.id || newId(),title,notes,relatedIds,createdAt:previous?.createdAt || now,updatedAt:now,syncState:previous?.syncState || 'local-only'});
      resetIdeaForm(); await renderAll(); showToast(existingId?'تم تحديث الفكرة وروابطها.':'اتحفظت فكرتك وروابطها على هذا الجهاز.');
    } catch { showToast('لم يتم الحفظ. لم نحذف أي بيانات موجودة.'); }
  });
  document.getElementById('project-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!db) return showToast('مساحة الحفظ غير متاحة حاليًا.');
    const title = document.getElementById('project-title').value.trim();
    if (!title) return;
    const id = document.getElementById('project-id').value;
    try {
      const projects = await getAllProjects();
      const previous = id ? projects.find(item => item.id === id) : null;
      if (id && !previous) return showToast('المشروع لم يعد موجودًا. حدّث القائمة وحاول مجددًا.');
      const ideaIds = Array.from(document.getElementById('project-ideas').selectedOptions).map(option => option.value).filter(Boolean);
      const now = Date.now();
      await saveProject({
        ...(previous || {}),
        id: previous?.id || newId(),
        title,
        description: document.getElementById('project-description').value.trim(),
        ideaIds,
        ideaId: ideaIds[0] || '',
        status: document.getElementById('project-status').value,
        createdAt: previous?.createdAt || now,
        updatedAt: now,
        syncState: previous?.syncState || 'local-only'
      });
      resetProjectForm();
      await renderAll();
      showToast(previous ? 'تم تحديث المشروع على هذا الجهاز.' : 'تم حفظ المشروع على هذا الجهاز.');
    } catch {
      showToast('تعذر حفظ المشروع أو تحديثه. لم نحذف أي بيانات موجودة.');
    }
  });
  document.getElementById('cancel-project-edit').addEventListener('click', resetProjectForm);
  document.getElementById('projects-list').addEventListener('change', async event => {
    const select = event.target.closest('[data-project-status]'); if (!select) return;
    try { const project = (await getAllProjects()).find(item => item.id === select.dataset.projectStatus); if (project) await saveProject({...project,status:select.value,updatedAt:Date.now()}); await renderAll(); showToast('تم تحديث حالة المشروع.'); }
    catch { showToast('تعذر تحديث حالة المشروع.'); }
  });
  document.getElementById('task-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!db) return showToast('مساحة الحفظ غير متاحة حاليًا.');
    const title = document.getElementById('task-title').value.trim();
    if (!title) return;
    const id = document.getElementById('task-id').value;
    try {
      const tasks = await getAllTasks();
      const previous = id ? tasks.find(item => item.id === id) : null;
      if (id && !previous) return showToast('المهمة لم تعد موجودة. حدّث القائمة وحاول مجددًا.');
      const reminderInput = document.getElementById('task-reminder').value;
      const reminderAt = reminderInput ? new Date(reminderInput).toISOString() : '';
      const now = Date.now();
      const changedReminder = reminderAt !== (previous?.reminderAt || '');
      await saveTask({
        ...(previous || {}),
        id: previous?.id || newId(),
        title,
        notes: document.getElementById('task-notes').value.trim(),
        projectId: document.getElementById('task-project').value,
        ideaId: document.getElementById('task-idea').value,
        dueDate: document.getElementById('task-due').value,
        priority: document.getElementById('task-priority').value,
        reminderAt,
        reminderShownAt: changedReminder ? null : (previous?.reminderShownAt || null),
        status: previous?.status || 'open',
        completedAt: previous?.completedAt || null,
        createdAt: previous?.createdAt || now,
        updatedAt: now,
        syncState: previous?.syncState || 'local-only'
      });
      resetTaskForm();
      await renderAll();
      showToast(previous ? 'تم تحديث المهمة على هذا الجهاز.' : 'تم حفظ المهمة على هذا الجهاز.');
    } catch {
      showToast('تعذر حفظ المهمة أو تحديثها. لم نحذف أي بيانات موجودة.');
    }
  });
  document.getElementById('cancel-task-edit').addEventListener('click', resetTaskForm);
  document.getElementById('enable-notifications').addEventListener('click', async () => { if (!('Notification' in window)) return showToast('هذا المتصفح لا يدعم إشعارات النظام.'); const permission = await Notification.requestPermission(); document.getElementById('notification-status').textContent = permission === 'granted' ? 'تم السماح بإشعارات المتصفح' : 'لم يتم السماح بإشعارات المتصفح'; showToast(permission === 'granted' ? 'تم تفعيل الإشعارات.' : 'لم يتم منح إذن الإشعارات.'); });

  document.getElementById('backup-export').addEventListener('click', async () => {
    const password = document.getElementById('backup-password').value;
    const status = document.getElementById('backup-status');
    try {
      if (!db) throw new Error('مساحة الحفظ غير متاحة حاليًا.');
      status.textContent = 'جارٍ تجهيز نسخة مشفرة...';
      const payload = await createBackupPayload();
      const envelope = await encryptBackupData(payload, password);
      const blob = new Blob([JSON.stringify(envelope, null, 2)], {type:'application/json'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `fikraty-backup-${new Date().toISOString().slice(0,10)}.json`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = 'تم إنشاء نسخة احتياطية مشفرة. احتفظ بالملف وعبارة المرور في مكان آمن.';
    } catch (error) { status.textContent = error.message || 'تعذر إنشاء النسخة الاحتياطية.'; }
  });
  document.getElementById('backup-import').addEventListener('click', async () => {
    const file = document.getElementById('backup-file').files[0];
    const password = document.getElementById('restore-password').value;
    const status = document.getElementById('backup-status');
    try {
      if (!db) throw new Error('مساحة الحفظ غير متاحة حاليًا.');
      if (!file) throw new Error('اختر ملف النسخة الاحتياطية أولًا.');
      if (file.size > BACKUP_MAX_BYTES) throw new Error('حجم الملف أكبر من الحد المسموح.');
      const envelope = JSON.parse(await file.text());
      const payload = await decryptBackupData(envelope, password);
      const counts = ['ideas','projects','tasks'].map(name => payload.data[name].length);
      const ventCount = Array.isArray(payload.data.vents) ? payload.data.vents.length : 0;
      if (!window.confirm(`سيتم استبدال البيانات المحلية الحالية بالنسخة المختارة.\nالأفكار: ${counts[0]} — المشروعات: ${counts[1]} — المهام: ${counts[2]}\nهل تريد المتابعة؟`)) return;
      status.textContent = 'جارٍ استعادة البيانات...';
      await restoreBackupData(payload);
      await renderAll();
      document.getElementById('backup-file').value = '';
      document.getElementById('restore-password').value = '';
      status.textContent = 'اكتملت الاستعادة بنجاح على هذا الجهاز.';
    } catch (error) { status.textContent = error.message || 'تعذرت استعادة النسخة الاحتياطية.'; }
  });

  await checkReminders();
  setInterval(() => checkReminders().catch(()=>{}), 60000);

  window.dispatchEvent(new Event('fikraty:ready'));
}
window.addEventListener('DOMContentLoaded', init);
