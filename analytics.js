// Visitor statistics (Google Analytics). Nothing is loaded before the visitor agrees.
const GA_ID = "G-YZ5JX97535";
const CONSENT_KEY = "wortdar_analytics_consent";

function read() {
  try { return localStorage.getItem(CONSENT_KEY); } catch { return null; }
}
function save(value) {
  try { localStorage.setItem(CONSENT_KEY, value); } catch {}
}

function loadAnalytics() {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  window.gtag("config", GA_ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(script);
}

function askConsent() {
  const box = document.createElement("div");
  box.id = "consentBanner";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "موافقة على الإحصائيات");
  box.style.cssText =
    "position:fixed;bottom:0;left:0;right:0;z-index:10000;background:#fff;color:#1f2937;" +
    "border-top:2px solid #0f766e;padding:14px;text-align:center;box-shadow:0 -4px 16px rgba(0,0,0,.15)";
  box.innerHTML =
    '<p style="margin:0 0 10px">واش توافق نحسبو زيارتك بـ Google Analytics باش نحسنو التطبيق؟ ' +
    'كلماتك ومفتاحك ما كيتصيفطوش. <a href="./privacy.html">سياسة الخصوصية</a></p>' +
    '<button type="button" data-choice="yes" style="margin:4px;padding:10px 24px;border:2px solid #0f766e;border-radius:10px;background:#fff;color:#0f766e;font:inherit">موافق</button>' +
    '<button type="button" data-choice="no" style="margin:4px;padding:10px 24px;border:2px solid #0f766e;border-radius:10px;background:#fff;color:#0f766e;font:inherit">لا</button>';
  box.addEventListener("click", (event) => {
    const choice = event.target.dataset && event.target.dataset.choice;
    if (!choice) return;
    save(choice);
    box.remove();
    if (choice === "yes") loadAnalytics();
  });
  document.body.appendChild(box);
}

const choice = read();
if (choice === "yes") loadAnalytics();
else if (choice !== "no") askConsent();
