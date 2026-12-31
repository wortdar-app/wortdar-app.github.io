const STORAGE_KEY = "wortschatz_data_v1";
const API_KEY_STORAGE_KEY = "wortschatz_gemini_api_key";

const GEMINI_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/interactions";

// Official current free-tier models on v1beta/interactions (checked on ai.google.dev)
// - gemini-4-hydrogen: supports low, medium, high, xhigh (no minimal)
// - gemini-3.8-flash: supports low, medium, high (no minimal)
// - gemini-3.5-flash-lite: defaults to minimal; supports minimal, low, medium, high
// - gemini-3.1-flash-lite: defaults to minimal; supports minimal, low, medium, high
const MODEL_CHAIN = [
  { id: "gemini-3.5-flash-lite", thinkingLevel: "minimal", maxRetries: 2 },
  { id: "gemini-3.1-flash-lite", thinkingLevel: "minimal", maxRetries: 1 },
  { id: "gemini-3.8-flash", thinkingLevel: "low", maxRetries: 1 },
  { id: "gemini-4-hydrogen", thinkingLevel: "low", maxRetries: 1 },
];

const RETRYABLE_STATUSES = new Set([500, 503]);
const FALLBACK_STATUSES = new Set([404, 429, 500, 503]);

const SENTENCES_SCHEMA = {
  type: "object",
  properties: {
    sentences: {
      type: "array",
      items: {
        type: "object",
        properties: {
          de: { type: "string" },
          ar: { type: "string" },
        },
        required: ["de", "ar"],
      },
    },
  },
  required: ["sentences"],
};

const TRANSLATION_SCHEMA = {
  type: "object",
  properties: {
    is_noun: { type: "boolean" },
    article: { type: "string" },
    corrected_de: { type: "string" },
    ar: { type: "string" },
  },
  required: ["is_noun", "article", "corrected_de", "ar"],
};

const LEVEL_STORAGE_KEY = "wortschatz_level";
const LEVELS = {
  A1: "Keep each sentence short (5 to 9 words) with basic vocabulary, mostly present tense and simple main clauses.",
  A2: "Use 7 to 12 words per sentence, everyday topics, and you may use the Perfekt, modal verbs, and simple connectors such as weil or dass.",
  B1: "Use 10 to 16 words per sentence, with subordinate clauses, varied tenses, and vocabulary about work, study, and opinions.",
  B2: "Use 12 to 20 words per sentence, with more complex structures such as passive voice, Konjunktiv II, or relative clauses, and idiomatic vocabulary.",
};

function loadLevel() {
  try {
    const saved = localStorage.getItem(LEVEL_STORAGE_KEY);
    return Object.hasOwn(LEVELS, saved) ? saved : "A1";
  } catch {
    return "A1";
  }
}

function setLevel(level) {
  state.level = level;
  try {
    localStorage.setItem(LEVEL_STORAGE_KEY, level);
  } catch {
    // The choice still applies until the app is closed.
  }
  document.getElementById("brandLevel").textContent = `Deutsch · ${level}`;
}

const VALID_ARTICLES = new Set(["", "der", "die", "das"]);

const state = {
  data: loadData(),
  apiKey: loadApiKey(),
  level: loadLevel(),
  editingId: null,
  activeView: "words",
  isTranslating: false,
  pendingSuggestion: null,
  loadingWordIds: new Map(),
  wordErrors: new Map(),
  deferredInstallPrompt: null,
};

// DOM refs
const els = {
  installBtn: document.getElementById("installBtn"),
  viewWords: document.getElementById("view-words"),
  viewSettings: document.getElementById("view-settings"),
  viewQuiz: document.getElementById("view-quiz"),
  quizBox: document.getElementById("quizBox"),
  navButtons: document.querySelectorAll(".nav-btn"),

  wordForm: document.getElementById("wordForm"),
  formHeading: document.getElementById("formHeading"),
  cancelEditBtn: document.getElementById("cancelEditBtn"),
  deInput: document.getElementById("deInput"),
  arInput: document.getElementById("arInput"),
  formError: document.getElementById("formError"),
  saveWordBtn: document.getElementById("saveWordBtn"),

  suggestionBox: document.getElementById("suggestionBox"),
  suggestionModel: document.getElementById("suggestionModel"),
  suggestionNote: document.getElementById("suggestionNote"),
  suggestDeInput: document.getElementById("suggestDeInput"),
  suggestArInput: document.getElementById("suggestArInput"),
  suggestionError: document.getElementById("suggestionError"),
  confirmSuggestBtn: document.getElementById("confirmSuggestBtn"),
  cancelSuggestBtn: document.getElementById("cancelSuggestBtn"),

  wordCount: document.getElementById("wordCount"),
  apiStatusPill: document.getElementById("apiStatusPill"),
  wordList: document.getElementById("wordList"),
  emptyState: document.getElementById("emptyState"),

  settingsForm: document.getElementById("settingsForm"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  toggleKeyBtn: document.getElementById("toggleKeyBtn"),
  clearKeyBtn: document.getElementById("clearKeyBtn"),
  settingsFeedback: document.getElementById("settingsFeedback"),

  toast: document.getElementById("toast"),

  exportBtn: document.getElementById("exportBtn"),
  importMergeBtn: document.getElementById("importMergeBtn"),
  importReplaceBtn: document.getElementById("importReplaceBtn"),
  importFile: document.getElementById("importFile"),
  backupFeedback: document.getElementById("backupFeedback"),
};

let toastTimer = null;

/* ---------- Persistence ---------- */

function createDefaultData() {
  return {
    version: 1,
    words: [],
  };
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultData();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.words)) return createDefaultData();
    return {
      version: 1,
      words: parsed.words.filter((w) => w && typeof w.id === "string" && typeof w.de === "string"),
    };
  } catch {
    return createDefaultData();
  }
}

function saveData() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
  } catch {
    showToast("تعذّر حفظ البيانات على الجهاز");
  }
}

