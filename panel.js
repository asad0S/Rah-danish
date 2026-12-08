import { db, rtdb, auth } from './firebase-config.js';
import {
  collection, getDocs, doc, updateDoc, addDoc,
  serverTimestamp, onSnapshot, query, where, deleteDoc, getDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {
  ref, set, onDisconnect, onValue
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

/* ================== بررسی توکن ================== */
const token = localStorage.getItem('maktab_token');
const userJson = localStorage.getItem('maktab_user');

if (!token || !userJson) {
  window.location.href = 'index.html';
  throw new Error('no-session');
}

let currentUser = JSON.parse(userJson);

/* ================== بررسی بند بودن حساب ================== */
if (currentUser.blocked === true) {
  document.body.innerHTML = `
    <div style="
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      font-family: 'Vazirmatn', sans-serif;
      background: #eef2f8;
      direction: rtl;
    ">
      <div style="
        background: #fff;
        border-radius: 24px;
        padding: 48px 36px;
        max-width: 460px;
        text-align: center;
        box-shadow: 0 24px 60px -12px rgba(10,23,64,0.22);
      ">
        <div style="
          width: 72px; height: 72px;
          margin: 0 auto 20px;
          border-radius: 50%;
          background: #fbeaea;
          display: grid; place-items: center;
          color: #c93b3b;
          font-size: 36px;
        ">🚫</div>
        <h1 style="font-size: 22px; font-weight: 900; color: #0f2259; margin-bottom: 10px;">
          حساب شما بند شده است
        </h1>
        <p style="font-size: 14px; color: #5b6884; line-height: 2; margin-bottom: 24px;">
          دسترسی شما به سیستم توسط مدیر موقتاً بند شده است.
          لطفاً با مدیر مکتب تماس بگیرید.
        </p>
        <a href="index.html" style="
          display: inline-block;
          padding: 12px 28px;
          border-radius: 12px;
          background: #16307a;
          color: #fff;
          text-decoration: none;
          font-size: 14px;
          font-weight: 800;
        ">بازگشت به صفحه ورود</a>
      </div>
    </div>
  `;
  throw new Error('account-blocked');
}

/* ================== نگاشت صنف ================== */
const GRADE_NAMES = {
  '7': 'هفتم', '8': 'هشتم', '9': 'نهم',
  '10': 'دهم', '11': 'یازدهم', '12': 'دوازدهم'
};
function gradeText(classLevel) {
  if (classLevel === 'teacher') return 'معلم';
  return `صنف ${GRADE_NAMES[classLevel] || classLevel}`;
}
function gradeWithNumber(classLevel, classNumber) {
  const base = gradeText(classLevel);
  if (classLevel === 'teacher') return base;
  return classNumber ? `${base} (${classNumber})` : base;
}

/* ================== Presence ================== */
const myStatusRef = ref(rtdb, `status/${currentUser.uid}`);
function markOnline() {
  set(myStatusRef, {
    state: 'online',
    name: currentUser.name || '',
    lastChanged: Date.now()
  }).catch(() => {});
}
const connectedRef = ref(rtdb, '.info/connected');
onValue(connectedRef, (snap) => {
  if (snap.val() === false) return;
  onDisconnect(myStatusRef)
    .set({ state: 'offline', name: currentUser.name || '', lastChanged: Date.now() })
    .then(() => markOnline())
    .catch(() => {});
});
window.addEventListener('beforeunload', () => {
  try { set(myStatusRef, { state: 'offline', name: currentUser.name || '', lastChanged: Date.now() }); } catch (e) {}
});

/* =====================================================
   Cache Layer
   ===================================================== */
const CACHE_VERSION = 1;
const CACHE_PREFIX = `rd_user_cache_v${CACHE_VERSION}_`;

function cacheKey(name) { return CACHE_PREFIX + name; }

function cacheGet(name) {
  try {
    const raw = localStorage.getItem(cacheKey(name));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) { return null; }
}

function cacheSet(name, data) {
  try {
    localStorage.setItem(cacheKey(name), JSON.stringify({ data, ts: Date.now() }));
  } catch (e) {}
}

function invalidateCache(patterns) {
  try {
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(CACHE_PREFIX)) continue;
      const short = k.slice(CACHE_PREFIX.length);
      if (patterns.some(p => short.includes(p))) toRemove.push(k);
    }
    toRemove.forEach(k => localStorage.removeItem(k));
  } catch (e) {}
}

function ensureLoadingIndicator(container) {
  let el = container.querySelector('.cache-loading-indicator');
  if (!el) {
    el = document.createElement('div');
    el.className = 'cache-loading-indicator';
    el.innerHTML = `
      <span class="cli-spinner"></span>
      <span class="cli-text">در حال بارگذاری از سرور...</span>
    `;
    container.appendChild(el);
  }
  el.style.display = 'flex';
  return el;
}

async function loadCollectionWithCache(cacheName, collectionName, container, onData) {
  const cached = cacheGet(cacheName);

  if (cached && cached.data) {
    try { onData(cached.data); } catch (e) {}
  } else {
    container.innerHTML = '<div class="empty">در حال بارگذاری...</div>';
  }

  let loaderEl = null;
  if (cached && cached.data) {
    loaderEl = ensureLoadingIndicator(container);
  }

  try {
    const snap = await getDocs(collection(db, collectionName));
    const items = [];
    snap.forEach(d => items.push({ id: d.id, ...d.data() }));
    cacheSet(cacheName, items);
    try { onData(items); } catch (e) {}
    if (loaderEl) loaderEl.style.display = 'none';
    return items;
  } catch (e) {
    console.warn(`load ${collectionName} error:`, e);
    if (loaderEl) loaderEl.style.display = 'none';
    if (!cached || !cached.data) {
      container.innerHTML = `<div class="empty">خطا: ${e.message}</div>`;
    }
    return cached?.data || [];
  }
}

async function loadDocWithCache(cacheName, collectionName, docId, onData) {
  const cached = cacheGet(cacheName);
  if (cached && cached.data) {
    try { onData(cached.data); } catch (e) {}
  }
  try {
    const snap = await getDoc(doc(db, collectionName, docId));
    const data = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    cacheSet(cacheName, data);
    try { onData(data); } catch (e) {}
    return data;
  } catch (e) {
    return cached?.data || null;
  }
}

