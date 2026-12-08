import { auth, db } from './firebase-config.js';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  doc, setDoc, getDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

/* ---- تغییر تب‌ها ---- */
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(tab.dataset.tab + 'Form').classList.add('active');
  });
});

/* ---- تبدیل شماره تماس به ایمیل داخلی ---- */
function phoneToEmail(phone) {
  return `${phone}@maktab.local`;
}

/* ---- فشرده‌سازی عکس برای Base64 ---- */
function compressImageToBase64(file, maxSize = 400, quality = 0.7) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('no-file')); return; }
    if (!file.type.startsWith('image/')) { reject(new Error('not-image')); return; }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read-error'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('load-error'));
      img.onload = () => {
        let { width, height } = img;
        // برای آواتار، مربع برش می‌دهیم
        const side = Math.min(width, height);
        const sx = Math.floor((width - side) / 2);
        const sy = Math.floor((height - side) / 2);
        let outSize = Math.min(side, maxSize);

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

/* ---- مخفی‌سازی فیلدها برای معلم ---- */
const regClass = document.getElementById('regClass');
const regFatherField = document.getElementById('regFatherField');
const regFather = document.getElementById('regFather');
const regNumberField = document.getElementById('regNumberField');
const regNumber = document.getElementById('regNumber');

function toggleTeacherFields() {
  const isTeacher = regClass.value === 'teacher';
  regFatherField.style.display = isTeacher ? 'none' : '';
  regNumberField.style.display = isTeacher ? 'none' : '';
  regFather.required = !isTeacher;
  regNumber.required = !isTeacher;
  if (isTeacher) {
    regFather.value = '';
    regNumber.value = '';
  }
}
regClass.addEventListener('change', toggleTeacherFields);
toggleTeacherFields();

/* ---- پیش‌نمایش عکس پروفایل در ثبت‌نام ---- */
const regAvatar = document.getElementById('regAvatar');
const regAvatarPreview = document.getElementById('regAvatarPreview');
let regAvatarBase64 = '';

regAvatar.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) {
    regAvatarBase64 = '';
    regAvatarPreview.textContent = '?';
    regAvatarPreview.style.backgroundImage = '';
    return;
  }
  try {
    regAvatarBase64 = await compressImageToBase64(file, 400, 0.7);
    regAvatarPreview.textContent = '';
    regAvatarPreview.style.backgroundImage = `url(${regAvatarBase64})`;
    regAvatarPreview.style.backgroundSize = 'cover';
    regAvatarPreview.style.backgroundPosition = 'center';
  } catch (err) {
    regAvatarBase64 = '';
    regAvatarPreview.textContent = '?';
    regAvatarPreview.style.backgroundImage = '';
  }
});

/* ---- ثبت‌نام ---- */
const registerForm = document.getElementById('registerForm');
const registerError = document.getElementById('registerError');
const registerSuccess = document.getElementById('registerSuccess');

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  registerError.textContent = '';
  registerSuccess.textContent = '';

  const name = document.getElementById('regName').value.trim();
  const classLevel = document.getElementById('regClass').value;
  const phone = document.getElementById('regPhone').value.trim();
  const password = document.getElementById('regPassword').value;
  const isTeacher = classLevel === 'teacher';
  const father = isTeacher ? '' : document.getElementById('regFather').value.trim();
  const classNumber = isTeacher ? '' : document.getElementById('regNumber').value;

  if (!/^07\d{8}$/.test(phone)) {
    registerError.textContent = 'شماره تماس باید ۱۰ رقم و با 07 شروع شود.';
    return;
  }
  if (!isTeacher && !classNumber) {
    registerError.textContent = 'لطفاً نمبر صنف را انتخاب کنید.';
    return;
  }

  const btn = document.getElementById('registerBtn');
  btn.disabled = true; btn.textContent = 'در حال ثبت...';

  try {
    const cred = await createUserWithEmailAndPassword(auth, phoneToEmail(phone), password);
    const uid = cred.user.uid;

    const userData = {
      uid,
      name,
      classLevel,
      phone,
      role: isTeacher ? 'teacher' : 'student',
      avatarBase64: regAvatarBase64 || '',
      createdAt: serverTimestamp()
    };
    if (!isTeacher) {
      userData.father = father;
      userData.classNumber = classNumber;
    }

    await setDoc(doc(db, 'users', uid), userData);

    const token = await cred.user.getIdToken();
    const userSnap = await getDoc(doc(db, 'users', uid));

    localStorage.setItem('maktab_token', token);
    localStorage.setItem('maktab_user', JSON.stringify(userSnap.data()));

    registerSuccess.textContent = 'ثبت‌نام موفق! در حال انتقال...';
    setTimeout(() => window.location.href = 'panel.html', 600);
  } catch (err) {
    registerError.textContent = translateError(err.code);
    btn.disabled = false; btn.textContent = 'ثبت‌نام';
  }
});

/* ---- ورود ---- */
const loginForm = document.getElementById('loginForm');
const loginError = document.getElementById('loginError');

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.textContent = '';

  const phone = document.getElementById('loginPhone').value.trim();
  const password = document.getElementById('loginPassword').value;

  const btn = document.getElementById('loginBtn');
  btn.disabled = true; btn.textContent = 'در حال ورود...';

  try {
    const cred = await signInWithEmailAndPassword(auth, phoneToEmail(phone), password);
    const uid = cred.user.uid;

    const userSnap = await getDoc(doc(db, 'users', uid));
    if (!userSnap.exists()) throw new Error('user-data-missing');

    const userData = userSnap.data();

    // بررسی بند بودن حساب در ورود
    if (userData.blocked === true) {
      await auth.signOut();
      loginError.textContent = 'حساب شما بند شده است. لطفاً با مدیر مکتب تماس بگیرید.';
      btn.disabled = false; btn.textContent = 'ورود';
      return;
    }

    const token = await cred.user.getIdToken();

    localStorage.setItem('maktab_token', token);
    localStorage.setItem('maktab_user', JSON.stringify(userData));

    window.location.href = 'panel.html';
  } catch (err) {
    loginError.textContent = translateError(err.code || err.message);
    btn.disabled = false; btn.textContent = 'ورود';
  }
});

/* ---- ترجمه خطاها ---- */
function translateError(code) {
  const map = {
    'auth/email-already-in-use': 'این شماره تماس قبلاً ثبت شده است.',
    'auth/weak-password': 'رمز باید حداقل ۶ حرف باشد.',
    'auth/user-not-found': 'کاربری با این شماره یافت نشد.',
    'auth/wrong-password': 'رمز اشتباه است.',
    'auth/invalid-credential': 'شماره یا رمز اشتباه است.',
    'auth/too-many-requests': 'تلاش زیاد. کمی بعد امتحان کنید.',
    'auth/invalid-email': 'شماره تماس معتبر نیست.',
    'user-data-missing': 'اطلاعات کاربر در دیتابیس یافت نشد.'
  };
  return map[code] || 'خطایی رخ داد: ' + code;
}