function loadApiKey() {
  try {
    return (localStorage.getItem(API_KEY_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

function saveApiKey(key) {
  state.apiKey = key.trim();
  try {
    if (state.apiKey) {
      localStorage.setItem(API_KEY_STORAGE_KEY, state.apiKey);
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    showToast("تعذّر حفظ المفتاح على الجهاز");
  }
}

/* ---------- Utilities ---------- */

function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `w_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeArticle(value) {
  const clean = String(value || "").trim().toLowerCase();
  return VALID_ARTICLES.has(clean) ? clean : "";
}

function stripLeadingArticle(text) {
  return String(text || "").trim().replace(/^(der|die|das)\s+/i, "");
}

function getSelectedArticle(name = "article") {
  const scope = name === "suggestArticle" ? els.suggestionBox : els.wordForm;
  const checked = scope.querySelector(`input[name="${name}"]:checked`);
  return normalizeArticle(checked ? checked.value : "");
}

function setSelectedArticle(article, name = "article") {
  const scope = name === "suggestArticle" ? els.suggestionBox : els.wordForm;
  const target = normalizeArticle(article);
  const radio = scope.querySelector(
    `input[name="${name}"][value="${target}"]`
  );
  if (radio) radio.checked = true;
}

function formatGermanTerm(word) {
  return word.article ? `${word.article} ${word.de}` : word.de;
}

function showToast(message) {
  if (toastTimer) clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

/* ---------- Navigation ---------- */

function switchView(viewName) {
  state.activeView = viewName;
  const isWords = viewName === "words";
  const isSettings = viewName === "settings";
  const isQuiz = viewName === "quiz";
  els.viewQuiz.hidden = !isQuiz;
  els.viewQuiz.classList.toggle("active", isQuiz);
  if (isQuiz) startQuiz(false);
  els.viewWords.hidden = !isWords;
  els.viewWords.classList.toggle("active", isWords);
  els.viewSettings.hidden = !isSettings;
  els.viewSettings.classList.toggle("active", isSettings);

  els.navButtons.forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle("active", active);
    if (active) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });

  if (isSettings) {
    els.apiKeyInput.value = state.apiKey;
    els.settingsFeedback.hidden = true;
  }
}

/* ---------- Form Errors & Suggestion UI ---------- */

function clearFormError() {
  els.formError.innerHTML = "";
  els.formError.hidden = true;
}

function showFormError({ message, technical = "", needsSettings = false }) {
  els.formError.innerHTML = "";

  const msg = document.createElement("span");
  msg.textContent = message;
  els.formError.appendChild(msg);

  if (technical) {
    const tech = document.createElement("code");
    tech.className = "error-technical";
    tech.dir = "ltr";
    tech.textContent = technical;
    els.formError.appendChild(tech);
  }

  if (needsSettings) {
    const goBtn = document.createElement("button");
    goBtn.type = "button";
    goBtn.className = "btn-secondary btn-small";
    goBtn.style.alignSelf = "flex-start";
    goBtn.textContent = "الذهاب إلى الإعدادات";
    goBtn.addEventListener("click", () => switchView("settings"));
    els.formError.appendChild(goBtn);
  }

  els.formError.hidden = false;
}

function setTranslateButtonState(loadingLabel) {
  if (loadingLabel) {
    els.saveWordBtn.disabled = true;
    els.saveWordBtn.innerHTML = "";
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    els.saveWordBtn.appendChild(spinner);
    els.saveWordBtn.appendChild(document.createTextNode(` ${loadingLabel}`));
  } else {
    els.saveWordBtn.disabled = false;
    els.saveWordBtn.textContent = state.editingId ? "حفظ التعديل" : "إضافة الكلمة";
  }
}

function hideSuggestionBox() {
  state.pendingSuggestion = null;
  els.suggestionBox.hidden = true;
  els.wordForm.hidden = false;
  els.suggestionError.hidden = true;
  els.suggestionError.textContent = "";
  els.suggestionNote.hidden = true;
  els.suggestionNote.textContent = "";
  els.formHeading.textContent = state.editingId ? "تعديل الكلمة" : "إضافة كلمة جديدة";
}

function showSuggestionBox({ originalArticle, originalDe, suggestion, modelId }) {
  state.pendingSuggestion = {
    editingId: state.editingId,
    modelId,
  };

  setSelectedArticle(suggestion.article, "suggestArticle");
  els.suggestDeInput.value = suggestion.de;
  els.suggestArInput.value = suggestion.ar;
  els.suggestionModel.textContent = modelId;
  els.suggestionError.hidden = true;
  els.suggestionError.textContent = "";

  const notes = [];
  if (suggestion.article && suggestion.article !== originalArticle) {
    notes.push(`الأداة المقترحة: ${suggestion.article}`);
  }
  if (suggestion.de !== originalDe) {
    notes.push(`تم تصحيح الكتابة إلى: ${suggestion.de}`);
  }
  if (notes.length > 0) {
    els.suggestionNote.textContent = notes.join(" · ");
    els.suggestionNote.hidden = false;
  } else {
    els.suggestionNote.hidden = true;
  }

  els.formHeading.textContent = state.editingId
    ? "مراجعة تعديل الكلمة"
    : "مراجعة اقتراح الترجمة";
  els.wordForm.hidden = true;
  els.suggestionBox.hidden = false;
  els.suggestArInput.focus();
}

function persistWord(article, de, ar, editingId) {
  if (editingId) {
    const existing = state.data.words.find((w) => w.id === editingId);
    if (existing) {
      const termChanged =
        existing.de !== de || existing.article !== article;
      existing.article = article;
      existing.de = de;
      existing.ar = ar;
      existing.updatedAt = new Date().toISOString();
      if (termChanged) {
        existing.sentences = [];
        existing.sentencesModel = "";
        state.wordErrors.delete(existing.id);
      }
      saveData();
      showToast("تم حفظ التعديل");
    }
  } else {
    const now = new Date().toISOString();
    const newWord = {
      id: generateId(),
      article,
      de,
      ar,
      sentences: [],
      createdAt: now,
      updatedAt: now,
      // Reserved for Phase 2 daily quiz / spaced repetition
      srs: {
        reps: 0,
        intervalDays: 0,
        ease: 2.5,
        lapses: 0,
        dueAt: now,
      },
    };
    state.data.words.unshift(newWord);
    saveData();
    showToast("تمت إضافة الكلمة");
  }
}

/* ---------- Word Form (Add / Edit) ---------- */

function resetForm() {
  state.editingId = null;
  hideSuggestionBox();
  els.wordForm.reset();
  setSelectedArticle("");
  els.formHeading.textContent = "إضافة كلمة جديدة";
  setTranslateButtonState(null);
  els.cancelEditBtn.hidden = true;
  clearFormError();
}

function startEditWord(word) {
  if (state.isTranslating) return;
  hideSuggestionBox();
  state.editingId = word.id;
  setSelectedArticle(word.article);
  els.deInput.value = word.de;
  els.arInput.value = word.ar;
  els.formHeading.textContent = "تعديل الكلمة";
  setTranslateButtonState(null);
  els.cancelEditBtn.hidden = false;
  clearFormError();
  window.scrollTo({ top: 0, behavior: "smooth" });
  els.deInput.focus();
}

async function handleWordSubmit(event) {
  event.preventDefault();
  if (state.isTranslating) return;

  let article = getSelectedArticle();
  const rawDe = els.deInput.value.trim();
  const ar = els.arInput.value.trim();

  // If the user typed "der Haus" directly without choosing the chip, detect the article cleanly.
  let de = rawDe;
  const articleMatch = rawDe.match(/^(der|die|das)\s+(.+)$/i);
  if (articleMatch) {
    if (!article) {
      article = articleMatch[1].toLowerCase();
    }
    de = stripLeadingArticle(rawDe);
  }

  if (!de) {
    showFormError({ message: "يرجى إدخال الكلمة بالألمانية." });
    els.deInput.focus();
    return;
  }

  clearFormError();

  // Never overwrite a meaning the user typed themselves.
  if (ar) {
    persistWord(article, de, ar, state.editingId);
    resetForm();
    renderWords();
    return;
  }

  // Arabic meaning is empty → translate automatically via Gemini.
  if (!state.apiKey) {
    showFormError({
      message:
        "لترجمة الكلمة تلقائياً أضف مفتاح Gemini API من الإعدادات، أو اكتب المعنى بالعربية يدوياً بالأسفل.",
      needsSettings: true,
    });
    els.arInput.focus();
    return;
  }

  if (!navigator.onLine) {
    showFormError({
      message:
        "لا يوجد اتصال بالإنترنت للترجمة التلقائية. تم الاحتفاظ بكلمتك — اكتب المعنى يدوياً ثم احفظ.",
    });
    els.arInput.focus();
    return;
  }

  state.isTranslating = true;
  setTranslateButtonState("جارٍ الترجمة...");

  try {
    const result = await callGeminiWithFallback({
      prompt: buildTranslationPrompt(article, de),
      schema: TRANSLATION_SCHEMA,
      onStatus: (label) => setTranslateButtonState(label),
      parseResponse: parseTranslationJson,
    });

    if (!result.ok) {
      showFormError({
        message: `${result.message} تم الاحتفاظ بكلمتك — يمكنك كتابة المعنى بالعربية يدوياً.`,
        technical: result.technical,
        needsSettings: result.needsSettings,
      });
      els.arInput.focus();
      return;
    }

    // Extra safety: if user somehow typed a meaning while waiting, never overwrite it.
    const currentTypedAr = els.arInput.value.trim();
    if (currentTypedAr) {
      persistWord(article, de, currentTypedAr, state.editingId);
      resetForm();
      renderWords();
      return;
    }

    showSuggestionBox({
      originalArticle: article,
      originalDe: de,
      suggestion: result.data,
      modelId: result.modelId,
    });
  } finally {
    state.isTranslating = false;
    setTranslateButtonState(null);
  }
}

function handleConfirmSuggestion() {
  if (!state.pendingSuggestion) return;

  let article = getSelectedArticle("suggestArticle");
  let de = els.suggestDeInput.value.trim();
  const ar = els.suggestArInput.value.trim();

  const articleMatch = de.match(/^(der|die|das)\s+(.+)$/i);
  if (articleMatch) {
    if (!article) article = articleMatch[1].toLowerCase();
    de = stripLeadingArticle(de);
  }

  if (!de) {
    els.suggestionError.textContent = "يرجى إدخال الكلمة بالألمانية.";
    els.suggestionError.hidden = false;
    els.suggestDeInput.focus();
    return;
  }

  if (!ar) {
    els.suggestionError.textContent = "يرجى إدخال المعنى بالعربية قبل الحفظ.";
    els.suggestionError.hidden = false;
    els.suggestArInput.focus();
    return;
  }

  persistWord(article, de, ar, state.pendingSuggestion.editingId);
  resetForm();
  renderWords();
}

function handleCancelSuggestion() {
  hideSuggestionBox();
  els.arInput.focus();
}

function deleteWord(wordId) {
  const target = state.data.words.find((w) => w.id === wordId);
  if (!target) return;
  const confirmed = window.confirm(
    `هل تريد حذف «${formatGermanTerm(target)}»؟`
  );
  if (!confirmed) return;

  state.data.words = state.data.words.filter((w) => w.id !== wordId);
  state.wordErrors.delete(wordId);
  if (state.editingId === wordId) resetForm();
  saveData();
  renderWords();
  showToast("تم حذف الكلمة");
}

/* ---------- Gemini Interactions API ---------- */

function buildPrompt(word, level) {
  const term = formatGermanTerm(word);
  const nounNote = word.article
    ? `It is a German noun with article "${word.article}". Use the noun naturally with correct grammar.`
    : `It may be a verb, adjective, phrase, or expression.`;

  return [
    `Create exactly 3 German ${level} (CEFR) example sentences using the German word "${term}" (Arabic meaning: "${word.ar}").`,
    nounNote,
    LEVELS[level],
    `Sentences must be practical and grammatically accurate.`,
    `Provide a clear, natural Arabic translation for each sentence.`,
    `Return ONLY valid JSON matching the requested schema.`,
  ].join("\n");
}

function buildTranslationPrompt(article, de) {
  const input = article ? `${article} ${de}` : de;
  return [
    `Translate the German word or short phrase "${input}" into clear, concise, natural Arabic (typically 1 to 4 words).`,
    `Also analyze the German input:`,
    `- Set "is_noun" to true if it is a German noun, otherwise false.`,
    `- If it is a singular German noun, set "article" to its correct nominative definite article: "der", "die", or "das". If it is NOT a singular noun (verb, adjective, adverb, phrase, or plural-only noun), set "article" to "".`,
    `- Set "corrected_de" to the German word/phrase WITHOUT any leading article (der/die/das). For German nouns, capitalize the first letter properly (e.g., "tisch" -> "Tisch", "apfel" -> "Apfel"). For non-nouns like verbs or adjectives, use standard lowercase (e.g., "Lernen" -> "lernen") unless it's a proper noun or phrase that requires capitalization.`,
    `Return ONLY valid JSON matching the requested schema.`,
  ].join("\n");
}

function stripJsonFence(rawText) {
  return rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function parseTranslationJson(rawText) {
  const parsed = JSON.parse(stripJsonFence(rawText));
  if (!parsed || typeof parsed !== "object") {
    throw new Error("PARSE_ERROR");
  }

  const ar = typeof parsed.ar === "string" ? parsed.ar.trim() : "";
  const rawDe =
    typeof parsed.corrected_de === "string" ? parsed.corrected_de.trim() : "";
  if (!ar || !rawDe) {
    throw new Error("PARSE_ERROR");
  }

  const isNoun = Boolean(parsed.is_noun);
  const articleMatch = rawDe.match(/^(der|die|das)\s+(.+)$/i);
  const de = articleMatch ? articleMatch[2].trim() : rawDe;

  let article = isNoun ? normalizeArticle(parsed.article) : "";
  if (!article && isNoun && articleMatch) {
    article = normalizeArticle(articleMatch[1]);
  }

  return {
    isNoun,
    article,
    de,
    ar,
  };
}

function extractTextFromInteraction(payload) {
  if (!payload || typeof payload !== "object") return "";

  if (Array.isArray(payload.steps)) {
    const parts = [];
    for (const step of payload.steps) {
      if (!step || step.type !== "model_output") continue;
      if (typeof step.text === "string") {
        parts.push(step.text);
      } else if (Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item && typeof item.text === "string") {
            parts.push(item.text);
          }
        }
      }
    }
    if (parts.length) return parts.join("").trim();
  }

  // Fallback in case the endpoint returns a different helper shape
  if (typeof payload.output_text === "string") {
    return payload.output_text.trim();
  }

  return "";
}

function parseSentencesJson(rawText) {
  const parsed = JSON.parse(stripJsonFence(rawText));
  const list = Array.isArray(parsed) ? parsed : parsed?.sentences;

  if (!Array.isArray(list) || list.length === 0) {
    throw new Error("PARSE_ERROR");
  }

  const normalized = list
    .filter(
      (item) =>
        item &&
        typeof item.de === "string" &&
        item.de.trim() &&
        typeof item.ar === "string" &&
        item.ar.trim()
    )
    .slice(0, 3)
    .map((item) => ({
      de: item.de.trim(),
      ar: item.ar.trim(),
    }));

  if (normalized.length === 0) {
    throw new Error("PARSE_ERROR");
  }

  return normalized;
}

function sanitizeErrorText(text) {
  let clean = String(text || "").trim();
  if (state.apiKey) {
    clean = clean.split(state.apiKey).join("[REDACTED]");
  }
  clean = clean
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]")
    .replace(/(["']?(?:api[_-]?key|x-goog-api-key|key)["']?\s*[:=]\s*["']?)[^\s"',&}]+/gi, "$1[REDACTED]")
    .replace(/\s+/g, " ");
  if (clean.length > 420) {
    clean = `${clean.slice(0, 420)}…`;
  }
  return clean;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryDelayMs(response, attemptIndex) {
  const retryAfter = response?.headers?.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.round(seconds * 1000), 8000);
    }
  }
  return 1500 * Math.pow(2, attemptIndex);
}

async function readErrorDetails(response) {
  let raw = "";
  try {
    raw = await response.text();
  } catch {
    return { errorStatus: "", message: "" };
  }

  let errorStatus = "";
  let message = "";
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error && typeof parsed.error === "object") {
      errorStatus = String(parsed.error.status || parsed.error.code || "").trim();
      message = String(parsed.error.message || "").trim();
    } else if (typeof parsed?.error === "string") {
      message = parsed.error.trim();
    } else if (typeof parsed?.message === "string") {
      message = parsed.message.trim();
    }
  } catch {
    message = raw.trim();
  }

  return {
    errorStatus: sanitizeErrorText(errorStatus),
    message: sanitizeErrorText(message),
  };
}