/* ================== ابزار عکس پروفایل ================== */
function compressAvatarToBase64(file, maxSize = 400, quality = 0.75) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('no-file')); return; }
    if (!file.type.startsWith('image/')) { reject(new Error('not-image')); return; }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read-error'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('load-error'));
      img.onload = () => {
        const { width, height } = img;
        const side = Math.min(width, height);
        const sx = Math.floor((width - side) / 2);
        const sy = Math.floor((height - side) / 2);
        const outSize = Math.min(side, maxSize);

        const canvas = document.createElement('canvas');
        canvas.width = outSize;
        canvas.height = outSize;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, sx, sy, side, side, 0, 0, outSize, outSize);

        let base64;
        try {
          base64 = canvas.toDataURL('image/jpeg', quality);
        } catch (e) {
          reject(new Error('compress-error'));
          return;
        }
        resolve(base64);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ================== نمایش کاربر ================== */
function roleLabel() {
  if (currentUser.role === 'teacher') return 'معلم';
  return `شاگرد — ${gradeWithNumber(currentUser.classLevel, currentUser.classNumber)}`;
}

function setAvatarElement(el, name, avatarBase64) {
  if (!el) return;
  if (avatarBase64) {
    el.style.backgroundImage = `url(${avatarBase64})`;
    el.style.backgroundSize = 'cover';
    el.style.backgroundPosition = 'center';
    el.textContent = '';
  } else {
    el.style.backgroundImage = '';
    el.textContent = (name || '?').trim().charAt(0) || '?';
  }
}

function renderUser() {
  document.getElementById('userName').textContent = currentUser.name;
  document.getElementById('userRole').textContent = roleLabel();

  const avatarEl = document.getElementById('userAvatar');
  setAvatarElement(avatarEl, currentUser.name, currentUser.avatarBase64);

  document.getElementById('profName').value = currentUser.name || '';
  document.getElementById('profFather').value = currentUser.father || '';
  document.getElementById('profClass').value = currentUser.classLevel || '7';
  document.getElementById('profNumber').value = currentUser.classNumber || '';
  document.getElementById('profPhone').value = currentUser.phone || '';

  setAvatarElement(document.getElementById('profileAvatar'), currentUser.name, currentUser.avatarBase64);
  setAvatarElement(document.getElementById('profAvatarPreview'), currentUser.name, currentUser.avatarBase64);

  document.getElementById('profileDisplayName').textContent = currentUser.name || '';
  document.getElementById('profileDisplayRole').textContent = roleLabel();

  toggleProfileTeacherFields();
}

const profClass = document.getElementById('profClass');
const profFatherField = document.getElementById('profFatherField');
const profFather = document.getElementById('profFather');
const profNumberField = document.getElementById('profNumberField');
const profNumber = document.getElementById('profNumber');

function toggleProfileTeacherFields() {
  const isTeacher = profClass.value === 'teacher';
  profFatherField.style.display = isTeacher ? 'none' : '';
  profNumberField.style.display = isTeacher ? 'none' : '';
  profFather.required = !isTeacher;
  profNumber.required = !isTeacher;
}
profClass.addEventListener('change', toggleProfileTeacherFields);

renderUser();

/* ---- انتخاب عکس پروفایل در پروفایل ---- */
const profAvatarInput = document.getElementById('profAvatar');
const profAvatarPreview = document.getElementById('profAvatarPreview');
let newAvatarBase64 = null; // null = تغییری نکرده، '' = حذف، 'data:...' = عکس جدید

profAvatarInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const b64 = await compressAvatarToBase64(file, 400, 0.75);
    newAvatarBase64 = b64;
    setAvatarElement(profAvatarPreview, currentUser.name, b64);
  } catch (err) {
    alert('خطا در پردازش عکس: ' + err.message);
  }
});

/* ================== ناوبری ================== */
const navItems = document.querySelectorAll('.nav-item');
const pages = document.querySelectorAll('.page');
const pageTitle = document.getElementById('pageTitle');
const pageSub = document.getElementById('pageSub');

const pageMeta = {
  home: { title: 'خانه', sub: 'خوش آمدید به ره‌دانش' },
  summaries: { title: 'خلاصه مضامین', sub: 'صنف خود را انتخاب کنید' },
  questions: { title: 'بانک سوالات', sub: 'سوالات امتحانی' },
  students: { title: 'شاگردان', sub: 'لیست همه شاگردان مکتب' },
  news: { title: 'اخبار جدید', sub: 'آخرین خبرها و اعلان‌ها' },
  exams: { title: 'امتحانات آنلاین', sub: 'امتحانات و نتایج' },
  kankor: { title: 'فورم‌های کانکور', sub: 'آمادگی برای کانکور' },
  profile: { title: 'پروفایل', sub: 'اطلاعات خود را ویرایش کنید' },
  about: { title: 'درباره', sub: 'درباره ره‌دانش' }
};

function navigateTo(page) {
  const targetNav = document.querySelector(`.nav-item[data-page="${page}"]`);
  if (!targetNav) return;
  navItems.forEach(i => i.classList.remove('active'));
  pages.forEach(p => p.classList.remove('active'));
  targetNav.classList.add('active');
  document.getElementById('page-' + page).classList.add('active');
  pageTitle.textContent = pageMeta[page].title;
  pageSub.textContent = pageMeta[page].sub;

  if (page === 'summaries') initSummariesPage();
  if (page === 'questions') initQuestionsPage();
  if (page === 'students') loadStudents();
  if (page === 'news') loadNews();
  if (page === 'exams') loadExams();
  if (page === 'kankor') loadKankor();
}

navItems.forEach(item => {
  item.addEventListener('click', () => navigateTo(item.dataset.page));
});

document.getElementById('userInfoBtn').addEventListener('click', () => {
  navigateTo('profile');
});

document.querySelectorAll('.card.stat[data-goto]').forEach(card => {
  card.addEventListener('click', () => {
    navigateTo(card.dataset.goto);
  });
});

/* ================== خروج ================== */
document.getElementById('logoutBtn').addEventListener('click', async () => {
  try {
    await set(myStatusRef, { state: 'offline', name: currentUser.name || '', lastChanged: Date.now() });
  } catch (e) {}
  localStorage.removeItem('maktab_token');
  localStorage.removeItem('maktab_user');
  window.location.href = 'index.html';
});

/* ================== آمار ================== */
async function loadStats() {
  try {
    const [users, questions, summaries, exams] = await Promise.all([
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'questions')),
      getDocs(collection(db, 'summaries')),
      getDocs(collection(db, 'exams'))
    ]);
    const studentCount = users.docs.filter(d => d.data().role === 'student').length;
    document.getElementById('statStudents').textContent = studentCount;
    document.getElementById('statQuestions').textContent = questions.size;
    document.getElementById('statSummaries').textContent = summaries.size;
    document.getElementById('statExams').textContent = exams.size;
  } catch (e) { console.error('خطا در آمار:', e); }
}

