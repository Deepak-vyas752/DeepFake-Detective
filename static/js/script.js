(() => {
  "use strict";

  const MAX_BYTES = 10 * 1024 * 1024;
  const ALLOWED_EXTENSIONS = [".jpg", ".jpeg", ".png"];
  const ALLOWED_TYPES = new Set(["image/jpeg", "image/png"]);
  const LENS_SIZE = 150;
  const MAX_LOG = 8;

  const $ = (id) => document.getElementById(id);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
  const scrollBehavior = reduceMotion ? "auto" : "smooth";

  const el = {
    menuToggle: $("menu-toggle"), siteNav: $("site-nav"), themeToggle: $("theme-toggle"),
    modelStatus: $("model-status"), modelStatusText: $("model-status-text"),
    stage: $("stage"), dropzone: $("dropzone"), fileInput: $("file-input"), browseButton: $("browse-button"),
    viewer: $("viewer"), frame: $("frame"), image: $("viewer-image"), lens: $("lens"), stamp: $("stamp"),
    captionText: $("caption-text"), fileMeta: $("file-meta"),
    toolbar: $("toolbar"), lensToggle: $("lens-toggle"), zoomRange: $("zoom-range"), zoomOutput: $("zoom-output"),
    replaceButton: $("replace-button"), removeButton: $("remove-button"), clientError: $("client-error"),
    analyzeButton: $("analyze-button"), srResult: $("sr-result"),
    finding: $("finding"), panel: $("panel"), panelLoading: $("panel-loading"), panelResult: $("panel-result"),
    resultMessage: $("result-message"), resultLabel: $("result-label"), confNum: $("conf-num"),
    splitReal: $("split-real"), splitAi: $("split-ai"), pctReal: $("pct-real"), pctAi: $("pct-ai"),
    resultTime: $("result-time"), resultModel: $("result-model"),
    resultExplanation: $("result-explanation"), resultDisclaimer: $("result-disclaimer"),
    anotherButton: $("another-button"),
    log: $("log"), logList: $("log-list"),
  };

  let current = null; // { file, url, name, result }
  let history = [];
  let analyzing = false;
  let lensOn = !coarsePointer;
  let zoom = Number(el.zoomRange.value) || 3;

  /* ---------- helpers ---------- */
  function extensionOf(name) {
    const i = name.lastIndexOf(".");
    return i === -1 ? "" : name.slice(i).toLowerCase();
  }

  function validateFile(file) {
    if (!file) return "No image was selected.";
    if (!ALLOWED_EXTENSIONS.includes(extensionOf(file.name))) return "Only JPG, JPEG, and PNG images are supported.";
    if (file.type && !ALLOWED_TYPES.has(file.type)) return "Only JPG, JPEG, and PNG images are supported.";
    if (file.size <= 0) return "The selected file is empty.";
    if (file.size > MAX_BYTES) return "The image is larger than 10 MB.";
    return "";
  }

  function formatBytes(n) {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function showError(message) {
    el.clientError.hidden = !message;
    el.clientError.textContent = message || "";
  }

  function updateMeta() {
    if (!current) { el.fileMeta.textContent = ""; return; }
    const dims = el.image.naturalWidth ? `${el.image.naturalWidth} × ${el.image.naturalHeight} px` : "";
    const type = (current.file.type || extensionOf(current.name).slice(1)).replace("image/", "").toUpperCase();
    el.fileMeta.textContent = [dims, type, formatBytes(current.file.size)].filter(Boolean).join(" · ");
  }

  function setPanel(state) {
    el.finding.dataset.open = state === "loading" || state === "result" ? "true" : "false";
    el.panelLoading.hidden = state !== "loading";
    el.panelResult.hidden = state !== "result";
    el.analyzeButton.hidden = state === "idle" || state === "result";
    el.analyzeButton.disabled = state === "loading";
    el.analyzeButton.textContent = state === "loading" ? "Looking closely…" : "Analyze this photo";
    if (state !== "result") el.panel.classList.remove("is-real", "is-ai");
    el.captionText.textContent = current ? current.name : "Nothing on the desk yet";
  }

  function releaseIfUnsaved(entry) {
    if (entry && !entry.result) URL.revokeObjectURL(entry.url);
  }

  function renderStage() {
    const has = Boolean(current);
    el.stage.dataset.state = has ? "ready" : "empty";
    if (!has) el.fileMeta.textContent = "";
    el.viewer.hidden = !has;
    el.toolbar.hidden = !has;
    hideLens();
  }

  function clearStamp() {
    el.stamp.hidden = true;
    el.stamp.classList.remove("is-real", "is-ai");
    el.stamp.textContent = "";
  }

  /* ---------- selecting / clearing ---------- */
  function showImage(entry) {
    current = entry;
    el.image.onload = () => { if (current === entry) updateMeta(); };
    el.image.alt = `Photo to analyze: ${entry.name}`;
    el.image.src = entry.url;
    el.captionText.textContent = entry.name;
    updateMeta();
    renderStage();
  }

  function selectFile(file) {
    const message = validateFile(file);
    if (message) { showError(message); return; }
    showError("");
    releaseIfUnsaved(current);
    clearStamp();
    showImage({ file, url: URL.createObjectURL(file), name: file.name, result: null });
    setPanel("ready");
    renderLog();
  }

  function clearCurrent() {
    releaseIfUnsaved(current);
    current = null;
    el.fileInput.value = "";
    el.image.removeAttribute("src");
    clearStamp();
    el.frame.classList.remove("is-scanning");
    showError("");
    renderStage();
    setPanel("idle");
    renderLog();
  }

  function openFilePicker() { el.fileInput.click(); }

  /* ---------- magnifier ---------- */
  function updateLensClass() {
    el.frame.classList.toggle("lens-on", lensOn && !analyzing);
  }

  function hideLens() { el.lens.hidden = true; }

  function moveLens(event) {
    if (!lensOn || analyzing || !current) { hideLens(); return; }
    const r = el.image.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = Math.max(0, Math.min(r.width, event.clientX - r.left));
    const y = Math.max(0, Math.min(r.height, event.clientY - r.top));
    el.lens.hidden = false;
    el.lens.style.transform = `translate(${x - LENS_SIZE / 2}px, ${y - LENS_SIZE / 2}px)`;
    el.lens.style.backgroundImage = `url("${current.url}")`;
    el.lens.style.backgroundSize = `${r.width * zoom}px ${r.height * zoom}px`;
    el.lens.style.backgroundPosition = `${LENS_SIZE / 2 - x * zoom}px ${LENS_SIZE / 2 - y * zoom}px`;
  }

  el.frame.addEventListener("pointermove", moveLens);
  el.frame.addEventListener("pointerdown", moveLens);
  el.frame.addEventListener("pointerleave", hideLens);

  el.lensToggle.addEventListener("click", () => {
    lensOn = !lensOn;
    el.lensToggle.setAttribute("aria-pressed", String(lensOn));
    if (!lensOn) hideLens();
    updateLensClass();
  });
  el.zoomRange.addEventListener("input", () => {
    zoom = Number(el.zoomRange.value);
    el.zoomOutput.textContent = `${zoom}×`;
  });
  el.lensToggle.setAttribute("aria-pressed", String(lensOn));
  updateLensClass();

  /* ---------- results ---------- */
  function countUp(node, to) {
    if (reduceMotion) { node.textContent = to.toFixed(1); return; }
    const start = performance.now();
    const duration = 900;
    const step = (now) => {
      const p = Math.min(1, (now - start) / duration);
      node.textContent = (to * (1 - Math.pow(1 - p, 3))).toFixed(1);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function parseResult(data) {
    const confidence = Number(data.confidence);
    const seconds = Number(data.processing_time);
    if (!data.result_label || !Number.isFinite(confidence)) return null;
    const clamped = Math.max(0, Math.min(confidence, 100));
    const kind = data.prediction === "Real" ? "real" : data.prediction === "AI-Generated" ? "ai" : "";
    return {
      kind, label: data.result_label, confidence: clamped,
      seconds: Number.isFinite(seconds) ? seconds : null,
      model: data.model_id || "Organika/sdxl-detector",
      message: data.message || "Model prediction",
      explanation: data.explanation || "",
      disclaimer: data.disclaimer || "This is a probabilistic model score, not proof of authenticity.",
    };
  }

  function renderResult(result, animate) {
    el.panel.classList.remove("is-real", "is-ai");
    if (result.kind) el.panel.classList.add(`is-${result.kind}`);

    el.resultMessage.textContent = result.message;
    el.resultLabel.textContent = result.label;
    el.resultTime.textContent = result.seconds === null ? "Unavailable" : `${result.seconds.toFixed(2)} seconds`;
    el.resultModel.textContent = result.model;
    el.resultExplanation.textContent = result.explanation;
    el.resultDisclaimer.textContent = result.disclaimer;

    const realPct = result.kind === "real" ? result.confidence : result.kind === "ai" ? 100 - result.confidence : null;
    const aiPct = realPct === null ? null : 100 - realPct;
    el.pctReal.textContent = realPct === null ? "–" : `${realPct.toFixed(1)}%`;
    el.pctAi.textContent = aiPct === null ? "–" : `${aiPct.toFixed(1)}%`;

    el.splitReal.style.width = "0%";
    el.splitAi.style.width = "0%";
    const applyBars = () => {
      if (realPct === null) {
        el.splitReal.style.width = `${result.confidence}%`;
        return;
      }
      el.splitReal.style.width = `${realPct}%`;
      el.splitAi.style.width = `${aiPct}%`;
    };
    if (animate && !reduceMotion) requestAnimationFrame(() => requestAnimationFrame(applyBars));
    else applyBars();

    if (animate) countUp(el.confNum, result.confidence);
    else el.confNum.textContent = result.confidence.toFixed(1);

    el.stamp.hidden = true;
    el.stamp.classList.remove("is-real", "is-ai");
    void el.stamp.offsetWidth; // restart the stamp animation
    el.stamp.textContent = result.label;
    if (result.kind) el.stamp.classList.add(`is-${result.kind}`);
    el.stamp.hidden = false;

    el.srResult.textContent = `${result.label}. ${result.confidence.toFixed(1)} percent confidence.`;
    setPanel("result");
  }

  /* ---------- case log ---------- */
  function renderLog() {
    el.log.hidden = history.length === 0;
    el.logList.textContent = "";
    history.forEach((entry) => {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "log-item" + (entry === current ? " is-current" : "");
      button.setAttribute("aria-label", `View ${entry.name}: ${entry.result.label}`);

      const thumb = document.createElement("img");
      thumb.src = entry.url;
      thumb.alt = "";

      const meta = document.createElement("span");
      meta.className = "meta";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = entry.name;
      const verdict = document.createElement("span");
      verdict.className = "verdict-line" + (entry.result.kind ? ` is-${entry.result.kind}` : "");
      verdict.textContent = `${entry.result.kind === "real" ? "Real" : entry.result.kind === "ai" ? "AI" : "Result"} · ${entry.result.confidence.toFixed(0)}%`;
      meta.append(name, verdict);

      button.append(thumb, meta);
      button.addEventListener("click", () => openEntry(entry));
      li.append(button);
      el.logList.append(li);
    });
  }

  function openEntry(entry) {
    if (analyzing || entry === current) return;
    releaseIfUnsaved(current);
    showError("");
    showImage(entry);
    renderResult(entry.result, false);
    renderLog();
    $("desk").scrollIntoView({ behavior: scrollBehavior, block: "start" });
  }

  function addToLog(entry) {
    history.unshift(entry);
    while (history.length > MAX_LOG) {
      const old = history.pop();
      if (old !== current) URL.revokeObjectURL(old.url);
    }
    renderLog();
  }

  /* ---------- backend ---------- */
  async function checkHealth() {
    const setStatus = (cls, text) => {
      el.modelStatus.classList.remove("is-ready", "is-error");
      if (cls) el.modelStatus.classList.add(cls);
      el.modelStatusText.textContent = text;
      el.modelStatus.title = text;
    };
    try {
      const response = await fetch("/api/health");
      const data = await response.json();
      if (data.model_loaded) setStatus("is-ready", `Model ready on ${data.device || "cpu"}.`);
      else setStatus("is-error", "Model is not loaded yet. Analysis will try to load it.");
    } catch (_error) {
      setStatus("is-error", "Backend status is unavailable.");
    }
  }

  function endScan() {
    analyzing = false;
    el.frame.classList.remove("is-scanning");
    updateLensClass();
  }

  async function submitImage() {
    if (!current || analyzing) return;
    const entry = current;
    const message = validateFile(entry.file);
    if (message) { showError(message); return; }

    analyzing = true;
    showError("");
    hideLens();
    clearStamp();
    el.frame.classList.add("is-scanning");
    updateLensClass();
    setPanel("loading");

    const body = new FormData();
    body.append("image", entry.file, entry.file.name);

    try {
      const response = await fetch("/api/detect", { method: "POST", body });
      let data = null;
      try {
        data = await response.json();
      } catch (_error) {
        endScan(); setPanel("ready");
        showError("The server returned an unreadable response.");
        return;
      }
      if (!response.ok || !data.success) {
        endScan(); setPanel("ready");
        showError((data && (data.message || data.error)) || "The server could not analyze this image.");
        return;
      }
      const result = parseResult(data);
      if (!result) {
        endScan(); setPanel("ready");
        showError("The server returned an incomplete analysis.");
        return;
      }
      endScan();
      entry.result = result;
      addToLog(entry);
      renderResult(result, true);
      setTimeout(() => el.finding.scrollIntoView({ behavior: scrollBehavior, block: "nearest" }), 120);
    } catch (_error) {
      endScan(); setPanel("ready");
      showError("The server could not be reached. Make sure the Flask app is running.");
    }
  }

  /* ---------- events: upload ---------- */
  el.browseButton.addEventListener("click", (event) => { event.stopPropagation(); openFilePicker(); });
  el.replaceButton.addEventListener("click", openFilePicker);
  el.removeButton.addEventListener("click", clearCurrent);
  el.dropzone.addEventListener("click", openFilePicker);
  el.dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openFilePicker(); }
  });
  el.fileInput.addEventListener("change", () => {
    const file = el.fileInput.files && el.fileInput.files[0];
    if (file) selectFile(file);
    el.fileInput.value = "";
  });
  el.analyzeButton.addEventListener("click", submitImage);
  el.anotherButton.addEventListener("click", () => {
    clearCurrent();
    $("desk").scrollIntoView({ behavior: scrollBehavior, block: "start" });
    el.dropzone.focus({ preventScroll: true });
  });

  // drag and drop anywhere on the page
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth += 1; el.stage.classList.add("is-dragover");
  });
  window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) el.stage.classList.remove("is-dragover");
  });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; el.stage.classList.remove("is-dragover");
    if (analyzing) return;
    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;
    if (files.length > 1) { showError("Upload one image at a time."); return; }
    selectFile(files[0]);
    $("desk").scrollIntoView({ behavior: scrollBehavior, block: "nearest" });
  });

  // paste an image from the clipboard
  document.addEventListener("paste", (e) => {
    if (analyzing || !e.clipboardData) return;
    const file = Array.from(e.clipboardData.files || []).find((f) => f.type.startsWith("image/"));
    if (file) { e.preventDefault(); selectFile(file); }
  });

  /* ---------- events: chrome ---------- */
  el.menuToggle.addEventListener("click", () => {
    const open = el.siteNav.classList.toggle("is-open");
    el.menuToggle.setAttribute("aria-expanded", String(open));
  });
  el.siteNav.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
    el.siteNav.classList.remove("is-open");
    el.menuToggle.setAttribute("aria-expanded", "false");
  }));

  const root = document.documentElement;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const syncThemeColor = () => { if (themeMeta) themeMeta.content = root.dataset.theme === "dark" ? "#141a16" : "#e7ece4"; };
  syncThemeColor();
  el.themeToggle.setAttribute("aria-pressed", String(root.dataset.theme === "dark"));
  el.themeToggle.addEventListener("click", () => {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    el.themeToggle.setAttribute("aria-pressed", String(next === "dark"));
    syncThemeColor();
    try { localStorage.setItem("dfd-theme", next); } catch (_e) { /* storage unavailable */ }
  });

  /* ---------- init ---------- */
  setPanel("idle");
  renderStage();
  checkHealth();
})();