function formatTechnicalError(status, errorStatus, detail, attempts) {
  const parts = [`HTTP ${status}`];
  if (errorStatus) parts.push(`(${errorStatus})`);
  if (attempts > 1) parts.push(`[${attempts} attempts]`);
  const head = parts.join(" ");
  return detail ? `${head}: ${detail}` : head;
}

function mapApiError(status, errorStatus, detail, attempts, modelId) {
  let message;
  if (status === 400) {
    message = "الطلب غير صالح (400). راجع التفاصيل التقنية بالأسفل.";
  } else if (status === 401 || status === 403) {
    message = "مفتاح Gemini API غير صحيح أو غير مفعّل. تحقق منه في الإعدادات.";
  } else if (status === 404) {
    message = `النموذج (${modelId}) غير متاح حالياً أو المسار غير صحيح.`;
  } else if (status === 429) {
    message = "تم تجاوز حد الاستخدام المجاني مؤقتاً. انتظر قليلاً ثم أعد المحاولة.";
  } else if (status === 503) {
    message = "جميع النماذج مشغولة حالياً (503). جرب مرة أخرى بعد قليل.";
  } else if (status >= 500) {
    message = "حدث خطأ في خادم Google مع جميع النماذج المتاحة. راجع التفاصيل بالأسفل.";
  } else {
    message = `تعذّر الاتصال بخدمة Gemini (HTTP ${status}).`;
  }

  return {
    message,
    technical: `${modelId} → ${formatTechnicalError(status, errorStatus, detail, attempts)}`,
    needsSettings: status === 401 || status === 403,
  };
}

