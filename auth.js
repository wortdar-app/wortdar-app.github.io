import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, sendPasswordResetEmail,
  GoogleAuthProvider, signInWithPopup, signOut, deleteUser,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

// Public web identifiers, not secrets.
const firebaseConfig = {
  apiKey: "AIzaSyCZOB53058ry10XITB3uuVSt25BcwG6jZs",
  authDomain: "wortdar-1cf0b.firebaseapp.com",
  projectId: "wortdar-1cf0b",
  storageBucket: "wortdar-1cf0b.firebasestorage.app",
  messagingSenderId: "1088467252380",
  appId: "1:1088467252380:web:86fab9941f15453e86a959",
};

const auth = getAuth(initializeApp(firebaseConfig));
auth.languageCode = "ar";

const $ = (id) => document.getElementById(id);

const ERRORS = {
  "auth/invalid-email": "الإيميل غير صحيح.",
  "auth/missing-password": "أدخل كلمة السر.",
  "auth/invalid-credential": "الإيميل أو كلمة السر غير صحيحة.",
  "auth/email-already-in-use": "هذا الإيميل مسجل من قبل. اضغط «دخول».",
  "auth/weak-password": "كلمة السر قصيرة (6 أحرف على الأقل).",
  "auth/too-many-requests": "محاولات كثيرة. انتظر قليلاً.",
  "auth/network-request-failed": "لا يوجد اتصال بالإنترنت.",
  "auth/popup-blocked": "المتصفح منع نافذة Google. اسمح بالنوافذ المنبثقة وأعد المحاولة.",
};

function message(text) {
  $("authMessage").textContent = text;
  $("authMessage").hidden = !text;
}

function fail(error) {
  if (["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(error.code)) return;
  message(ERRORS[error.code] || `تعذّر الدخول (${error.code || "خطأ"}).`);
}

function credentials() {
  return [$("authEmail").value.trim(), $("authPassword").value];
}

async function run(action) {
  message("");
  try {
    await action();
  } catch (error) {
    fail(error);
  }
}

$("authForm").addEventListener("submit", (event) => {
  event.preventDefault();
  run(() => signInWithEmailAndPassword(auth, ...credentials()));
});
$("signUpBtn").addEventListener("click", () =>
  run(() => createUserWithEmailAndPassword(auth, ...credentials()))
);
$("googleBtn").addEventListener("click", () =>
  run(() => signInWithPopup(auth, new GoogleAuthProvider()))
);
$("resetBtn").addEventListener("click", () =>
  run(async () => {
    await sendPasswordResetEmail(auth, credentials()[0]);
    message("إذا كان الإيميل مسجلاً فستصلك رسالة لتغيير كلمة السر. راجع Spam أيضاً.");
  })
);
$("signOutBtn").addEventListener("click", () => run(() => signOut(auth)));

$("deleteAccountBtn").addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user) return;
  if (!window.confirm("سيُحذف حسابك وكلماتك ومفتاح API من هذا الجهاز نهائياً. صدّر نسخة أولاً إن أردت. هل تتابع؟")) return;
  try {
    // Firebase only deletes an account shortly after signing in.
    const age = Date.now() - Date.parse(user.metadata.lastSignInTime);
    if (age > 4 * 60 * 1000) throw { code: "auth/requires-recent-login" };
    await deleteUser(user);
  } catch (error) {
    if (error.code === "auth/requires-recent-login") {
      window.alert("للأمان، سجّل الدخول من جديد ثم اضغط «حذف الحساب» خلال دقائق.");
      await signOut(auth);
    } else {
      window.alert("تعذّر حذف الحساب. تحقق من الإنترنت وحاول لاحقاً.");
    }
    return;
  }
  ["wortschatz_data_v1", "wortschatz_gemini_api_key", "wortschatz_level"].forEach((key) =>
    localStorage.removeItem(key)
  );
  window.alert("تم حذف الحساب.");
  window.location.reload();
});

// Guest trial: 5 app openings without an account. A reload is not a new opening.
const TRIAL_LIMIT = 5;
const TRIAL_KEY = "wortdar_guest_uses";
const GUEST_SESSION_KEY = "wortdar_guest_session";

function read(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage unavailable: the trial cannot be counted.
  }
}

const trialUses = () => Number(read(localStorage, TRIAL_KEY)) || 0;
const inGuestSession = () => read(sessionStorage, GUEST_SESSION_KEY) === "1";

function render(user) {
  const guest = !user && inGuestSession();
  const open = Boolean(user) || guest;
  const left = Math.max(0, TRIAL_LIMIT - trialUses());

  $("authGate").hidden = open;
  document.querySelector(".app-shell").inert = !open;
  $("authLoading").hidden = true;
  $("authBox").hidden = open;

  $("guestBtn").hidden = left === 0;
  $("guestBtn").textContent = `جرّب بلا حساب (باقي ${left})`;

  $("accountEmail").textContent = user?.email || `تجربة بلا حساب · باقي ${left}`;
  $("signInBtn").hidden = Boolean(user);
  $("signOutBtn").hidden = !user;
  $("deleteAccountBtn").hidden = !user;

  $("authPassword").value = "";
  if (open) message("");
}

$("guestBtn").addEventListener("click", () => {
  if (trialUses() >= TRIAL_LIMIT) return;
  write(localStorage, TRIAL_KEY, String(trialUses() + 1));
  write(sessionStorage, GUEST_SESSION_KEY, "1");
  render(null);
});

$("signInBtn").addEventListener("click", () => {
  write(sessionStorage, GUEST_SESSION_KEY, "0");
  render(null);
});

onAuthStateChanged(auth, (user) => {
  if (user) write(sessionStorage, GUEST_SESSION_KEY, "0");
  render(user);
});
