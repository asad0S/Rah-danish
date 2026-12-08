import { auth, db, rtdb } from './firebase-config.js';
import {
  collection, query, orderBy, onSnapshot, addDoc,
  serverTimestamp, doc, getDoc, updateDoc, deleteDoc,
  getDocs, writeBatch, where
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {
  ref, onValue, set, onDisconnect, get, remove
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

/* ================== بررسی نشست ================== */
const userJson = localStorage.getItem('maktab_user');
if (!userJson) { window.location.href = 'index.html'; throw new Error('no-session'); }
const me = JSON.parse(userJson);

const params = new URLSearchParams(window.location.search);
const otherUid = params.get('with');
const otherNameParam = params.get('name') || 'کاربر';
if (!otherUid) { window.location.href = 'panel.html'; throw new Error('no-target'); }

const chatId = [me.uid, otherUid].sort().join('_');

/* ================== نگاشت صنف ================== */
const GRADE_NAMES = {
  '7': 'هفتم', '8': 'هشتم', '9': 'نهم',
  '10': 'دهم', '11': 'یازدهم', '12': 'دوازدهم'
};
function gradeText(level) {
  if (level === 'teacher') return 'معلم';
  return `صنف ${GRADE_NAMES[level] || level}`;
}
function gradeWithNumber(level, num) {
  const base = gradeText(level);
  if (level === 'teacher') return base;
  return num ? `${base} (${num})` : base;
}

/* ================== Elements ================== */
const messagesEl = document.getElementById('chatMessages');
const form = document.getElementById('chatForm');
const input = document.getElementById('chatInput');
const sendBtn = document.getElementById('sendBtn');
const editBar = document.getElementById('editBar');
const cancelEditBtn = document.getElementById('cancelEdit');

const chatNameEl = document.getElementById('chatName');
const chatAvatarEl = document.getElementById('chatAvatar');
const chatMetaEl = document.getElementById('chatMeta');

const chatMenuBtn = document.getElementById('chatMenuBtn');
const chatMenu = document.getElementById('chatMenu');
const clearChatBtn = document.getElementById('clearChatBtn');

const clearModal = document.getElementById('clearModal');
const clearForMe = document.getElementById('clearForMe');
const clearForEveryone = document.getElementById('clearForEveryone');
const clearCancel = document.getElementById('clearCancel');

let editingMsgId = null;
let allMessages = [];
let otherUserData = null;
let otherStatus = null;
let statusTicker = null;

/* ================== Presence ================== */
const myStatusRef = ref(rtdb, `status/${me.uid}`);
function markOnline() {
  set(myStatusRef, { state: 'online', name: me.name || '', lastChanged: Date.now() }).catch(() => {});
}
const connectedRef = ref(rtdb, '.info/connected');
onValue(connectedRef, (snap) => {
  if (snap.val() === false) return;
  onDisconnect(myStatusRef)
    .set({ state: 'offline', name: me.name || '', lastChanged: Date.now() })
    .then(() => markOnline())
    .catch(() => {});
});
window.addEventListener('beforeunload', () => {
  try { set(myStatusRef, { state: 'offline', name: me.name || '', lastChanged: Date.now() }); } catch (e) {}
});

/* ================== activeChat ================== */
const myActiveChatRef = ref(rtdb, `activeChat/${me.uid}`);
function markActiveInChat() {
  if (document.visibilityState === 'visible') {
    set(myActiveChatRef, chatId).catch(() => {});
  }
}
function clearActiveChat() {
  remove(myActiveChatRef).catch(() => {});
}
markActiveInChat();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') markActiveInChat();
  else clearActiveChat();
});
window.addEventListener('beforeunload', clearActiveChat);
onDisconnect(myActiveChatRef).remove();

/* ================== اطلاعات طرف مقابل ================== */
async function loadOtherUser() {
  try {
    const snap = await getDoc(doc(db, 'users', otherUid));
    otherUserData = snap.exists() ? { uid: otherUid, ...snap.data() } : { uid: otherUid, name: otherNameParam };
  } catch (e) {
    otherUserData = { uid: otherUid, name: otherNameParam };
  }
  renderChatHeader();
}

function renderChatHeader() {
  const name = otherUserData?.name || otherNameParam;
  chatNameEl.textContent = name;
  chatAvatarEl.textContent = (name || '?').charAt(0);
  updateMetaText();
}