function buildRequestBody(prompt, schema, modelConfig) {
  return JSON.stringify({
    model: modelConfig.id,
    input: prompt,
    store: false,
    generation_config: {
      thinking_level: modelConfig.thinkingLevel,
    },
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema,
    },
  });
}

async function callGeminiWithFallback({ prompt, schema, onStatus, parseResponse }) {
  const failureTrail = [];
  let lastError = null;

  try {
    for (let modelIdx = 0; modelIdx < MODEL_CHAIN.length; modelIdx += 1) {
      const modelConfig = MODEL_CHAIN[modelIdx];
      const totalAttempts = modelConfig.maxRetries + 1;
      const requestBody = buildRequestBody(prompt, schema, modelConfig);

      if (modelIdx > 0 && onStatus) {
        onStatus(`تجربة ${modelConfig.id}...`);
      }

      let response = null;
      let attempt = 0;

      while (attempt < totalAttempts) {
        attempt += 1;
        if (attempt > 1 && onStatus) {
          onStatus(
            modelIdx === 0
              ? `إعادة المحاولة ${attempt}/${totalAttempts}...`
              : `إعادة ${modelConfig.id} (${attempt}/${totalAttempts})...`
          );
        }

        response = await fetch(GEMINI_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": state.apiKey,
          },
          body: requestBody,
        });

        if (
          RETRYABLE_STATUSES.has(response.status) &&
          attempt < totalAttempts
        ) {
          const baseDelay =
            modelIdx === 0 ? getRetryDelayMs(response, attempt - 1) : 1200;
          await sleep(baseDelay);
          continue;
        }
        break;
      }

      if (!response.ok) {
        const { errorStatus, message } = await readErrorDetails(response);
        const mapped = mapApiError(
          response.status,
          errorStatus,
          message,
          attempt,
          modelConfig.id
        );
        failureTrail.push(mapped.technical);
        lastError = mapped;

        if (
          FALLBACK_STATUSES.has(response.status) &&
          modelIdx < MODEL_CHAIN.length - 1
        ) {
          continue;
        }

        return {
          ok: false,
          message: mapped.message,
          technical: failureTrail.join("\n"),
          needsSettings: mapped.needsSettings,
        };
      }

      const payload = await response.json();

      if (payload?.status === "failed" || payload?.error) {
        const errStatus = sanitizeErrorText(
          payload?.error?.status || payload?.error?.code || payload?.status || "failed"
        );
        const errMsg = sanitizeErrorText(
          payload?.error?.message ||
            (typeof payload?.error === "string" ? payload.error : "")
        );
        failureTrail.push(
          `${modelConfig.id} → ${formatTechnicalError(
            response.status,
            errStatus,
            errMsg,
            attempt
          )}`
        );
        lastError = {
          message: "أرجع خادم Gemini حالة فشل لهذا الطلب.",
          needsSettings: false,
        };
        if (modelIdx < MODEL_CHAIN.length - 1) continue;
        return {
          ok: false,
          message: lastError.message,
          technical: failureTrail.join("\n"),
          needsSettings: false,
        };
      }

      const rawText = extractTextFromInteraction(payload);

      if (!rawText) {
        const statusHint = sanitizeErrorText(payload?.status || "empty_output");
        failureTrail.push(
          `${modelConfig.id} → ${formatTechnicalError(
            response.status,
            statusHint,
            "",
            attempt
          )}`
        );
        lastError = {
          message: "لم يرجع النموذج أي نتيجة. أعد المحاولة.",
          needsSettings: false,
        };
        if (modelIdx < MODEL_CHAIN.length - 1) continue;
        return {
          ok: false,
          message: lastError.message,
          technical: failureTrail.join("\n"),
          needsSettings: false,
        };
      }

      let parsed;
      try {
        parsed = parseResponse(rawText);
      } catch {
        failureTrail.push(
          `${modelConfig.id} → HTTP ${response.status} (invalid_json): ${sanitizeErrorText(rawText)}`
        );
        lastError = {
          message: "تعذّر قراءة الرد من النموذج. أعد المحاولة.",
          needsSettings: false,
        };
        if (modelIdx < MODEL_CHAIN.length - 1) continue;
        return {
          ok: false,
          message: lastError.message,
          technical: failureTrail.join("\n"),
          needsSettings: false,
        };
      }

      return {
        ok: true,
        data: parsed,
        modelId: modelConfig.id,
        usedFallback: modelIdx > 0,
      };
    }

    return {
      ok: false,
      message: lastError?.message || "تعذّر الاتصال بخدمة Gemini.",
      technical: failureTrail.join("\n"),
      needsSettings: Boolean(lastError?.needsSettings),
    };
  } catch (err) {
    const isNetwork = err instanceof TypeError;
    const rawMsg = sanitizeErrorText(err?.message || "");
    const lines = [...failureTrail, rawMsg].filter(Boolean);
    return {
      ok: false,
      message: isNetwork
        ? "تعذّر الاتصال بخادم Gemini. تحقق من الإنترنت أو CORS."
        : "حدث خطأ غير متوقع أثناء الاتصال بـ Gemini.",
      technical: lines.join("\n"),
      needsSettings: false,
    };
  }
}