/* ================== داده‌های ثابت ================== */
const GRADES = [
  { id: '7', name: 'صنف هفتم', icon: '۷' },
  { id: '8', name: 'صنف هشتم', icon: '۸' },
  { id: '9', name: 'صنف نهم', icon: '۹' },
  { id: '10', name: 'صنف دهم', icon: '۱۰' },
  { id: '11', name: 'صنف یازدهم', icon: '۱۱' },
  { id: '12', name: 'صنف دوازدهم', icon: '۱۲' }
];

/* ================== تاریخ عددی ================== */
function formatDateNumeric(dateObj) {
  if (!dateObj) return '';
  try {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    return `${y}/${m}/${day}`;
  } catch (e) { return ''; }
}
function formatTimestampNumeric(ts) {
  if (!ts) return '';
  const d = ts?.toDate?.();
  if (!d) return '';
  return formatDateNumeric(d);
}

/* =====================================================
   خلاصه مضامین
   ===================================================== */
function initSummariesPage() {
  document.getElementById('summariesSubjects').innerHTML = '';
  document.getElementById('summariesSubjects').style.display = 'none';
  document.getElementById('summariesList').innerHTML = '';
  document.getElementById('summariesList').style.display = 'none';
  showSummariesGrades();
}

function showSummariesGrades() {
  const gradeGrid = document.getElementById('summariesClasses');
  const subjectGrid = document.getElementById('summariesSubjects');
  const listEl = document.getElementById('summariesList');

  subjectGrid.style.display = 'none';
  subjectGrid.innerHTML = '';
  listEl.style.display = 'none';
  listEl.innerHTML = '';
  gradeGrid.style.display = 'grid';

  gradeGrid.innerHTML = GRADES.map(g => `
    <div class="grade-card" data-grade="${g.id}">
      <div class="grade-icon">${g.icon}</div>
      <h3>${g.name}</h3>
      <p>مشاهده مضامین</p>
    </div>
  `).join('');

  gradeGrid.querySelectorAll('.grade-card').forEach(card => {
    card.addEventListener('click', () => showSummariesSubjects(card.dataset.grade));
  });
}

async function showSummariesSubjects(gradeId) {
  const gradeGrid = document.getElementById('summariesClasses');
  const subjectGrid = document.getElementById('summariesSubjects');
  const listEl = document.getElementById('summariesList');

  gradeGrid.style.display = 'none';
  listEl.style.display = 'none';
  listEl.innerHTML = '';

  subjectGrid.style.display = 'grid';
  subjectGrid.innerHTML = `<div class="empty" style="grid-column: 1 / -1;">در حال بارگذاری...</div>`;

  const gradeName = GRADE_NAMES[gradeId] || gradeId;
  const cacheName = `subjects_summaries_grade_${gradeId}`;

  function renderSubjects(subjects) {
    subjectGrid.innerHTML = `
      <div style="grid-column: 1 / -1;">
        <button class="back-btn" id="summariesBackBtn">بازگشت به صنف‌ها</button>
        <h3 class="section-title" style="margin-top:14px;">${gradeName}</h3>
      </div>
      ${subjects.length === 0
        ? `<div class="empty" style="grid-column: 1 / -1;">هنوز مضمونی برای این صنف ثبت نشده است.</div>`
        : subjects.map(s => `
            <div class="subject-card" data-subject-doc="${s.id}">
              <div class="subject-image">
                ${s.imageBase64
                  ? `<img src="${escapeHtml(s.imageBase64)}" alt="${escapeHtml(s.name)}">`
                  : `<div class="subject-image-placeholder">📚</div>`}
              </div>
              <div class="subject-info">
                <h4>${escapeHtml(s.name)}</h4>
                <span class="subject-arrow">مشاهده ←</span>
              </div>
            </div>
          `).join('')}
    `;

    document.getElementById('summariesBackBtn').addEventListener('click', showSummariesGrades);

    subjectGrid.querySelectorAll('.subject-card').forEach(card => {
      card.addEventListener('click', () => openSummarySubject(card.dataset.subjectDoc, gradeId));
    });
  }

  await loadCollectionWithCache(
    cacheName,
    'subjects',
    subjectGrid,
    (items) => {
      const filtered = items
        .filter(s => s.context === 'summaries' && String(s.classLevel) === String(gradeId))
        .sort((a, b) => {
          const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
          const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
          return ta - tb;
        });
      renderSubjects(filtered);
    }
  );
}

async function openSummarySubject(subjectDocId, gradeId) {
  const subjectGrid = document.getElementById('summariesSubjects');
  const listEl = document.getElementById('summariesList');

  subjectGrid.style.display = 'none';
  subjectGrid.innerHTML = '';
  listEl.style.display = 'flex';
  listEl.innerHTML = '<div class="empty">در حال بارگذاری...</div>';

  const cacheNameSubject = `subject_${subjectDocId}`;
  let subject = null;

  await loadDocWithCache(cacheNameSubject, 'subjects', subjectDocId, (data) => {
    if (data && !subject) {
      subject = data;
      buildUI();
    }
  });

  if (!subject) {
    listEl.innerHTML = '<div class="empty">مضمون یافت نشد.</div>';
    return;
  }

  buildUI();

  function buildUI() {
    const gradeName = GRADE_NAMES[gradeId] || gradeId;

    listEl.innerHTML = `
      <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:12px;">
        <button class="back-btn" id="backToSummariesSubjects">بازگشت به مضامین</button>
      </div>

      <div class="subject-hero">
        ${subject.imageBase64 ? `<img src="${escapeHtml(subject.imageBase64)}" alt="" class="subject-hero-img">` : ''}
        <div class="subject-hero-info">
          <h3 class="section-title" style="margin:0 0 4px;">${escapeHtml(subject.name)}</h3>
          <p style="color:#5b6884; font-size:13px; font-weight:600;">${gradeName}</p>
        </div>
      </div>

      <h4 class="section-title" style="margin-top:20px;">خلاصه‌های این مضمون</h4>
      <div id="innerSummariesList" class="list"><div class="empty">در حال بارگذاری...</div></div>
    `;

    document.getElementById('backToSummariesSubjects').addEventListener('click', () => showSummariesSubjects(gradeId));

    loadSummariesForSubject(subjectDocId);
  }
}