function formatStatus(status) {
  if (!status) return 'آفلاین';
  if (status.state === 'online') return 'آنلاین';
  const ts = status.lastChanged;
  if (!ts || typeof ts !== 'number') return 'آفلاین';
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.floor(diff / 1000);
  const min = Math.floor(diff / 60000);
  const hr = Math.floor(diff / 3600000);
  const day = Math.floor(diff / 86400000);
  if (sec < 60) return `آخرین بازدید ${sec} ثانیه پیش`;
  if (min < 60) return `آخرین بازدید ${min} دقیقه پیش`;
  if (hr < 24) return `آخرین بازدید ${hr} ساعت پیش`;
  if (day === 1) return 'آخرین بازدید دیروز';
  if (day < 30) return `آخرین بازدید ${day} روز پیش`;
  if (day < 365) return `آخرین بازدید ${Math.floor(day / 30)} ماه پیش`;
  return `آخرین بازدید ${Math.floor(day / 365)} سال پیش`;
}

function updateMetaText() {
  const d = otherUserData || {};
  const role = d.role === 'teacher' ? 'معلم' : gradeWithNumber(d.classLevel, d.classNumber);
  const statusTxt = formatStatus(otherStatus);
  const isOnline = otherStatus?.state === 'online';
  const dot = isOnline ? '🟢' : '⚪';
  chatMetaEl.innerHTML = `${role} • <span class="status-${isOnline ? 'online' : 'offline'}">${dot} ${statusTxt}</span>`;
}

const otherStatusRef = ref(rtdb, `status/${otherUid}`);
onValue(otherStatusRef, (snap) => {
  otherStatus = snap.val();
  updateMetaText();
});
statusTicker = setInterval(updateMetaText, 1000);

/* ================== پیام‌ها ================== */
let unsubMessages = null;

function listenMessages() {
  if (unsubMessages) { unsubMessages(); unsubMessages = null; }
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'asc')
  );

  unsubMessages = onSnapshot(q, (snap) => {
    if (snap.empty) {
      messagesEl.innerHTML = '<div class="empty">هنوز پیامی وجود ندارد. اولین پیام را بفرستید!</div>';
      allMessages = [];
      markChatNotificationsAsRead();
      return;
    }

    allMessages = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(m => !(Array.isArray(m.hiddenFor) && m.hiddenFor.includes(me.uid)));

    markChatNotificationsAsRead();

    messagesEl.innerHTML = allMessages.map(m => {
      const mine = m.fromUid === me.uid;
      const time = m.createdAt?.toDate?.()
        ? m.createdAt.toDate().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
        : '';
      const editedTag = m.edited ? '<span class="edited-tag">(ویرایش شد)</span>' : '';

      const actions = mine ? `
        <div class="msg-actions">
          <button class="msg-act-btn" data-action="edit" data-id="${m.id}" title="ویرایش"><svg class="icon" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
          <button class="msg-act-btn" data-action="delete" data-id="${m.id}" title="حذف"><svg class="icon" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg></button>
        </div>
      ` : '';

      return `
        <div class="message ${mine ? 'me' : 'them'}" data-id="${m.id}">
          <div class="msg-text">${escapeHtml(m.text)}</div>
          <div class="message-time">${time} ${editedTag}</div>
          ${actions}
        </div>
      `;
    }).join('');

    messagesEl.scrollTop = messagesEl.scrollHeight;

    messagesEl.querySelectorAll('.msg-act-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        if (action === 'edit') startEdit(id);
        else if (action === 'delete') deleteSingleMessage(id);
      });
    });
  });
}

async function markChatNotificationsAsRead() {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('toUid', '==', me.uid),
      where('chatId', '==', chatId),
      where('read', '==', false)
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.forEach(d => batch.update(d.ref, { read: true }));
    await batch.commit();
  } catch (e) {
    try {
      const q2 = query(collection(db, 'notifications'), where('toUid', '==', me.uid));
      const snap2 = await getDocs(q2);
      const batch = writeBatch(db);
      let count = 0;
      snap2.forEach(d => {
        const n = d.data();
        if (n.chatId === chatId && n.read === false) {
          batch.update(d.ref, { read: true });
          count++;
        }
      });
      if (count > 0) await batch.commit();
    } catch (e2) {}
  }
}

/* ================== ارسال پیام ================== */
async function sendMessage(text) {
  await addDoc(collection(db, 'chats', chatId, 'messages'), {
    text,
    fromUid: me.uid,
    fromName: me.name,
    toUid: otherUid,
    createdAt: serverTimestamp(),
    edited: false,
    hiddenFor: []      // ⭐ برای فیلتر «حذف برای من» در آینده
  });

  let receiverIsInChat = false;
  try {
    const activeSnap = await get(ref(rtdb, `activeChat/${otherUid}`));
    receiverIsInChat = activeSnap.exists() && activeSnap.val() === chatId;
  } catch (e) { receiverIsInChat = false; }

  if (!receiverIsInChat) {
    try {
      await addDoc(collection(db, 'notifications'), {
        toUid: otherUid,
        fromUid: me.uid,
        fromName: me.name,
        chatId,
        text: text.slice(0, 80),
        read: false,
        createdAt: serverTimestamp()
      });
    } catch (e) {}
  }
}