async function generateSentencesForWord(wordId) {
  const word = state.data.words.find((w) => w.id === wordId);
  if (!word) return;

  if (!state.apiKey) {
    state.wordErrors.set(wordId, {
      message: "أضف مفتاح Gemini API أولاً من صفحة الإعدادات.",
      technical: "",
      needsSettings: true,
    });
    renderWords();
    return;
  }

  if (!navigator.onLine) {
    state.wordErrors.set(wordId, {
      message: "لا يوجد اتصال بالإنترنت حالياً.",
      technical: "",
      needsSettings: false,
    });
    renderWords();
    return;
  }

  const level = state.level;
  state.loadingWordIds.set(wordId, "جارٍ التكوين...");
  state.wordErrors.delete(wordId);
  renderWords();

  try {
    const result = await callGeminiWithFallback({
      prompt: buildPrompt(word, level),
      schema: SENTENCES_SCHEMA,
      onStatus: (label) => {
        state.loadingWordIds.set(wordId, label);
        renderWords();
      },
      parseResponse: parseSentencesJson,
    });

    if (!result.ok) {
      state.wordErrors.set(wordId, {
        message: result.message,
        technical: result.technical,
        needsSettings: result.needsSettings,
      });
      return;
    }

    word.sentences = result.data;
    word.sentencesModel = result.modelId;
    word.sentencesLevel = level;
    word.sentencesUpdatedAt = new Date().toISOString();
    saveData();
    showToast(
      result.usedFallback
        ? `تم التكوين عبر ${result.modelId}`
        : "تم تكوين الجمل"
    );
  } finally {
    state.loadingWordIds.delete(wordId);
    renderWords();
  }
}

/* ---------- Rendering ---------- */

function renderApiStatus() {
  if (state.apiKey) {
    els.apiStatusPill.textContent = "المفتاح جاهز ✓";
    els.apiStatusPill.classList.add("ready");
    els.apiStatusPill.removeAttribute("role");
    els.apiStatusPill.removeAttribute("tabindex");
  } else {
    els.apiStatusPill.textContent = "أضف مفتاح API";
    els.apiStatusPill.classList.remove("ready");
    els.apiStatusPill.setAttribute("role", "button");
    els.apiStatusPill.setAttribute("tabindex", "0");
  }
}