async function loadSummariesForSubject(subjectDocId) {
  const dataList = document.getElementById('innerSummariesList');
  if (!dataList) return;

  const cacheName = `summaries_for_${subjectDocId}`;

  await loadCollectionWithCache(
    cacheName,
    'summaries',
    dataList,
    (items) => {
      const filtered = items
        .filter(s => s.subjectDocId === subjectDocId)
        .sort((a, b) => {
          const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
          const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
          return ta - tb;
        });

      if (filtered.length === 0) {
        dataList.innerHTML = '<div class="empty">هنوز خلاصه‌ای برای این مضمون ثبت نشده است.</div>';
        return;
      }

      dataList.innerHTML = `
        <div class="summary-grid">
          ${filtered.map((s, idx) => `
            <div class="summary-card" data-summary-id="${s.id}">
              <div class="summary-card-image">
                ${s.imageBase64
                  ? `<img src="${escapeHtml(s.imageBase64)}" alt="${escapeHtml(s.title)}" loading="lazy">`
                  : `<div class="summary-card-placeholder">📄</div>`}
                <div class="summary-card-num">${idx + 1}</div>
              </div>
              <div class="summary-card-body">
                <h4 class="summary-card-title">${escapeHtml(s.title)}</h4>
                <div class="summary-card-actions">
                  <button class="action-btn summary-view" data-id="${s.id}" type="button">مشاهده</button>
                </div>
              </div>
            </div>
          `).join('')}
        </div>
      `;

      dataList.querySelectorAll('.summary-card-image').forEach(imgEl => {
        imgEl.addEventListener('click', () => {
          const card = imgEl.closest('.summary-card');
          const s = filtered.find(x => x.id === card.dataset.summaryId);
          if (s && s.imageBase64) openImageViewer(s.imageBase64, s.title);
        });
      });

      dataList.querySelectorAll('.summary-view').forEach(btn => {
        btn.addEventListener('click', () => {
          const s = filtered.find(x => x.id === btn.dataset.id);
          if (s && s.imageBase64) openImageViewer(s.imageBase64, s.title);
        });
      });
    }
  );
}

/* =====================================================
   بانک سوالات
   ===================================================== */
function initQuestionsPage() {
  document.getElementById('questionsSubjects').innerHTML = '';
  document.getElementById('questionsSubjects').style.display = 'none';
  document.getElementById('questionsList').innerHTML = '';
  document.getElementById('questionsList').style.display = 'none';
  showQuestionsGrades();
}

function showQuestionsGrades() {
  const gradeGrid = document.getElementById('questionsClasses');
  const subjectGrid = document.getElementById('questionsSubjects');
  const listEl = document.getElementById('questionsList');

  subjectGrid.style.display = 'none';
  subjectGrid.innerHTML = '';
  listEl.style.display = 'none';
  listEl.innerHTML = '';
  gradeGrid.style.display = 'grid';

  gradeGrid.innerHTML = GRADES.map(g => `
    <div class="grade-card" data-grade="${g.id}">
      <div class="grade-icon">${g.icon}</div>
      <h3>${g.name}</h3>
      <p>مشاهده مضامین</p>
    </div>
  `).join('');

  gradeGrid.querySelectorAll('.grade-card').forEach(card => {
    card.addEventListener('click', () => showQuestionsSubjects(card.dataset.grade));
  });
}

async function showQuestionsSubjects(gradeId) {
  const gradeGrid = document.getElementById('questionsClasses');
  const subjectGrid = document.getElementById('questionsSubjects');
  const listEl = document.getElementById('questionsList');

  gradeGrid.style.display = 'none';
  listEl.style.display = 'none';
  listEl.innerHTML = '';

  subjectGrid.style.display = 'grid';
  subjectGrid.innerHTML = `<div class="empty" style="grid-column: 1 / -1;">در حال بارگذاری...</div>`;

  const gradeName = GRADE_NAMES[gradeId] || gradeId;
  const cacheName = `subjects_questions_grade_${gradeId}`;

  function renderSubjects(subjects) {
    subjectGrid.innerHTML = `
      <div style="grid-column: 1 / -1;">
        <button class="back-btn" id="questionsBackBtn">بازگشت به صنف‌ها</button>
        <h3 class="section-title" style="margin-top:14px;">${gradeName}</h3>
      </div>
      ${subjects.length === 0
        ? `<div class="empty" style="grid-column: 1 / -1;">هنوز مضمونی برای این صنف ثبت نشده است.</div>`
        : subjects.map(s => `
            <div class="subject-card" data-subject-doc="${s.id}">
              <div class="subject-image">
                ${s.imageBase64
                  ? `<img src="${escapeHtml(s.imageBase64)}" alt="${escapeHtml(s.name)}">`
                  : `<div class="subject-image-placeholder">📚</div>`}
              </div>
              <div class="subject-info">
                <h4>${escapeHtml(s.name)}</h4>
                <span class="subject-arrow">مشاهده ←</span>
              </div>
            </div>
          `).join('')}
    `;

    document.getElementById('questionsBackBtn').addEventListener('click', showQuestionsGrades);

    subjectGrid.querySelectorAll('.subject-card').forEach(card => {
      card.addEventListener('click', () => openQuestionSubject(card.dataset.subjectDoc, gradeId));
    });
  }

  await loadCollectionWithCache(
    cacheName,
    'subjects',
    subjectGrid,
    (items) => {
      const filtered = items
        .filter(s => s.context === 'questions' && String(s.classLevel) === String(gradeId))
        .sort((a, b) => {
          const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
          const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
          return ta - tb;
        });
      renderSubjects(filtered);
    }
  );
}

async function openQuestionSubject(subjectDocId, gradeId) {
  const subjectGrid = document.getElementById('questionsSubjects');
  const listEl = document.getElementById('questionsList');

  subjectGrid.style.display = 'none';
  subjectGrid.innerHTML = '';
  listEl.style.display = 'flex';
  listEl.innerHTML = '<div class="empty">در حال بارگذاری...</div>';

  const cacheNameSubject = `subject_${subjectDocId}`;
  let subject = null;

  await loadDocWithCache(cacheNameSubject, 'subjects', subjectDocId, (data) => {
    if (data && !subject) {
      subject = data;
      buildUI();
    }
  });

  if (!subject) {
    listEl.innerHTML = '<div class="empty">مضمون یافت نشد.</div>';
    return;
  }

  buildUI();

  function buildUI() {
    const gradeName = GRADE_NAMES[gradeId] || gradeId;

    listEl.innerHTML = `
      <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:12px;">
        <button class="back-btn" id="backToQuestionsSubjects">بازگشت به مضامین</button>
      </div>

      <div class="subject-hero">
        ${subject.imageBase64 ? `<img src="${escapeHtml(subject.imageBase64)}" alt="" class="subject-hero-img">` : ''}
        <div class="subject-hero-info">
          <h3 class="section-title" style="margin:0 0 4px;">${escapeHtml(subject.name)}</h3>
          <p style="color:#5b6884; font-size:13px; font-weight:600;">${gradeName}</p>
        </div>
      </div>

      <h4 class="section-title" style="margin-top:20px;">سوالات این مضمون</h4>
      <div id="innerQuestionsList" class="list"><div class="empty">در حال بارگذاری...</div></div>
    `;

    document.getElementById('backToQuestionsSubjects').addEventListener('click', () => showQuestionsSubjects(gradeId));

    loadQuestionsForSubject(subjectDocId);
  }
}