/* ================== ویرایش ================== */
function startEdit(msgId) {
  const msg = allMessages.find(m => m.id === msgId);
  if (!msg) return;
  editingMsgId = msgId;
  input.value = msg.text;
  input.focus();
  sendBtn.textContent = 'ذخیره';
  editBar.style.display = 'flex';
  input.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function cancelEdit() {
  editingMsgId = null;
  input.value = '';
  sendBtn.textContent = 'ارسال';
  editBar.style.display = 'none';
}
cancelEditBtn.addEventListener('click', cancelEdit);

/* ================== حذف تکی ================== */
async function deleteSingleMessage(msgId) {
  if (!confirm('این پیام حذف شود؟')) return;
  try {
    await deleteDoc(doc(db, 'chats', chatId, 'messages', msgId));
  } catch (e) {
    alert('خطا در حذف: ' + e.message);
  }
}

/* ================== فرم ================== */
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;

  if (editingMsgId) {
    try {
      await updateDoc(doc(db, 'chats', chatId, 'messages', editingMsgId), {
        text, edited: true, editedAt: serverTimestamp()
      });
      cancelEdit();
    } catch (err) {
      alert('خطا در ویرایش: ' + err.message);
    }
  } else {
    input.value = '';
    try { await sendMessage(text); }
    catch (err) { alert('خطا در ارسال: ' + err.message); }
  }
});

/* ================== منوی سه‌نقطه ================== */
chatMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  chatMenu.style.display = chatMenu.style.display === 'none' ? 'block' : 'none';
});
document.addEventListener('click', (e) => {
  if (chatMenu.style.display === 'none') return;
  if (!chatMenu.contains(e.target) && !chatMenuBtn.contains(e.target)) {
    chatMenu.style.display = 'none';
  }
});

/* ================== پاک کردن گفتگو ================== */
clearChatBtn.addEventListener('click', () => {
  chatMenu.style.display = 'none';
  clearModal.style.display = 'grid';
});
clearCancel.addEventListener('click', () => { clearModal.style.display = 'none'; });
clearModal.addEventListener('click', (e) => {
  if (e.target === clearModal) clearModal.style.display = 'none';
});

/* ================== ⭐ منطق صحیح پاک کردن ================== */
async function clearFor(mode) {
  clearModal.style.display = 'none';
  try {
    const snap = await getDocs(collection(db, 'chats', chatId, 'messages'));
    if (snap.empty) {
      alert('گفتگویی برای پاک کردن وجود ندارد.');
      return;
    }

    if (mode === 'everyone') {
      // ====================================================
      // «حذف برای همه»:
      // - پیام‌های من (fromUid == me.uid) → برای هر دو طرف حذف شوند
      // - پیام‌های طرف مقابل (fromUid == otherUid) → دست نمی‌زنیم
      // ====================================================
      const batch = writeBatch(db);
      let deletedCount = 0;
      snap.forEach(d => {
        const m = d.data();
        if (m.fromUid === me.uid) {
          batch.delete(d.ref);
          deletedCount++;
        }
      });
      if (deletedCount > 0) {
        await batch.commit();
        alert(`✅ ${deletedCount} پیام شما برای همه حذف شد.`);
      } else {
        alert('شما پیامی برای حذف نداشتید.');
      }
    } else {
      // ====================================================
      // «حذف برای من»:
      // - همه پیام‌ها (چه از من، چه از طرف مقابل) → فقط از دید من پنهان شوند
      // - برای طرف مقابل هیچ تغییری نکن
      // ====================================================
      const batch = writeBatch(db);
      let count = 0;
      snap.forEach(d => {
        const m = d.data();
        const hidden = Array.isArray(m.hiddenFor) ? m.hiddenFor : [];
        if (!hidden.includes(me.uid)) {
          batch.update(d.ref, { hiddenFor: [...hidden, me.uid] });
          count++;
        }
      });
      if (count > 0) {
        await batch.commit();
        alert(`✅ تمام گفتگو (${count} پیام) برای شما پنهان شد.`);
      } else {
        alert('گفتگویی برای حذف وجود ندارد.');
      }
    }
  } catch (e) {
    alert('خطا در حذف گفتگو: ' + e.message);
  }
}

clearForMe.addEventListener('click', () => clearFor('me'));
clearForEveryone.addEventListener('click', () => clearFor('everyone'));

/* ================== امنیت ================== */
function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/* ================== شروع ================== */
loadOtherUser();
listenMessages();