function createWordCard(word) {
  const card = document.createElement("article");
  card.className = "word-card";
  card.dataset.id = word.id;

  // Top section
  const top = document.createElement("div");
  top.className = "word-top";

  const main = document.createElement("div");
  main.className = "word-main";

  const deLine = document.createElement("div");
  deLine.className = "word-de-line";

  if (word.article) {
    const badge = document.createElement("span");
    badge.className = `article-badge ${word.article}`;
    badge.lang = "de";
    badge.textContent = word.article;
    deLine.appendChild(badge);
  }

  const deText = document.createElement("span");
  deText.className = "word-de";
  deText.lang = "de";
  deText.textContent = word.de;
  deLine.appendChild(deText);

  const arText = document.createElement("div");
  arText.className = "word-ar";
  arText.lang = "ar";
  arText.textContent = word.ar;

  main.appendChild(deLine);
  main.appendChild(arText);
  top.appendChild(main);
  card.appendChild(top);

  // Actions
  const actions = document.createElement("div");
  actions.className = "word-actions";

  const loadingLabel = state.loadingWordIds.get(word.id);
  const isLoading = Boolean(loadingLabel);
  const hasSentences = Array.isArray(word.sentences) && word.sentences.length > 0;

  const makeBtn = document.createElement("button");
  makeBtn.type = "button";
  makeBtn.className = "btn-sentences";
  makeBtn.disabled = isLoading;
  if (isLoading) {
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    makeBtn.appendChild(spinner);
    makeBtn.appendChild(document.createTextNode(` ${loadingLabel}`));
  } else {
    makeBtn.textContent = hasSentences ? "إعادة تكوين الجمل" : "تكوين جمل";
  }
  makeBtn.addEventListener("click", () => generateSentencesForWord(word.id));

  const metaActions = document.createElement("div");
  metaActions.className = "word-meta-actions";

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "btn-secondary btn-small";
  editBtn.textContent = "تعديل";
  editBtn.addEventListener("click", () => startEditWord(word));

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "btn-secondary btn-small btn-delete";
  deleteBtn.textContent = "حذف";
  deleteBtn.addEventListener("click", () => deleteWord(word.id));

  metaActions.appendChild(editBtn);
  metaActions.appendChild(deleteBtn);

  actions.appendChild(makeBtn);
  actions.appendChild(metaActions);
  card.appendChild(actions);

  // Error box
  const errorInfo = state.wordErrors.get(word.id);
  if (errorInfo) {
    const errBox = document.createElement("div");
    errBox.className = "inline-error word-error";
    errBox.setAttribute("role", "alert");

    const msg = document.createElement("span");
    msg.textContent = errorInfo.message;
    errBox.appendChild(msg);

    if (errorInfo.technical) {
      const tech = document.createElement("code");
      tech.className = "error-technical";
      tech.dir = "ltr";
      tech.textContent = errorInfo.technical;
      errBox.appendChild(tech);
    }

    if (errorInfo.needsSettings) {
      const goBtn = document.createElement("button");
      goBtn.type = "button";
      goBtn.className = "btn-secondary btn-small";
      goBtn.style.alignSelf = "flex-start";
      goBtn.textContent = "الذهاب إلى الإعدادات";
      goBtn.addEventListener("click", () => switchView("settings"));
      errBox.appendChild(goBtn);
    }

    card.appendChild(errBox);
  }

  // Sentences box
  if (hasSentences) {
    const box = document.createElement("div");
    box.className = "sentences-box";

    const title = document.createElement("div");
    title.className = "sentences-title";

    const titleLabel = document.createElement("span");
    titleLabel.textContent = `جمل ${word.sentencesLevel || "A1"}`;
    title.appendChild(titleLabel);

    if (word.sentencesModel) {
      const modelTag = document.createElement("span");
      modelTag.className = "sentences-model";
      modelTag.dir = "ltr";
      modelTag.textContent = word.sentencesModel;
      title.appendChild(modelTag);
    }

    box.appendChild(title);

    for (const sentence of word.sentences) {
      const item = document.createElement("div");
      item.className = "sentence-item";

      const de = document.createElement("div");
      de.className = "sentence-de";
      de.lang = "de";
      de.dir = "ltr";
      de.textContent = sentence.de;

      const ar = document.createElement("div");
      ar.className = "sentence-ar";
      ar.lang = "ar";
      ar.dir = "rtl";
      ar.textContent = sentence.ar;

      item.appendChild(de);
      item.appendChild(ar);
      box.appendChild(item);
    }

    const reportBtn = document.createElement("button");
    reportBtn.type = "button";
    reportBtn.className = "btn-link";
    reportBtn.textContent = "⚠️ إبلاغ عن محتوى مسيء أو خاطئ";
    reportBtn.addEventListener("click", () => reportSentences(word.id));
    box.appendChild(reportBtn);

    card.appendChild(box);
  }

  return card;
}

function renderWords() {
  renderApiStatus();
  els.wordCount.textContent = String(state.data.words.length);

  els.wordList.innerHTML = "";
  if (state.data.words.length === 0) {
    els.emptyState.hidden = false;
    return;
  }

  els.emptyState.hidden = true;
  const fragment = document.createDocumentFragment();
  for (const word of state.data.words) {
    fragment.appendChild(createWordCard(word));
  }
  els.wordList.appendChild(fragment);
}

/* ---------- Settings ---------- */

function setSettingsFeedback(message, isError = false) {
  els.settingsFeedback.textContent = message;
  els.settingsFeedback.classList.toggle("error", isError);
  els.settingsFeedback.hidden = false;
}

function handleSettingsSubmit(event) {
  event.preventDefault();
  const value = els.apiKeyInput.value.trim();
  if (!value) {
    setSettingsFeedback("يرجى لصق مفتاح API قبل الحفظ.", true);
    els.apiKeyInput.focus();
    return;
  }

  saveApiKey(value);
  setSettingsFeedback("تم حفظ المفتاح على هذا الجهاز بنجاح.");
  renderApiStatus();
  showToast("تم حفظ المفتاح");
}

function handleClearKey() {
  if (!state.apiKey && !els.apiKeyInput.value) return;
  saveApiKey("");
  els.apiKeyInput.value = "";
  setSettingsFeedback("تم مسح المفتاح من الجهاز.");
  renderApiStatus();
  showToast("تم مسح المفتاح");
}