async function loadQuestionsForSubject(subjectDocId) {
  const dataList = document.getElementById('innerQuestionsList');
  if (!dataList) return;

  const cacheName = `questions_for_${subjectDocId}`;

  await loadCollectionWithCache(
    cacheName,
    'questions',
    dataList,
    (items) => {
      const filtered = items
        .filter(q => q.subjectDocId === subjectDocId)
        .sort((a, b) => {
          const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
          const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
          return ta - tb;
        });

      if (filtered.length === 0) {
        dataList.innerHTML = '<div class="empty">هنوز سوالی برای این مضمون ثبت نشده است.</div>';
        return;
      }

      dataList.innerHTML = filtered.map((q, idx) => `
        <div class="kq-item" data-q-id="${q.id}" data-q-index="${idx}">
          <div class="kq-header">
            <span class="kq-num">${idx + 1}</span>
            <h4 class="kq-text">${escapeHtml(q.text)}</h4>
          </div>
          <div class="kq-options">
            ${(q.options || []).map((opt, i) => `
              <div class="kq-option-item ${q.correctIndex === i ? 'correct' : ''}" data-opt-index="${i}">
                <span class="kq-opt-num">${i + 1}</span>
                <span class="kq-opt-text">${escapeHtml(opt)}</span>
                ${q.correctIndex === i ? '<span class="kq-opt-badge">صحیح</span>' : ''}
              </div>
            `).join('')}
          </div>
          <div class="kq-hint"></div>
        </div>
      `).join('');

      dataList.querySelectorAll('.kq-item').forEach(item => {
        item.classList.add('answer-hidden');
        item.addEventListener('click', () => {
          item.classList.toggle('answer-hidden');
        });
      });
    }
  );
}

/* =====================================================
   شاگردان (با نمایش عکس پروفایل)
   ===================================================== */
let allStudents = [];
let statusMap = {};
let unsubStudents = null;
let unsubStatus = null;
let searchQuery = '';
let gradeFilter = 'all';
let studentsLoaded = false;
let studentsTicker = null;

function isOnlineFromStatus(status) {
  if (!status) return false;
  return status.state === 'online';
}

function formatStatusText(status, isMe) {
  if (isMe) return 'آنلاین (شما)';
  if (!status) return 'آفلاین';
  if (status.state === 'online') return 'آنلاین';
  const ts = status.lastChanged;
  if (!ts || typeof ts !== 'number') return 'آفلاین';
  const diff = Math.max(0, Date.now() - ts);
  const s = Math.floor(diff / 1000);
  const m = Math.floor(diff / 60000);
  const h = Math.floor(diff / 3600000);
  const d = Math.floor(diff / 86400000);
  if (s < 60) return `آخرین بازدید ${s} ثانیه پیش`;
  if (m < 60) return `آخرین بازدید ${m} دقیقه پیش`;
  if (h < 24) return `آخرین بازدید ${h} ساعت پیش`;
  if (d === 1) return 'آخرین بازدید دیروز';
  if (d < 30) return `آخرین بازدید ${d} روز پیش`;
  if (d < 365) return `آخرین بازدید ${Math.floor(d / 30)} ماه پیش`;
  return `آخرین بازدید ${Math.floor(d / 365)} سال پیش`;
}

function renderStudents() {
  const container = document.getElementById('studentsList');

  if (!studentsLoaded) {
    container.innerHTML = '<div class="empty">در حال بارگذاری...</div>';
    return;
  }

  let list = allStudents;
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(s =>
      String(s.name || '').toLowerCase().includes(q) ||
      String(s.father || '').toLowerCase().includes(q)
    );
  }
  if (gradeFilter !== 'all') {
    list = list.filter(s => String(s.classLevel) === String(gradeFilter));
  }

  if (list.length === 0) {
    container.innerHTML = '<div class="empty">نتیجه‌ای یافت نشد.</div>';
    return;
  }

  container.innerHTML = list.map(s => {
    const isMe = s.uid === currentUser.uid;
    const status = statusMap[s.uid];
    const online = isMe ? true : isOnlineFromStatus(status);
    const statusText = formatStatusText(status, isMe);
    const statusClass = online ? 'online' : 'offline';
    const numPart = s.classNumber ? ` (${s.classNumber})` : '';

    const actions = isMe
      ? '<span class="you-badge">شما</span>'
      : `<div class="item-actions">
           <button class="action-btn" data-action="message" data-uid="${s.uid}" data-name="${escapeHtml(s.name)}">پیام</button>
           <button class="action-btn" data-action="compete" data-uid="${s.uid}" data-name="${escapeHtml(s.name)}">رقابت</button>
         </div>`;

    const avatarStyle = s.avatarBase64
      ? `background-image:url(${escapeHtml(s.avatarBase64)}); background-size:cover; background-position:center;`
      : '';

    return `
      <div class="item" data-uid="${s.uid}">
        <div class="item-info">
          <div class="item-avatar" style="position:relative; ${avatarStyle}">
            ${s.avatarBase64 ? '' : escapeHtml((s.name || '?').charAt(0))}
            <span class="presence-dot ${statusClass}"></span>
          </div>
          <div>
            <h4>${escapeHtml(s.name)} ${isMe ? '<span class="me-tag">(شما)</span>' : ''}</h4>
            <p>ولد: ${escapeHtml(s.father || '—')} • صنف ${GRADE_NAMES[s.classLevel] || s.classLevel}${numPart}</p>
            <p class="last-seen ${statusClass}" data-lastseen="${s.uid}">${statusText}</p>
          </div>
        </div>
        ${actions}
      </div>
    `;
  }).join('');

  container.querySelectorAll('.action-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      const uid = btn.dataset.uid;
      const name = btn.dataset.name;
      if (action === 'message') {
        window.location.href = `chat.html?with=${uid}&name=${encodeURIComponent(name)}`;
      } else if (action === 'compete') {
        sendCompeteRequest(uid, name);
      }
    });
  });
}

