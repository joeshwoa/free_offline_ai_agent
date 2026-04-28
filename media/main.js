const vscode = acquireVsCodeApi();
const persisted = vscode.getState?.() || {};

let state = {
  chatId: "",
  interactionMode: "code",
  status: { model: "", online: false, supportsVision: false },
  threads: [],
  models: { installed: [], recommended: [], all: [] },
  modelsDir: "",
  pendingEdits: [],
  recentModels: Array.isArray(persisted.recentModels) ? persisted.recentModels : []
};

function saveState() {
  vscode.setState?.({ recentModels: state.recentModels });
}

function looksLikeProtocol(content) {
  const t = String(content || "").trim();
  if (!t) return false;
  if (t.includes("Invalid JSON. Output ONLY") || t === "Invalid JSON.") return true;
  if (t.startsWith("```json") && t.includes('"type"') && (t.includes('"tool"') || t.includes('"final"'))) return true;
  if (t.startsWith("{") && t.includes('"type"') && (t.includes('"tool"') || t.includes('"final"'))) return true;
  return false;
}

window.addEventListener("load", () => {
  const chatArea = document.getElementById("chat-area");
  const timeline = document.getElementById("timeline");
  const activityEl = document.getElementById("activity");

  const statusDot = document.getElementById("status-dot");
  const statusModel = document.getElementById("status-model");

  const chatPill = document.getElementById("chat-pill");
  const chatTitle = document.getElementById("chat-title");
  const chatPopover = document.getElementById("chat-popover");

  const plusBtn = document.getElementById("plus-btn");
  const plusPopover = document.getElementById("plus-popover");

  const modelPill = document.getElementById("model-pill");
  const modelPillLabel = document.getElementById("model-pill-label");
  const modelPopover = document.getElementById("model-popover");

  const modePill = document.getElementById("mode-pill");
  const modePillLabel = document.getElementById("mode-pill-label");
  const modePopover = document.getElementById("mode-popover");

  const input = document.getElementById("chat-input");
  const sendBtn = document.getElementById("send-btn");

  const newChatBtn = document.getElementById("new-chat-btn");
  const deleteChatBtn = document.getElementById("delete-chat-btn");
  const settingsBtn = document.getElementById("settings-btn");

  const pendingBar = document.getElementById("pending-bar");
  const pendingSummary = document.getElementById("pending-summary");
  const pendingList = document.getElementById("pending-list");
  const acceptAllBtn = document.getElementById("accept-all-btn");
  const rejectAllBtn = document.getElementById("reject-all-btn");

  const fileInput = document.getElementById("file-input");
  const imageInput = document.getElementById("image-input");
  const attachmentStrip = document.getElementById("attachment-strip");

  let currentImages = [];
  let isRunning = false;

  let activities = [];
  const activityById = new Map();
  const THOUGHT_MIN_MS = 2000;

  function formatDuration(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}m ${rem}s`;
  }

  function renderActivity() {
    if (!activityEl) return;
    if (!activities.length) {
      activityEl.classList.add("hidden");
      activityEl.innerHTML = "";
      return;
    }

    activityEl.classList.remove("hidden");
    const last = activities.slice(-30);

    activityEl.innerHTML = last.map(a => {
      const right = a.done
        ? `for ${escapeHtml(formatDuration(a.durationMs || 0))}  ›`
        : `…`;

      const cls = a.done ? (a.ok ? "done ok" : "done bad") : "running";
      const clickable = a.meta && a.meta.path ? "clickable" : "";
      return `
        <div class="activity-item ${cls} ${clickable}" data-activity-id="${escapeHtml(a.id)}">
          <div class="activity-left">
            <span class="activity-dot"></span>
            <span class="activity-label">${escapeHtml(a.label || "")}</span>
          </div>
          <div class="activity-right">${escapeHtml(right)}</div>
        </div>
      `;
    }).join("");

    activityEl.querySelectorAll(".activity-item.clickable").forEach(row => {
      row.addEventListener("click", () => {
        const id = row.getAttribute("data-activity-id");
        const item = id ? activityById.get(id) : null;
        const p = item?.meta?.path;
        if (p) vscode.postMessage({ type: "onOpenFile", value: { path: p } });
      });
    });

    // keep pinned to bottom like Windsurf
    activityEl.scrollTop = activityEl.scrollHeight;
  }

  function updateSendButton() {
    if (isRunning) {
      sendBtn.classList.add("stop");
      sendBtn.title = "Stop";
      sendBtn.innerHTML = '<span class="codicon codicon-debug-stop"></span>';
    } else {
      sendBtn.classList.remove("stop");
      sendBtn.title = "Send";
      sendBtn.innerHTML = '<span class="codicon codicon-send"></span>';
    }
  }

  const modelTooltip = document.createElement("div");
  modelTooltip.id = "model-tooltip";
  modelTooltip.className = "tooltip hidden";
  document.body.appendChild(modelTooltip);

  function showModelTooltip(anchorEl, html) {
    modelTooltip.innerHTML = html;
    modelTooltip.classList.remove("hidden");
    void modelTooltip.offsetWidth;
    const margin = 10;
    const rect = anchorEl.getBoundingClientRect();
    const w = modelTooltip.offsetWidth || 320;
    const h = modelTooltip.offsetHeight || 160;
    const left = Math.min(window.innerWidth - w - margin, rect.left);
    const top = Math.min(window.innerHeight - h - margin, rect.bottom + 8);
    modelTooltip.style.left = `${Math.max(margin, left)}px`;
    modelTooltip.style.top = `${Math.max(margin, top)}px`;
  }

  function hideModelTooltip() {
    modelTooltip.classList.add("hidden");
  }

  function setTimeline(text) {
    if (timeline) timeline.textContent = text || "";
  }

  function escapeHtml(s) {
    return String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function closeAllPopovers() {
    [chatPopover, plusPopover, modelPopover, modePopover].forEach(p => p.classList.add("hidden"));
    hideModelTooltip();
  }

  function anchorPopover(anchorEl, popoverEl, minWidth = 280) {
    const margin = 10;
    const rect = anchorEl.getBoundingClientRect();

    popoverEl.style.position = "fixed";
    popoverEl.style.minWidth = `${minWidth}px`;

    const popW = popoverEl.offsetWidth || minWidth;
    const popH = popoverEl.offsetHeight || 320;

    const left = Math.min(
      window.innerWidth - popW - margin,
      Math.max(margin, rect.left)
    );

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openAbove = (spaceBelow < Math.min(260, popH)) && (spaceAbove > spaceBelow);

    const top = openAbove
      ? Math.max(margin, rect.top - popH - 8)
      : Math.min(window.innerHeight - popH - margin, rect.bottom + 8);

    popoverEl.style.left = `${left}px`;
    popoverEl.style.top = `${top}px`;
  }

  function togglePopover(anchorEl, popoverEl, renderFn) {
    const wasOpen = !popoverEl.classList.contains("hidden");
    closeAllPopovers();
    if (wasOpen) return;

    renderFn?.();
    popoverEl.classList.remove("hidden");
    requestAnimationFrame(() => anchorPopover(anchorEl, popoverEl));
  }

  // --- events ---
  vscode.postMessage({ type: "ready" });

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (
      chatPopover.contains(t) || chatPill.contains(t) ||
      plusPopover.contains(t) || plusBtn.contains(t) ||
      modelPopover.contains(t) || modelPill.contains(t) ||
      modePopover.contains(t) || modePill.contains(t)
    ) return;
    closeAllPopovers();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllPopovers();
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      send();
    }
  });

  // Critical: if user focuses input, close popovers so they don't cover typing
  input.addEventListener("focus", () => closeAllPopovers());

  window.addEventListener("resize", () => closeAllPopovers());
  chatArea.addEventListener("scroll", () => hideModelTooltip());

  sendBtn.addEventListener("click", () => {
    if (isRunning) {
      vscode.postMessage({ type: "onStop" });
      return;
    }
    send();
  });

  newChatBtn.addEventListener("click", () => vscode.postMessage({ type: "onNewChat" }));
  deleteChatBtn.addEventListener("click", () => state.chatId && vscode.postMessage({ type: "onDeleteChat", value: state.chatId }));
  settingsBtn.addEventListener("click", () => vscode.postMessage({ type: "onOpenSettings" }));

  chatPill.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover(chatPill, chatPopover, renderChatPopover);
  });

  plusBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover(plusBtn, plusPopover, renderPlusPopover);
  });

  modelPill.addEventListener("click", (e) => {
    e.stopPropagation();
    vscode.postMessage({ type: "onRequestModels" });
    togglePopover(modelPill, modelPopover, renderModelPopover);
    requestAnimationFrame(() => modelPopover.querySelector("input[data-role='model-search']")?.focus?.());
  });

  modePill.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover(modePill, modePopover, renderModePopover);
  });

  acceptAllBtn.addEventListener("click", () => vscode.postMessage({ type: "onAcceptAllEdits" }));
  rejectAllBtn.addEventListener("click", () => vscode.postMessage({ type: "onRejectAllEdits" }));

  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      if (file.size < 15000) {
        const text = await file.text();
        input.value += `\n\n[File: ${file.name}]\n\`\`\`\n${text}\n\`\`\`\n`;
      } else {
        input.value += `\n[File: ${file.name}] (Too large to embed)`;
      }
    } else {
      if (!state.status.supportsVision) {
        setTimeline("Selected model does not support images.");
      } else {
        const b64 = await fileToBase64(file);
        addImageAttachment(file.name, b64);
      }
    }

    fileInput.value = "";
  });

  imageInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!state.status.supportsVision) {
      setTimeline("Selected model does not support images.");
      imageInput.value = "";
      return;
    }
    const b64 = await fileToBase64(file);
    addImageAttachment(file.name, b64);
    imageInput.value = "";
  });

  async function fileToBase64(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function addImageAttachment(name, b64) {
    currentImages.push(b64);
    attachmentStrip.classList.remove("hidden");
    const chip = document.createElement("div");
    chip.className = "attachment";
    chip.innerHTML = `
      <span class="codicon codicon-device-camera"></span>
      <span class="attachment-name">${escapeHtml(name)}</span>
      <button class="attachment-x" title="Remove">
        <span class="codicon codicon-close"></span>
      </button>
    `;
    chip.querySelector(".attachment-x").addEventListener("click", () => {
      const idx = Array.from(attachmentStrip.children).indexOf(chip);
      if (idx >= 0) currentImages.splice(idx, 1);
      chip.remove();
      if (currentImages.length === 0) attachmentStrip.classList.add("hidden");
    });
    attachmentStrip.appendChild(chip);
  }

  function clearAttachments() {
    currentImages = [];
    attachmentStrip.innerHTML = "";
    attachmentStrip.classList.add("hidden");
  }

  function send() {
    const text = (input.value || "").trim();
    if (!text && currentImages.length === 0) return;

    if (!state.chatId) {
      setTimeline("No chat selected. Create a new chat first.");
      return;
    }

    closeAllPopovers();

    vscode.postMessage({
      type: "onChat",
      value: { chatId: state.chatId, text, images: currentImages }
    });

    input.value = "";
    clearAttachments();
  }

  function renderHeader() {
    statusDot.classList.toggle("online", !!state.status.online);
    statusDot.classList.toggle("offline", !state.status.online);
    statusModel.textContent = !state.status.online
      ? "Offline"
      : (state.status.model ? state.status.model : "Online (no model)");
  }

  function renderChatPopover() {
    const threads = state.threads || [];
    chatPopover.innerHTML = `
      <div class="popover-title">Chats</div>
      <div class="popover-scroll">
        <div class="popover-list">
          ${threads.map(t => `
            <button class="row ${t.id === state.chatId ? "active" : ""}" data-chat="${escapeHtml(t.id)}">
              <span class="row-left">
                <span class="codicon codicon-comment"></span>
                <span class="row-title">${escapeHtml(t.title || "Untitled")}</span>
              </span>
            </button>
          `).join("")}
        </div>
      </div>
    `;

    chatPopover.querySelectorAll("button.row[data-chat]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-chat");
        closeAllPopovers();
        vscode.postMessage({ type: "onSelectChat", value: id });
      });
    });
  }

  function renderPlusPopover() {
    const imageDisabled = !state.status.supportsVision;
    plusPopover.innerHTML = `
      <div class="popover-title">Add</div>
      <div class="popover-list">
        <button class="row" id="plus-upload-file">
          <span class="row-left">
            <span class="codicon codicon-file"></span>
            <span class="row-title">Upload file</span>
          </span>
        </button>
        <button class="row ${imageDisabled ? "disabled" : ""}" id="plus-upload-image" ${imageDisabled ? "disabled" : ""}>
          <span class="row-left">
            <span class="codicon codicon-device-camera"></span>
            <span class="row-title">Upload image</span>
          </span>
          <span class="row-right">${imageDisabled ? "Not supported" : ""}</span>
        </button>
      </div>
      <div class="popover-hint">⌘⏎ / Ctrl⏎ to send • ESC to close</div>
    `;

    plusPopover.querySelector("#plus-upload-file").addEventListener("click", () => {
      closeAllPopovers();
      fileInput.accept = "*/*";
      fileInput.click();
    });

    plusPopover.querySelector("#plus-upload-image").addEventListener("click", () => {
      if (!state.status.supportsVision) return;
      closeAllPopovers();
      imageInput.click();
    });
  }

  function getModelSpecById(id) {
    const all = state.models?.all || [];
    return all.find(m => m.id === id);
  }

  function codingStrength(spec) {
    if (!spec) return "Unknown";
    const id = String(spec.id || "");
    const size = String(spec.sizeLabel || "");
    const n = parseFloat(size.replace(/[^0-9.]/g, "")) || 0;
    if (id.includes("coder") || id.includes("starcoder")) {
      if (n >= 14) return "Very high";
      if (n >= 7) return "High";
      if (n >= 3) return "Medium";
      return "Low";
    }
    if (id.includes("deepseek")) {
      if (n >= 7) return "High";
      return "Medium";
    }
    if (id.includes("llama")) {
      if (n >= 8) return "Medium";
    }
    return "Medium";
  }

  function modelRowHtml(modelId, meta, installedSet) {
    const spec = meta || getModelSpecById(modelId);
    const isInstalled = installedSet.has(modelId);
    const isSelected = state.status.model === modelId;

    const right = isInstalled
      ? `<span class="badge ok"><span class="codicon codicon-check"></span> Installed</span>`
      : (spec
        ? `${Number(spec.diskGB).toFixed(1)}GB • ${spec.recommendRam}GB RAM${spec.supportsVision ? " • Vision" : ""}`
        : "");

    return `
      <button class="row ${isSelected ? "active" : ""}" data-model="${escapeHtml(modelId)}" data-has-spec="${spec ? "1" : "0"}">
        <span class="row-left">
          <span class="codicon codicon-symbol-class"></span>
          <span class="row-title">${escapeHtml(modelId)}</span>
        </span>
        <span class="row-right">${right}</span>
      </button>
    `;
  }

  function renderModelPopover() {
    const installed = state.models?.installed || [];
    const recommended = state.models?.recommended || [];
    const all = state.models?.all || [];
    const installedSet = new Set(installed);

    const recent = (state.recentModels || [])
      .filter(m => m && (installedSet.has(m) || all.some(x => x.id === m)));

    modelPopover.innerHTML = `
      <div class="popover-title">Models</div>

      <div class="search sticky">
        <span class="codicon codicon-search"></span>
        <input data-role="model-search" placeholder="Search all models" />
      </div>

      <div class="popover-scroll">
        ${recent.length ? `
          <div class="section-title">Recently used</div>
          <div class="popover-list">
            ${recent.map(id => modelRowHtml(id, null, installedSet)).join("")}
          </div>
        ` : ""}

        <div class="section-title">Installed</div>
        <div class="popover-list">
          ${installed.length
            ? installed.map(id => modelRowHtml(id, null, installedSet)).join("")
            : `<div class="popover-hint">No installed models detected.</div>`}
        </div>

        ${recommended.length ? `
          <div class="section-title">Recommended</div>
          <div class="popover-list">
            ${recommended.map(m => modelRowHtml(m.id, m, installedSet)).join("")}
          </div>
        ` : ""}

        <div class="section-title">All</div>
        <div class="popover-list">
          ${all.map(m => modelRowHtml(m.id, m, installedSet)).join("")}
          <button class="row" id="custom-model">
            <span class="row-left">
              <span class="codicon codicon-edit"></span>
              <span class="row-title">Custom…</span>
            </span>
            <span class="row-right">Enter any Ollama tag</span>
          </button>
        </div>

        <div class="section-title">Manage</div>
        <div class="popover-list">
          <button class="row" id="models-dir">
            <span class="row-left">
              <span class="codicon codicon-folder"></span>
              <span class="row-title">Models folder</span>
            </span>
            <span class="row-right">${escapeHtml(state.modelsDir || "Default")}</span>
          </button>
          <button class="row" id="delete-model">
            <span class="row-left">
              <span class="codicon codicon-trash"></span>
              <span class="row-title">Delete installed model…</span>
            </span>
            <span class="row-right"></span>
          </button>
        </div>
      </div>
    `;

    function pickModel(model) {
      if (!model) return;
      state.recentModels = [model, ...state.recentModels.filter(m => m !== model)].slice(0, 6);
      saveState();
      vscode.postMessage({ type: "onSetModel", value: { model } });
    }

    modelPopover.querySelectorAll("button.row[data-model]").forEach(btn => {
      btn.addEventListener("click", () => {
        const model = btn.getAttribute("data-model");
        closeAllPopovers();
        pickModel(model);
      });

      btn.addEventListener("mouseenter", () => {
        const id = btn.getAttribute("data-model") || "";
        const spec = getModelSpecById(id);
        if (!spec) return;
        showModelTooltip(btn, `
          <div class="tooltip-title">${escapeHtml(spec.id)}</div>
          <div class="tooltip-grid">
            <div class="k">Type</div><div class="v">${spec.supportsVision ? "Vision + Text" : "Text"}</div>
            <div class="k">Family</div><div class="v">${escapeHtml(spec.family)}</div>
            <div class="k">Size</div><div class="v">${escapeHtml(spec.sizeLabel)} • ~${Number(spec.diskGB).toFixed(1)}GB</div>
            <div class="k">RAM</div><div class="v">${escapeHtml(String(spec.recommendRam))}GB recommended</div>
            <div class="k">Coding</div><div class="v">${escapeHtml(codingStrength(spec))}</div>
          </div>
          ${spec.description ? `<div class="tooltip-desc">${escapeHtml(spec.description)}</div>` : ""}
        `);
      });

      btn.addEventListener("mouseleave", () => hideModelTooltip());
    });

    modelPopover.querySelector("#custom-model").addEventListener("click", () => {
      closeAllPopovers();
      const value = prompt("Enter model tag (e.g. qwen2.5-coder:7b)");
      if (!value) return;
      pickModel(value.trim());
    });

    modelPopover.querySelector("#models-dir").addEventListener("click", () => {
      closeAllPopovers();
      vscode.postMessage({ type: "onSetModelsDir" });
    });

    modelPopover.querySelector("#delete-model").addEventListener("click", () => {
      closeAllPopovers();
      vscode.postMessage({ type: "onDeleteModelPicker" });
    });

    const search = modelPopover.querySelector("input[data-role='model-search']");
    search.addEventListener("input", () => {
      const q = (search.value || "").trim().toLowerCase();
      modelPopover.querySelectorAll("button.row[data-model]").forEach(btn => {
        const id = btn.getAttribute("data-model") || "";
        btn.style.display = id.toLowerCase().includes(q) ? "" : "none";
      });
    });
  }

  function renderModePopover() {
    const isCode = state.interactionMode === "code";
    modePopover.innerHTML = `
      <div class="popover-title">Mode</div>
      <div class="popover-list">
        <button class="row ${isCode ? "active" : ""}" data-mode="code">
          <span class="row-left">
            <span class="codicon codicon-code"></span>
            <span class="row-title">Code</span>
          </span>
          <span class="row-right">Reads + edits files</span>
        </button>
        <button class="row ${!isCode ? "active" : ""}" data-mode="ask">
          <span class="row-left">
            <span class="codicon codicon-question"></span>
            <span class="row-title">Ask</span>
          </span>
          <span class="row-right">Read-only</span>
        </button>
      </div>
    `;

    modePopover.querySelectorAll("button.row[data-mode]").forEach(btn => {
      btn.addEventListener("click", () => {
        const mode = btn.getAttribute("data-mode");
        closeAllPopovers();
        vscode.postMessage({ type: "onUpdateConfig", value: { key: "interactionMode", value: mode } });
      });
    });
  }

  function addMessage(role, content, images) {
    if (role === "assistant" && looksLikeProtocol(content)) {
      // Hide protocol in UI; show hint in timeline instead
      setTimeline("Protocol/tool output hidden (model failed to format a tool response). Try another model.");
      return;
    }

    const div = document.createElement("div");
    div.className = `message ${role}`;
    div.textContent = content ?? "";

    if (images && images.length) {
      images.forEach(b64 => {
        const img = document.createElement("img");
        img.src = `data:image/jpeg;base64,${b64}`;
        img.className = "chat-image";
        div.appendChild(img);
      });
    }

    chatArea.appendChild(div);
    chatArea.scrollTop = chatArea.scrollHeight;
  }

  function updateLastAssistant(text) {
    if (looksLikeProtocol(text)) {
      setTimeline("Protocol/tool output hidden (model failed to format a tool response). Try another model.");
      return;
    }
    const lasts = chatArea.querySelectorAll(".message.assistant");
    const last = lasts[lasts.length - 1];
    if (last) last.textContent = text || "";
  }

  function renderPending(edits) {
    state.pendingEdits = edits || [];

    if (!state.pendingEdits.length) {
      pendingBar.classList.add("hidden");
      pendingList.classList.add("hidden");
      pendingList.innerHTML = "";
      pendingSummary.textContent = "";
      return;
    }

    const fileSet = new Set();
    let added = 0, removed = 0;
    state.pendingEdits.forEach(e => {
      (e.files || []).forEach(f => fileSet.add(f));
      if (e.diff) {
        added += e.diff.added || 0;
        removed += e.diff.removed || 0;
      }
    });

    pendingSummary.textContent = `${fileSet.size} file${fileSet.size === 1 ? "" : "s"} +${added} -${removed}`;
    pendingBar.classList.remove("hidden");

    pendingList.classList.remove("hidden");
    pendingList.innerHTML = state.pendingEdits.map(e => {
      const title = e.title || (e.files && e.files[0]) || e.id;
      const delta = e.diff ? `+${e.diff.added || 0} -${e.diff.removed || 0}` : "";
      return `
        <div class="pending-item">
          <div class="pending-item-left">
            <div class="pending-item-title">${escapeHtml(title)}</div>
            <div class="pending-item-sub">${escapeHtml(delta)}</div>
          </div>
          <div class="pending-item-right">
            <button class="mini ghost" data-act="view" data-id="${escapeHtml(e.id)}">View</button>
            <button class="mini ghost" data-act="reject" data-id="${escapeHtml(e.id)}">Reject</button>
            <button class="mini primary" data-act="accept" data-id="${escapeHtml(e.id)}">Accept</button>
          </div>
        </div>
      `;
    }).join("");

    pendingList.querySelectorAll("button.mini").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-id");
        const act = btn.getAttribute("data-act");
        if (!id || !act) return;
        if (act === "view") vscode.postMessage({ type: "onViewEdit", value: id });
        if (act === "accept") vscode.postMessage({ type: "onAcceptEdit", value: id });
        if (act === "reject") vscode.postMessage({ type: "onRejectEdit", value: id });
      });
    });
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;

    switch (msg.type) {
      case "activityReset": {
        activities = [];
        activityById.clear();
        renderActivity();
        break;
      }

      case "activityStart": {
        const e = msg.value || {};
        const item = { id: e.id, label: e.label, meta: e.meta, startTs: Date.now(), done: false, ok: true, durationMs: 0, added: false };
        activityById.set(item.id, item);

        const isThought = item?.meta?.kind === "thought";
        // Option B: avoid feed spam and avoid flicker by only adding thoughts once we know duration.
        if (!isThought) {
          item.added = true;
          activities.push(item);
          renderActivity();
        }
        break;
      }

      case "activityEnd": {
        const e = msg.value || {};
        const item = activityById.get(e.id);
        if (item) {
          item.done = true;
          item.ok = !!e.ok;
          item.durationMs = Number(e.durationMs || 0);

          const isThought = item?.meta?.kind === "thought";
          if (isThought) {
            if (item.durationMs < THOUGHT_MIN_MS) {
              activityById.delete(e.id);
              break;
            }
            if (!item.added) {
              item.added = true;
              activities.push(item);
            }
          }
        }
        renderActivity();
        break;
      }

      case "setRunning": {
        isRunning = !!msg.value;
        updateSendButton();
        break;
      }

      case "status": {
        state.status = { ...state.status, ...(msg.value || {}) };
        renderHeader();
        modelPillLabel.textContent = state.status.model || "Select model";
        break;
      }

      case "init": {
        state.status = msg.value.status || state.status;
        state.threads = msg.value.threads || [];
        state.models = msg.value.models || state.models;
        state.interactionMode = msg.value.interactionMode || state.interactionMode;
        state.modelsDir = msg.value.modelsDir || state.modelsDir || "";

        state.chatId = msg.value.activeChatId || state.chatId || (state.threads[0]?.id ?? "");
        renderHeader();

        modelPillLabel.textContent = state.status.model || "Select model";
        modePillLabel.textContent = state.interactionMode === "code" ? "Code" : "Ask";
        chatTitle.textContent = (state.threads.find(t => t.id === state.chatId)?.title) || "New Chat";

        if (!modelPopover.classList.contains("hidden")) {
          renderModelPopover();
        }
        break;
      }

      case "loadChat": {
        state.chatId = msg.value.id;
        chatTitle.textContent = msg.value.title || "Chat";
        chatArea.innerHTML = "";
        (msg.value.messages || []).forEach(m => addMessage(m.role, m.content, m.images));
        break;
      }

      case "addMessage":
        addMessage(msg.value.role, msg.value.content, msg.value.images);
        break;

      case "setLastAssistant":
        updateLastAssistant(msg.value);
        break;

      case "pendingEdits":
        renderPending(msg.value || []);
        break;

      case "timeline":
        setTimeline(msg.value);
        break;
    }
  });
});