function handleToggleKey() {
  const isPassword = els.apiKeyInput.type === "password";
  els.apiKeyInput.type = isPassword ? "text" : "password";
  els.toggleKeyBtn.textContent = isPassword ? "إخفاء" : "إظهار";
  els.toggleKeyBtn.setAttribute("aria-pressed", String(isPassword));
}

/* ---------- Backup (Export / Import) ---------- */

let importMode = "merge";

function setBackupFeedback(message, isError = false) {
  els.backupFeedback.textContent = message;
  els.backupFeedback.classList.toggle("error", isError);
  els.backupFeedback.hidden = false;
}

// Only the words are exported. The API key is never part of the file.
function handleExport() {
  if (state.data.words.length === 0) {
    setBackupFeedback("لا توجد كلمات لتصديرها.", true);
    return;
  }
  const backup = {
    app: "wortschatz",
    version: 1,
    exportedAt: new Date().toISOString(),
    words: state.data.words,
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `wortschatz-backup-${backup.exportedAt.slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  setBackupFeedback(`تم تصدير ${backup.words.length} كلمة. ابحث عن الملف في التنزيلات.`);
}

function cleanImportedWord(item) {
  if (!item || typeof item.de !== "string" || !item.de.trim()) return null;
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const now = new Date().toISOString();
  return {
    ...item,
    id: text(item.id) || generateId(),
    article: normalizeArticle(item.article),
    de: item.de.trim(),
    ar: text(item.ar),
    sentences: Array.isArray(item.sentences)
      ? item.sentences.filter(
          (s) => s && typeof s.de === "string" && typeof s.ar === "string"
        )
      : [],
    createdAt: text(item.createdAt) || now,
  };
}

function wordKey(word) {
  return `${word.article}|${word.de.toLowerCase()}`;
}

function importWords(rawText, mode) {
  let incoming;
  try {
    const parsed = JSON.parse(rawText);
    if (parsed?.app !== "wortschatz" || !Array.isArray(parsed.words)) throw new Error();
    incoming = parsed.words.map(cleanImportedWord).filter(Boolean);
  } catch {
    setBackupFeedback("هذا الملف ليس نسخة احتياطية صالحة. لم يتغير شيء.", true);
    return;
  }
  if (incoming.length === 0) {
    setBackupFeedback("الملف لا يحتوي على كلمات. لم يتغير شيء.", true);
    return;
  }

  if (
    mode === "replace" &&
    !window.confirm(
      `سيتم حذف كلماتك الحالية (${state.data.words.length}) واستبدالها بكلمات الملف (${incoming.length}). هل تريد المتابعة؟`
    )
  ) {
    return;
  }

  const words = mode === "replace" ? [] : state.data.words.map((w) => ({ ...w }));
  const byKey = new Map(words.map((w) => [wordKey(w), w]));
  const ids = new Set(words.map((w) => w.id));
  let added = 0;

  for (const word of incoming) {
    const existing = byKey.get(wordKey(word));
    if (existing) {
      // Keep the word on the device; only fill in what it is missing.
      if (!existing.ar) existing.ar = word.ar;
      if (!existing.sentences?.length && word.sentences.length) {
        existing.sentences = word.sentences;
        existing.sentencesModel = word.sentencesModel || "";
        existing.sentencesLevel = word.sentencesLevel || "A1";
      }
      continue;
    }
    if (ids.has(word.id)) word.id = generateId();
    ids.add(word.id);
    byKey.set(wordKey(word), word);
    words.push(word);
    added += 1;
  }

  state.data = { version: 1, words };
  state.wordErrors.clear();
  resetForm();
  saveData();
  renderWords();
  setBackupFeedback(
    mode === "replace"
      ? `تم الاستبدال. لديك الآن ${words.length} كلمة.`
      : `تم الدمج: أضيفت ${added} كلمة جديدة.`
  );
}

function chooseImportFile(mode) {
  importMode = mode;
  els.importFile.value = "";
  els.importFile.click();
}

async function handleImportFile() {
  const file = els.importFile.files?.[0];
  if (!file) return;
  try {
    importWords(await file.text(), importMode);
  } catch {
    setBackupFeedback("تعذّرت قراءة الملف.", true);
  }
}

/* ---------- Daily Quiz (spaced repetition) ---------- */

const QUIZ_SIZE = 20;
let quiz = null;

function getSrs(word) {
  const s = word.srs || {};
  return {
    reps: Number(s.reps) || 0,
    intervalDays: Number(s.intervalDays) || 0,
    ease: Number(s.ease) || 2.5,
    lapses: Number(s.lapses) || 0,
    dueAt: s.dueAt || word.createdAt || "",
  };
}

function isDue(word) {
  const due = Date.parse(getSrs(word).dueAt);
  return Number.isNaN(due) || due <= Date.now();
}

// Hardest first (more lapses, lower ease), then oldest due.
function byPriority(a, b) {
  const x = getSrs(a);
  const y = getSrs(b);
  return y.lapses - x.lapses || x.ease - y.ease || x.dueAt.localeCompare(y.dueAt);
}

function startQuiz(practice) {
  const usable = state.data.words.filter((w) => w.ar);
  const pool = practice ? usable : usable.filter(isDue);
  quiz = {
    practice,
    queue: [...pool].sort(byPriority).slice(0, QUIZ_SIZE).map((w) => w.id),
    rated: new Set(),
    total: usable.length,
    revealed: false,
    pickedArticle: "",
  };
  renderQuiz();
}

function rateWord(word, rating) {
  // Only the first answer of a session changes the schedule.
  if (!quiz.practice && !quiz.rated.has(word.id)) {
    const s = getSrs(word);
    if (rating === "hard") {
      s.reps = 0;
      s.lapses += 1;
      s.ease = Math.max(1.3, s.ease - 0.2);
      s.intervalDays = 1;
    } else {
      const easy = rating === "easy";
      if (s.reps === 0) s.intervalDays = easy ? 4 : 1;
      else if (s.reps === 1) s.intervalDays = easy ? 7 : 3;
      else s.intervalDays = Math.round(s.intervalDays * s.ease * (easy ? 1.3 : 1));
      if (easy) s.ease += 0.15;
      s.reps += 1;
    }
    const due = new Date();
    due.setHours(0, 0, 0, 0);
    due.setDate(due.getDate() + s.intervalDays);
    s.dueAt = due.toISOString();
    word.srs = s;
    saveData();
  }
  quiz.rated.add(word.id);
  quiz.queue.shift();
  if (rating === "hard") quiz.queue.push(word.id);
  quiz.revealed = false;
  quiz.pickedArticle = "";
  renderQuiz();
}

function addEl(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  els.quizBox.appendChild(el);
  return el;
}

function addButtons(items) {
  const row = addEl("div", "quiz-buttons", "");
  for (const [label, className, onClick] of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    row.appendChild(btn);
  }
}

function renderQuiz() {
  els.quizBox.innerHTML = "";
  if (quiz.total === 0) {
    addEl("p", "helper-text", "أضف كلمات أولاً ثم ارجع إلى الاختبار.");
    return;
  }

  const word = state.data.words.find((w) => w.id === quiz.queue[0]);
  if (!word) {
    addEl("h2", "", quiz.rated.size ? "أحسنت! انتهت المراجعة 🎉" : "لا توجد كلمات للمراجعة اليوم");
    if (quiz.rated.size) addEl("p", "helper-text", `راجعت ${quiz.rated.size} كلمة.`);
    addEl("p", "helper-text", "التدريب الإضافي لا يغيّر مواعيد المراجعة.");
    addButtons([["تدريب إضافي", "btn-primary", () => startQuiz(true)]]);
    return;
  }

  addEl("p", "helper-text", `المتبقي: ${quiz.queue.length}`);
  const term = addEl("div", "quiz-word", quiz.revealed ? formatGermanTerm(word) : word.de);
  term.lang = "de";

  if (!quiz.revealed) {
    const reveal = (article) => {
      quiz.pickedArticle = article;
      quiz.revealed = true;
      renderQuiz();
    };
    if (word.article) {
      addEl("p", "helper-text", "فكّر في المعنى، ثم اختر الأداة:");
      addButtons(["der", "die", "das"].map((a) => [a, "btn-secondary", () => reveal(a)]));
    } else {
      addEl("p", "helper-text", "ما معنى هذه الكلمة؟");
      addButtons([["أظهر الجواب", "btn-primary", () => reveal("")]]);
    }
    return;
  }

  if (word.article) {
    const ok = quiz.pickedArticle === word.article;
    addEl("p", ok ? "inline-feedback" : "inline-error", ok ? "الأداة صحيحة ✓" : `الأداة خاطئة، الصحيح: ${word.article}`);
  }
  addEl("div", "quiz-answer", word.ar);
  const sentence = word.sentences?.[0];
  if (sentence) {
    const line = addEl("p", "helper-text", sentence.de);
    line.dir = "ltr";
  }
  addButtons([
    ["صعب", "btn-danger-outline", () => rateWord(word, "hard")],
    ["جيد", "btn-secondary", () => rateWord(word, "good")],
    ["سهل", "btn-primary", () => rateWord(word, "easy")],
  ]);
}

/* ---------- Report AI content ---------- */

// Opens a pre-filled email to the developer. Never includes the API key.
const REPORT_EMAIL = "ahsny1@gmail.com";

async function sendReport(word, content, model) {
  const ok = window.confirm(
    "سيُفتح تطبيق الإيميل برسالة فيها الكلمة والمحتوى واسم النموذج. اضغط «إرسال» هناك ليصل البلاغ. هل تريد المتابعة؟"
  );
  if (!ok) return false;
  const body = `word: ${word}\nmodel: ${model}\n\n${String(content).slice(0, 600)}`;
  window.location.href =
    `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent("WortDar report")}&body=${encodeURIComponent(body)}`;
  showToast(`أكمل الإرسال من تطبيق الإيميل (${REPORT_EMAIL})`);
  return true;
}

async function reportSentences(wordId) {
  const word = state.data.words.find((w) => w.id === wordId);
  if (!word) return;
  const content = word.sentences.map((s) => `${s.de} | ${s.ar}`).join("\n");
  if (!(await sendReport(formatGermanTerm(word), content, word.sentencesModel || ""))) return;
  word.sentences = [];
  word.sentencesModel = "";
  saveData();
  renderWords();
}

async function reportSuggestion() {
  const sent = await sendReport(
    els.suggestDeInput.value,
    els.suggestArInput.value,
    els.suggestionModel.textContent
  );
  if (sent) handleCancelSuggestion();
}

/* ---------- PWA Registration & Install ---------- */

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Non-fatal in environments without SW support
    });
  });
}

function setupInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    els.installBtn.hidden = false;
  });

  els.installBtn.addEventListener("click", async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    els.installBtn.hidden = true;
  });

  window.addEventListener("appinstalled", () => {
    state.deferredInstallPrompt = null;
    els.installBtn.hidden = true;
    showToast("تم تثبيت التطبيق");
  });
}

/* ---------- Init ---------- */

function init() {
  els.navButtons.forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  els.apiStatusPill.addEventListener("click", () => {
    if (!state.apiKey) switchView("settings");
  });
  els.apiStatusPill.addEventListener("keydown", (e) => {
    if (!state.apiKey && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      switchView("settings");
    }
  });

  els.wordForm.addEventListener("submit", handleWordSubmit);
  els.cancelEditBtn.addEventListener("click", resetForm);
  els.confirmSuggestBtn.addEventListener("click", handleConfirmSuggestion);
  els.cancelSuggestBtn.addEventListener("click", handleCancelSuggestion);

  els.settingsForm.addEventListener("submit", handleSettingsSubmit);
  els.toggleKeyBtn.addEventListener("click", handleToggleKey);
  els.clearKeyBtn.addEventListener("click", handleClearKey);

  document.getElementById("reportSuggestBtn").addEventListener("click", reportSuggestion);
  els.exportBtn.addEventListener("click", handleExport);
  els.importMergeBtn.addEventListener("click", () => chooseImportFile("merge"));
  els.importReplaceBtn.addEventListener("click", () => chooseImportFile("replace"));
  els.importFile.addEventListener("change", handleImportFile);

  document.querySelectorAll('input[name="level"]').forEach((radio) => {
    radio.checked = radio.value === state.level;
    radio.addEventListener("change", () => setLevel(radio.value));
  });
  setLevel(state.level);

  els.apiKeyInput.value = state.apiKey;
  renderWords();
  registerServiceWorker();
  setupInstallPrompt();
}

init();