function tickLastSeen() {
  if (!studentsLoaded) return;
  document.querySelectorAll('.last-seen[data-lastseen]').forEach(el => {
    const uid = el.dataset.lastseen;
    const isMe = uid === currentUser.uid;
    const status = statusMap[uid];
    const online = isMe ? true : isOnlineFromStatus(status);
    el.textContent = formatStatusText(status, isMe);
    el.classList.toggle('online', online);
    el.classList.toggle('offline', !online);
    const dot = el.closest('.item')?.querySelector('.presence-dot');
    if (dot) {
      dot.classList.toggle('online', online);
      dot.classList.toggle('offline', !online);
    }
  });
}

function loadStudents() {
  const container = document.getElementById('studentsList');
  container.innerHTML = '<div class="empty">در حال بارگذاری...</div>';

  studentsLoaded = false;
  allStudents = [];

  if (unsubStudents) { unsubStudents(); unsubStudents = null; }
  if (unsubStatus)    { unsubStatus();    unsubStatus = null; }
  if (studentsTicker) { clearInterval(studentsTicker); studentsTicker = null; }

  const qUsers = query(collection(db, 'users'));
  unsubStudents = onSnapshot(qUsers, (snap) => {
    const list = [];
    snap.forEach(d => {
      const data = { uid: d.id, ...d.data() };
      if (data.role === 'student') list.push(data);
    });
    allStudents = list;
    studentsLoaded = true;
    renderStudents();
  }, (err) => {
    console.error('students listen error:', err);
    studentsLoaded = true;
    container.innerHTML = '<div class="empty">خطا: ' + err.message + '</div>';
  });

  const statusRef = ref(rtdb, 'status');
  unsubStatus = onValue(statusRef, (snap) => {
    statusMap = snap.val() || {};
    if (studentsLoaded) renderStudents();
  });

  studentsTicker = setInterval(tickLastSeen, 1000);
}

const searchInput = document.getElementById('studentSearch');
if (searchInput) {
  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    if (studentsLoaded) renderStudents();
  });
}

const gradeFilterSelect = document.getElementById('studentGradeFilter');
if (gradeFilterSelect) {
  gradeFilterSelect.addEventListener('change', (e) => {
    gradeFilter = e.target.value;
    if (studentsLoaded) renderStudents();
  });
}

async function sendCompeteRequest(toUid, toName) {
  if (!confirm(`درخواست رقابت برای ${toName} ارسال شود؟`)) return;
  try {
    await addDoc(collection(db, 'competeRequests'), {
      fromUid: currentUser.uid,
      fromName: currentUser.name,
      toUid, toName,
      status: 'pending',
      createdAt: serverTimestamp()
    });
    alert('درخواست رقابت ارسال شد! ✅');
  } catch (e) {
    alert('خطا در ارسال درخواست: ' + e.message);
  }
}

/* =====================================================
   اخبار
   ===================================================== */
async function loadNews() {
  const listEl = document.getElementById('newsList');
  listEl.innerHTML = '<div class="empty">در حال بارگذاری...</div>';

  function renderNews(items) {
    if (items.length === 0) {
      listEl.innerHTML = '<div class="empty">هنوز خبری منتشر نشده است.</div>';
      return;
    }
    listEl.innerHTML = items.map(n => {
      const date = formatTimestampNumeric(n.createdAt);
      return `
        <article class="news-card">
          <div class="news-card-inner">
            ${n.imageBase64 ? `
              <div class="news-card-img" data-news-image="${n.id}" title="برای مشاهده بزرگ‌تر کلیک کنید">
                <img src="${escapeHtml(n.imageBase64)}" alt="${escapeHtml(n.title)}">
                <div class="news-card-img-overlay">
                  <svg viewBox="0 0 24 24" style="width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;">
                    <circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>
                  </svg>
                  <span>مشاهده و زوم</span>
                </div>
              </div>
            ` : ''}
            <div class="news-card-body">
              <h3 class="news-card-title">${escapeHtml(n.title)}</h3>
              <div class="news-card-meta">
                <span class="news-card-date">${escapeHtml(date)}</span>
                ${n.authorName ? `<span class="news-card-author">نویسنده: ${escapeHtml(n.authorName)}</span>` : ''}
              </div>
              <p class="news-card-text">${escapeHtml(n.content || '')}</p>
            </div>
          </div>
        </article>
      `;
    }).join('');

    listEl.querySelectorAll('.news-card-img').forEach(imgEl => {
      imgEl.addEventListener('click', () => {
        const newsId = imgEl.dataset.newsImage;
        const item = items.find(x => x.id === newsId);
        if (item && item.imageBase64) openImageViewer(item.imageBase64, item.title);
      });
    });
  }

  await loadCollectionWithCache(
    'news_all',
    'news',
    listEl,
    (items) => {
      const sorted = items.slice().sort((a, b) => {
        const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
        const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
        return tb - ta;
      });
      renderNews(sorted);
    }
  );
}

/* =====================================================
   امتحانات
   ===================================================== */
async function loadExams() {
  const listEl = document.getElementById('examsList');
  listEl.innerHTML = '<div class="empty">در حال بارگذاری...</div>';

  function renderExams(items) {
    if (items.length === 0) {
      listEl.innerHTML = '<div class="empty">هنوز امتحانی ثبت نشده است.</div>';
      return;
    }
    listEl.innerHTML = items.map(x => `
      <div class="item">
        <div class="item-info">
          <div class="item-avatar"><svg class="icon" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m9 15 2 2 4-4"/></svg></div>
          <div>
            <h4>${escapeHtml(x.title)}</h4>
            <p>${gradeText(x.classLevel)} • ${escapeHtml(x.subject || '')} • ${x.timeMinutes || 0} دقیقه • ${x.questionCount || 0} سوال</p>
            ${Array.isArray(x.prizes) && x.prizes.length > 0
              ? `<p style="font-size:11.5px; color:#9a6a0b; margin-top:4px;">🏆 جوایز: ${x.prizes.map(p => escapeHtml(p)).join(' | ')}</p>`
              : ''}
          </div>
        </div>
      </div>
    `).join('');
  }

  await loadCollectionWithCache(
    'exams_all',
    'exams',
    listEl,
    (items) => {
      const sorted = items.slice().sort((a, b) => {
        const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
        const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
        return tb - ta;
      });
      renderExams(sorted);
    }
  );
}

/* =====================================================
   کانکور
   ===================================================== */
async function loadKankor() {
  const listEl = document.getElementById('kankorList');
  listEl.innerHTML = '<div class="empty">در حال بارگذاری...</div>';

  function renderKankor(items) {
    if (items.length === 0) {
      listEl.innerHTML = '<div class="empty">هنوز فورم کانکوری ثبت نشده است.</div>';
      return;
    }
    listEl.innerHTML = items.map(k => `
      <div class="item kankor-item" data-kankor-id="${k.id}">
        <div class="item-info">
          <div class="item-avatar"><svg class="icon" viewBox="0 0 24 24"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg></div>
          <div>
            <h4>${escapeHtml(k.name)}</h4>
            <p>${escapeHtml(k.description || '')}</p>
          </div>
        </div>
        <div class="item-actions">
          <button class="action-btn" data-action="open" data-id="${k.id}" data-name="${escapeHtml(k.name)}">شروع آزمون</button>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('.action-btn[data-action="open"]').forEach(btn => {
      btn.addEventListener('click', () => openKankorForm(btn.dataset.id, btn.dataset.name));
    });
  }

  await loadCollectionWithCache(
    'kankor_all',
    'kankorForms',
    listEl,
    (items) => {
      const sorted = items.slice().sort((a, b) => {
        const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
        const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
        return tb - ta;
      });
      renderKankor(sorted);
    }
  );
}

async function openKankorForm(kankorId, kankorName) {
  const listEl = document.getElementById('kankorList');
  listEl.innerHTML = `
    <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:12px;">
      <button class="back-btn" id="kankorBackBtn">بازگشت به فورم‌ها</button>
    </div>
    <h3 class="section-title">${escapeHtml(kankorName)}</h3>
    <div id="kankorQuestionsList" class="list"><div class="empty">در حال بارگذاری...</div></div>
  `;

  document.getElementById('kankorBackBtn').addEventListener('click', loadKankor);

  const dataList = document.getElementById('kankorQuestionsList');
  const cacheName = `kankor_questions_${kankorId}`;
  const cached = cacheGet(cacheName);

  let loaderEl = null;

  function renderKankorQuestions(items) {
    if (items.length === 0) {
      dataList.innerHTML = '<div class="empty">هنوز سوالی برای این فورم ثبت نشده است.</div>';
      return;
    }

    dataList.innerHTML = items.map((q, idx) => `
      <div class="kq-item" data-kq-id="${q.id}" data-q-index="${idx}">
        <div class="kq-header">
          <span class="kq-num">${idx + 1}</span>
          <h4 class="kq-text">${escapeHtml(q.text)}</h4>
        </div>
        <div class="kq-options">
          ${(q.options || []).map((opt, i) => `
            <div class="kq-option-item ${q.correctIndex === i ? 'correct' : ''}" data-opt-index="${i}">
              <span class="kq-opt-num">${i + 1}</span>
              <span class="kq-opt-text">${escapeHtml(opt)}</span>
              ${q.correctIndex === i ? '<span class="kq-opt-badge">صحیح</span>' : ''}
            </div>
          `).join('')}
        </div>
        <div class="kq-hint"></div>
      </div>
    `).join('');

    dataList.querySelectorAll('.kq-item').forEach(item => {
      item.classList.add('answer-hidden');
      item.addEventListener('click', () => {
        item.classList.toggle('answer-hidden');
      });
    });
  }

  if (cached && cached.data) {
    renderKankorQuestions(cached.data);
    loaderEl = ensureLoadingIndicator(dataList);
  }

  try {
    const qSnap = await getDocs(collection(db, 'kankorForms', kankorId, 'questions'));
    const items = qSnap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => {
      const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
      const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
      return ta - tb;
    });
    cacheSet(cacheName, items);
    renderKankorQuestions(items);
    if (loaderEl) loaderEl.style.display = 'none';
  } catch (e) {
    if (loaderEl) loaderEl.style.display = 'none';
    if (!cached || !cached.data) {
      dataList.innerHTML = '<div class="empty">خطا: ' + e.message + '</div>';
    }
  }
}

/* =====================================================
   ★ اعلان‌ها (بازنویسی کامل)
   ===================================================== */
let unsubNotif = null;
let lastUnreadIds = new Set();

function listenNotifications() {
  const notifList = document.getElementById('notifList');
  const badge = document.getElementById('notifBadge');
  const btn = document.getElementById('notifBtn');

  if (!notifList || !badge || !btn) {
    console.warn('notif elements not found');
    return;
  }

  if (unsubNotif) { unsubNotif(); unsubNotif = null; }

  // ⭐ کوئری ساده: فقط اعلان‌های من
  // فیلتر read == false در JS انجام می‌شود (بدون نیاز به index)
  const q = query(
    collection(db, 'notifications'),
    where('toUid', '==', currentUser.uid)
  );

  unsubNotif = onSnapshot(q, (snap) => {
    const unread = [];
    snap.forEach(d => {
      const n = d.data();
      if (n.read === true) return;
      if (n.toUid !== currentUser.uid) return;
      unread.push({
        id: d.id,
        fromUid: n.fromUid,
        fromName: n.fromName || 'کاربر',
        text: n.text || '',
        chatId: n.chatId,
        createdAt: n.createdAt
      });
    });

    // ⭐ تشخیص اعلان جدید نسبت به lastUnreadIds
    const currentUnreadIds = new Set(unread.map(n => n.id));
    const hasNewNotif = unread.some(n => !lastUnreadIds.has(n.id));
    lastUnreadIds = currentUnreadIds;

    // به‌روزرسانی badge
    if (unread.length > 0) {
      badge.style.display = 'flex';
      badge.textContent = unread.length > 9 ? '9+' : unread.length;
      btn.classList.add('has-notif');

      // ⭐ اگر اعلان جدید آمد، انیمیشن پالس روی دکمه
      if (hasNewNotif) {
        btn.classList.remove('pulse-anim');
        void btn.offsetWidth;
        btn.classList.add('pulse-anim');
        // صدای اعلان (اختیاری - فقط بعد از اولین تعامل کاربر کار می‌کند)
        try {
          playNotifSound();
        } catch (e) {}
      }
    } else {
      badge.style.display = 'none';
      btn.classList.remove('has-notif');
    }

    if (unread.length === 0) {
      notifList.innerHTML = '<div class="notif-empty">هیچ پیام جدیدی ندارید</div>';
      return;
    }

    unread.sort((a, b) => {
      const ta = a.createdAt?.toDate?.()?.getTime?.() || 0;
      const tb = b.createdAt?.toDate?.()?.getTime?.() || 0;
      return tb - ta;
    });

    notifList.innerHTML = unread.map(n => `
      <div class="notif-item" data-uid="${n.fromUid}" data-name="${escapeHtml(n.fromName)}" data-notifid="${n.id}">
        <div class="notif-avatar">${escapeHtml((n.fromName || '?').charAt(0))}</div>
        <div class="notif-body">
          <h4>${escapeHtml(n.fromName)}</h4>
          <p>${escapeHtml(n.text).slice(0, 60)}${n.text.length > 60 ? '...' : ''}</p>
        </div>
        <span class="notif-dot"></span>
      </div>
    `).join('');

    // کلیک روی اعلان
    notifList.querySelectorAll('.notif-item').forEach(el => {
      el.addEventListener('click', async () => {
        const notifId = el.dataset.notifid;
        const uid = el.dataset.uid;
        const name = el.dataset.name;
        try {
          await updateDoc(doc(db, 'notifications', notifId), { read: true });
        } catch (e) {
          console.warn('read update error:', e);
        }
        window.location.href = `chat.html?with=${uid}&name=${encodeURIComponent(name)}`;
      });
    });
  }, (err) => {
    console.warn('notif listen error:', err);
    notifList.innerHTML = '<div class="notif-empty">خطا در دریافت اعلان‌ها</div>';
  });
}

/* ---- صدای اعلان ساده (Web Audio API — بدون فایل خارجی) ---- */
let audioCtx = null;
function playNotifSound() {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(660, now + 0.1);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.15, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.start(now);
    osc.stop(now + 0.3);
  } catch (e) {}
}

// اولین تعامل کاربر، audioCtx را فعال کن
['click', 'touchstart', 'keydown'].forEach(evt => {
  document.addEventListener(evt, () => {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
    }
  }, { once: true, passive: true });
});

listenNotifications();

/* ---- باز/بسته کردن پنل اعلان ---- */
document.getElementById('notifBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const panel = document.getElementById('notifPanel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
});

document.getElementById('notifClose').addEventListener('click', () => {
  document.getElementById('notifPanel').style.display = 'none';
});

document.addEventListener('click', (e) => {
  const panel = document.getElementById('notifPanel');
  const btn = document.getElementById('notifBtn');
  if (!panel || panel.style.display === 'none') return;
  if (!panel.contains(e.target) && !btn.contains(e.target)) {
    panel.style.display = 'none';
  }
});

/* =====================================================
   پروفایل (با عکس پروفایل)
   ===================================================== */
document.getElementById('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('profileError');
  const okEl = document.getElementById('profileSuccess');
  errEl.textContent = ''; okEl.textContent = '';

  const name = document.getElementById('profName').value.trim();
  const classLevel = document.getElementById('profClass').value;
  const isTeacher = classLevel === 'teacher';
  const father = isTeacher ? '' : document.getElementById('profFather').value.trim();
  const classNumber = isTeacher ? '' : document.getElementById('profNumber').value;

  if (!isTeacher && !classNumber) {
    errEl.textContent = 'لطفاً نمبر صنف را انتخاب کنید.';
    return;
  }

  const btn = document.getElementById('saveProfileBtn');
  btn.disabled = true; btn.textContent = 'در حال ذخیره...';

  try {
    const newRole = isTeacher ? 'teacher' : 'student';
    const updateData = { name, classLevel, role: newRole };
    if (!isTeacher) {
      updateData.father = father;
      updateData.classNumber = classNumber;
    }
    // اگر کاربر عکس جدید انتخاب کرده، ذخیره کن
    if (newAvatarBase64 !== null) {
      updateData.avatarBase64 = newAvatarBase64;
    }

    await updateDoc(doc(db, 'users', currentUser.uid), updateData);

    currentUser = { ...currentUser, ...updateData };
    if (isTeacher) {
      delete currentUser.father;
      delete currentUser.classNumber;
    }
    localStorage.setItem('maktab_user', JSON.stringify(currentUser));

    newAvatarBase64 = null; // reset
    renderUser();
    okEl.textContent = 'تغییرات با موفقیت ذخیره شد ✅';
    setTimeout(() => okEl.textContent = '', 3000);
  } catch (err) {
    errEl.textContent = 'خطا در ذخیره: ' + err.message;
  } finally {
    btn.disabled = false; btn.textContent = 'ذخیره تغییرات';
  }
});

/* =====================================================
   مودال نمایش عکس (زوم + دانلود)
   ===================================================== */
let ivCurrentImage = '';
let ivCurrentTitle = '';
let ivZoom = 1;
const IV_MIN_ZOOM = 0.5;
const IV_MAX_ZOOM = 4;
const IV_STEP = 0.25;

function openImageViewer(base64, title) {
  ivCurrentImage = base64;
  ivCurrentTitle = title || 'عکس';
  ivZoom = 1;

  const modal = document.getElementById('imageViewerModal');
  const img = document.getElementById('ivImage');
  const stage = document.getElementById('ivStage');

  img.src = base64;
  img.style.transform = 'scale(1)';
  img.alt = ivCurrentTitle;
  stage.scrollTop = 0;
  stage.scrollLeft = 0;

  modal.style.display = 'grid';
  document.body.style.overflow = 'hidden';
}

function closeImageViewer() {
  document.getElementById('imageViewerModal').style.display = 'none';
  document.getElementById('ivImage').src = '';
  document.body.style.overflow = '';
  ivCurrentImage = '';
  ivZoom = 1;
}

function applyZoom() {
  const img = document.getElementById('ivImage');
  img.style.transform = `scale(${ivZoom})`;
}

document.getElementById('ivZoomIn').addEventListener('click', () => {
  ivZoom = Math.min(IV_MAX_ZOOM, ivZoom + IV_STEP);
  applyZoom();
});
document.getElementById('ivZoomOut').addEventListener('click', () => {
  ivZoom = Math.max(IV_MIN_ZOOM, ivZoom - IV_STEP);
  applyZoom();
});
document.getElementById('ivReset').addEventListener('click', () => {
  ivZoom = 1;
  applyZoom();
  const stage = document.getElementById('ivStage');
  stage.scrollTop = 0;
  stage.scrollLeft = 0;
});
document.getElementById('ivClose').addEventListener('click', closeImageViewer);

document.getElementById('imageViewerModal').addEventListener('click', (e) => {
  if (e.target.id === 'imageViewerModal') closeImageViewer();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.getElementById('imageViewerModal').style.display === 'grid') {
    closeImageViewer();
  }
});

document.getElementById('ivDownload').addEventListener('click', () => {
  if (!ivCurrentImage) return;
  try {
    const link = document.createElement('a');
    const safeTitle = (ivCurrentTitle || 'image').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
    link.download = `${safeTitle}.jpg`;
    link.href = ivCurrentImage;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch (e) {
    alert('خطا در دانلود: ' + e.message);
  }
});

/* =====================================================
   امنیت
   ===================================================== */
function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/* =====================================================
   میان‌بر کارت خوش‌آمد
   ===================================================== */
document.querySelectorAll('[data-go]').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = document.querySelector(`.nav-item[data-page="${btn.dataset.go}"]`);
    if (target) target.click();
  });
});

/* =====================================================
   شروع
   ===================================================== */
loadStats();