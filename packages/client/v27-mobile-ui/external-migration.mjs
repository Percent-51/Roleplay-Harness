// Mobile v27 external chat & asset migration page (clean-room, solid-surface, 320px-safe, textContent-only for untrusted data).
import { formatMigrationError, eligibleMigrationWorks } from "../v17-desktop-ui/external-migration.mjs";

const ENGINE_LABELS = Object.freeze({
  sillytavern: "SillyTavern",
  "agent-tavern": "Agent-Tavern"
});

const ASSET_FORMAT_LABELS = Object.freeze({
  worldbook: "外置世界书",
  regex: "正则脚本",
  prompts: "简洁提示词预设",
  "st-preset": "标准预设模板"
});

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function mountMobileExternalMigrationPage(container, {
  doc = container?.ownerDocument || globalThis.document,
  api,
  getWorks = () => [],
  presetWork = null,
  onBack = () => {},
  onCommitted = () => {},
  onToast = () => {}
} = {}) {
  let disposed = false;
  const state = {
    step: "pick", // pick | inspect | done
    busy: false,
    busyText: "",
    errorText: "",
    pendingUnknown: false,
    fileName: "",
    inspected: null,
    activeBranchId: null,
    preview: null,
    previewOffset: 0,
    targetWorkKey: presetWork ? `${presetWork.runtimeId}::${presetWork.workId}` : "",
    customSessionId: "",
    assetScopeKind: presetWork ? "work" : "global",
    assetName: "",
    assetEnabled: false,
    plan: null,
    commitResult: null,
    memoryPreviews: {}
  };

  function caps() {
    return api?.externalMigration?.getCapabilities?.() || {
      available: false,
      maxFileBytes: 16 * 1024 * 1024,
      memoryExecution: { import: false, rebuild: false }
    };
  }

  function worksList() {
    return eligibleMigrationWorks(getWorks());
  }

  function selectedWork() {
    const list = worksList();
    if (!list.length) return null;
    const found = list.find((w) => `${w.runtimeId}::${w.workId}` === state.targetWorkKey);
    return found || list[0];
  }

  function isUncertainMigrationError(error) {
    const code = String(error?.code || "");
    if (["RPH_02_NO_RECEIPT", "REQUEST_ABORTED", "NETWORK_ERROR", "ETIMEDOUT", "ECONNRESET", "ABORT_ERR"].includes(code)) {
      return true;
    }
    const msg = String(error?.message || error || "");
    return /未收到|断连|断开|超时|timeout|aborted|network|failed to fetch/i.test(msg);
  }

  function invalidatePlan() {
    state.plan = null;
    state.pendingUnknown = false;
  }

  async function inspectFile(file) {
    if (!file || state.busy || disposed) return;
    if (!api?.externalMigration) {
      state.errorText = "外部记录迁移暂不可用，请重启应用后再试。";
      render();
      return;
    }
    state.busy = true;
    state.busyText = "正在体检文件并检查安全边界…";
    state.errorText = "";
    state.fileName = file.name || "外部文件";
    state.plan = null;
    state.commitResult = null;
    state.memoryPreviews = {};
    render();
    try {
      const inspected = await api.externalMigration.inspectFile(file);
      if (disposed) return;
      state.inspected = inspected;
      state.step = "inspect";
      state.previewOffset = 0;
      state.activeBranchId = inspected?.kind === "chat"
        ? (inspected.activeBranchId || inspected.branches?.[0]?.branchId || null)
        : null;
      const baseName = String(file.name || "导入资产").replace(/\.(?:jsonl|json)$/i, "").slice(0, 80);
      state.assetName = baseName || "导入资产";
      state.assetEnabled = false;
      if (!state.targetWorkKey) {
        const first = worksList()[0];
        if (first) state.targetWorkKey = `${first.runtimeId}::${first.workId}`;
      }
      state.busyText = "正在载入分页预览…";
      render();
      const preview = await api.externalMigration.preview({
        inspectionId: inspected.inspectionId,
        ...(inspected.kind === "chat" && state.activeBranchId ? { branchId: state.activeBranchId } : {}),
        offset: 0,
        limit: 20
      });
      if (disposed) return;
      state.preview = preview;
      state.busy = false;
      state.busyText = "";
      render();
    } catch (error) {
      if (disposed) return;
      state.busy = false;
      state.busyText = "";
      state.errorText = formatMigrationError(error);
      render();
    }
  }

  async function loadPreviewPage(nextOffset, branchId = state.activeBranchId) {
    if (!state.inspected || state.busy || disposed) return;
    state.busy = true;
    state.busyText = "正在读取预览分页…";
    state.errorText = "";
    render();
    try {
      const preview = await api.externalMigration.preview({
        inspectionId: state.inspected.inspectionId,
        ...(state.inspected.kind === "chat" && branchId ? { branchId } : {}),
        offset: Math.max(0, nextOffset),
        limit: 20
      });
      if (disposed) return;
      state.activeBranchId = branchId || null;
      state.previewOffset = Number(preview?.offset ?? Math.max(0, nextOffset));
      state.preview = preview;
    } catch (error) {
      if (disposed) return;
      state.errorText = formatMigrationError(error);
    } finally {
      if (!disposed) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  async function buildPlan() {
    if (!state.inspected || state.busy || disposed) return;
    state.busy = true;
    state.busyText = "正在生成迁入计划与差异检查…";
    state.errorText = "";
    state.plan = null;
    render();
    try {
      if (state.inspected.kind === "chat") {
        const target = selectedWork();
        if (!target) {
          throw new Error("请先导入一张 SillyTavern (.png) 或 Agent-Tavern 作品后再迁入聊天存档。");
        }
        const plan = await api.externalMigration.planChat({
          inspectionId: state.inspected.inspectionId,
          runtimeId: target.runtimeId,
          workId: target.workId,
          ...(state.customSessionId.trim() ? { sessionId: state.customSessionId.trim() } : {})
        });
        if (disposed) return;
        state.plan = plan;
      } else {
        const target = selectedWork();
        const scope = state.assetScopeKind === "work" && target
          ? { kind: "work", runtimeId: target.runtimeId, workId: target.workId }
          : { kind: "global" };
        const plan = await api.externalMigration.planAsset({
          inspectionId: state.inspected.inspectionId,
          name: state.assetName.trim() || "外部导入资产",
          scope,
          enabled: Boolean(state.assetEnabled)
        });
        if (disposed) return;
        state.plan = plan;
      }
    } catch (error) {
      if (disposed) return;
      state.errorText = formatMigrationError(error);
    } finally {
      if (!disposed) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  async function commitPlan() {
    if (!state.inspected || !state.plan || state.busy || state.pendingUnknown || disposed) return;
    state.busy = true;
    state.busyText = "正在核对并保存…";
    state.errorText = "";
    render();
    try {
      if (state.inspected.kind === "chat") {
        const receipt = await api.externalMigration.commitChat({
          inspectionId: state.inspected.inspectionId,
          planId: state.plan.planId
        });
        if (disposed) return;
        state.commitResult = { kind: "chat", receipt };
        state.step = "done";
        onToast("外部聊天记录已安全迁入并校验通过");
      } else {
        const receipt = await api.externalMigration.commitAsset({
          inspectionId: state.inspected.inspectionId,
          planId: state.plan.planId
        });
        if (disposed) return;
        state.commitResult = { kind: "asset", receipt };
        state.step = "done";
        onToast(receipt.application === "draft-only" ? "外部资产已写入作品草稿（尚未应用到正式作品）" : "外部资产已写入全局配置");
      }
    } catch (error) {
      if (disposed) return;
      if (isUncertainMigrationError(error)) {
        state.pendingUnknown = true;
        state.errorText = "未收到迁移落盘回执，本地服务可能已完成写入。已锁定确认按钮防止重复写入；请先返回核对书架或工坊草稿。";
      } else {
        state.errorText = formatMigrationError(error);
        if (error?.code === "MIGRATION_PLAN_INVALID") state.plan = null;
      }
    } finally {
      if (!disposed) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  async function loadMemoryPreview(handoffId, offset = 0) {
    if (!handoffId || state.busy || disposed) return;
    state.busy = true;
    state.busyText = "正在读取来源摘要预览…";
    state.errorText = "";
    render();
    try {
      const data = await api.externalMigration.previewMemory({ handoffId, offset, limit: 20 });
      if (!disposed) state.memoryPreviews[handoffId] = data;
    } catch (error) {
      if (!disposed) state.errorText = formatMigrationError(error);
    } finally {
      if (!disposed) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  async function runMemoryAction(handoffId, action) {
    if (!handoffId || !action || state.busy || disposed) return;
    const memCap = caps().memoryExecution || { import: false, rebuild: false };
    if (!memCap[action]) return;
    state.busy = true;
    state.busyText = "正在提交记忆处理确认…";
    state.errorText = "";
    render();
    try {
      const res = await api.externalMigration.confirmMemory({ handoffId, action });
      if (disposed) return;
      const confirmedStatus = typeof res?.status === "string" && res.status.trim() ? res.status.trim() : "unconfirmed";
      state.memoryPreviews[handoffId] = {
        ...(state.memoryPreviews[handoffId] || {}),
        confirmedStatus
      };
      if (confirmedStatus === "unconfirmed") {
        state.errorText = "本地服务未返回明确记忆处理状态，请前往记忆页核实是否已生效，勿重复提交。";
        onToast("记忆处理回执未明，请前往记忆页核实");
      } else {
        onToast("已受理记忆处理请求");
      }
    } catch (error) {
      if (!disposed) {
        state.errorText = isUncertainMigrationError(error)
          ? "未收到记忆处理回执，请先到记忆页核实是否已生效，勿重复提交。"
          : formatMigrationError(error);
      }
    } finally {
      if (!disposed) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  function renderStepPills() {
    const row = el(doc, "div", "m-ext-mig-steps");
    const steps = [
      { id: "pick", label: "1. 选文件" },
      { id: "inspect", label: "2. 体检与方案" },
      { id: "done", label: "3. 迁入完成" }
    ];
    for (const s of steps) {
      row.appendChild(el(doc, "span", `m-ext-mig-step${state.step === s.id ? " is-active" : ""}`, s.label));
    }
    return row;
  }

  function renderPickStep(body) {
    const cap = caps();
    const card = el(doc, "div", "m-ext-mig-card");
    card.appendChild(el(doc, "strong", "m-ext-mig-card-title", "选择外部聊天记录或资产文件"));
    const maxMb = Math.round((cap.maxFileBytes || 16 * 1024 * 1024) / (1024 * 1024));
    card.appendChild(el(
      doc,
      "p",
      "m-ext-mig-desc",
      `支持迁入 .jsonl 聊天存档（含多分支与时间线）以及 .json 外置世界书、正则脚本与提示词预设。单文件上限 ${maxMb} MiB，先检查预览再确认保存，绝不覆盖原文件。`
    ));

    const fileInput = doc.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".jsonl,.json";
    fileInput.hidden = true;
    fileInput.id = "m-ext-mig-file-input";
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (file) void inspectFile(file);
    });

    const pickBtn = el(doc, "button", "m-btn-primary m-ext-mig-full-btn", "选择本地文件 (.jsonl / .json)");
    pickBtn.type = "button";
    pickBtn.disabled = state.busy || !cap.available;
    pickBtn.addEventListener("click", () => fileInput.click());

    card.appendChild(fileInput);
    card.appendChild(pickBtn);

    if (!cap.available) {
      card.appendChild(el(doc, "p", "m-ext-mig-warn", "当前运行环境未挂载外部迁移服务，请更新到最新版本后重试。"));
    }
    body.appendChild(card);
  }

  function renderDiagnostics(body, title, list = []) {
    if (!Array.isArray(list) || !list.length) return;
    const box = el(doc, "div", "m-ext-mig-card is-warn");
    box.appendChild(el(doc, "strong", "m-ext-mig-card-title", `${title}（${list.length}）`));
    const ul = el(doc, "ul", "m-ext-mig-list");
    for (const d of list.slice(0, 12)) {
      const lineInfo = Number.isInteger(d?.line) && d.line > 0 ? `（第 ${d.line} 行）` : "";
      const countInfo = Number(d?.count) > 1 ? ` ×${d.count}` : "";
      ul.appendChild(el(doc, "li", "", `${String(d?.message || d?.code || d || "")}${lineInfo}${countInfo}`));
    }
    if (list.length > 12) {
      ul.appendChild(el(doc, "li", "", `其余 ${list.length - 12} 条提示已折叠`));
    }
    box.appendChild(ul);
    body.appendChild(box);
  }

  function renderPreviewSection(body) {
    const inspected = state.inspected;
    const preview = state.preview;
    const card = el(doc, "div", "m-ext-mig-card");
    card.appendChild(el(doc, "strong", "m-ext-mig-card-title", inspected.kind === "chat" ? "对话内容预览" : "资产条目预览"));

    if (inspected.kind === "chat" && Array.isArray(inspected.branches) && inspected.branches.length > 1) {
      const field = el(doc, "div", "m-ext-mig-field");
      field.appendChild(el(doc, "label", "m-ext-mig-label", `切换预览分支（共 ${inspected.branches.length} 条）`));
      const sel = el(doc, "select", "m-select");
      for (const br of inspected.branches) {
        const opt = doc.createElement("option");
        opt.value = br.branchId;
        opt.textContent = `${br.name || br.branchId}（${Number(br.floorCount || 0)} 楼）`;
        if (br.branchId === state.activeBranchId) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.disabled = state.busy;
      sel.addEventListener("change", () => void loadPreviewPage(0, sel.value));
      field.appendChild(sel);
      card.appendChild(field);
    }

    const items = Array.isArray(preview?.items) ? preview.items : [];
    const list = el(doc, "div", "m-ext-mig-preview-list");
    if (!items.length) {
      list.appendChild(el(doc, "p", "m-ext-mig-desc", "当前分片没有可展示的条目。"));
    } else {
      for (const item of items) {
        const row = el(doc, "div", "m-ext-mig-preview-item");
        const meta = el(doc, "div", "m-ext-mig-preview-meta");
        if (inspected.kind === "chat") {
          const roleText = item.role === "user" ? "玩家" : item.role === "system" ? "系统" : "角色";
          const alt = Number(item.alternatives || 0) > 0 ? ` · 含 ${item.alternatives} 条备选` : "";
          meta.textContent = `#${item.floor ?? ""} · ${item.name || roleText}${alt}`;
        } else {
          meta.textContent = String(item.name || "未命名条目");
        }
        row.appendChild(meta);
        row.appendChild(el(doc, "div", "m-ext-mig-preview-text", String(item.text || "（空内容）")));
        if (item.truncated) {
          row.appendChild(el(doc, "span", "m-ext-mig-chip", "预览仅显示开头 · 保存后保留完整正文"));
        }
        list.appendChild(row);
      }
    }
    card.appendChild(list);

    const total = Number(preview?.total ?? items.length);
    const offset = Number(preview?.offset ?? state.previewOffset);
    if (total > 20) {
      const pager = el(doc, "div", "m-ext-mig-pager");
      const prevBtn = el(doc, "button", "m-btn-secondary", "上一页");
      prevBtn.type = "button";
      prevBtn.disabled = state.busy || offset <= 0;
      prevBtn.addEventListener("click", () => void loadPreviewPage(Math.max(0, offset - 20)));

      const info = el(doc, "span", "m-ext-mig-pager-info", `${offset + 1}–${offset + items.length} / ${total}`);

      const nextBtn = el(doc, "button", "m-btn-secondary", "下一页");
      nextBtn.type = "button";
      nextBtn.disabled = state.busy || preview?.nextOffset === null || preview?.nextOffset === undefined;
      nextBtn.addEventListener("click", () => void loadPreviewPage(preview.nextOffset));

      pager.appendChild(prevBtn);
      pager.appendChild(info);
      pager.appendChild(nextBtn);
      card.appendChild(pager);
    }
    body.appendChild(card);
  }

  function renderTargetConfig(body) {
    const inspected = state.inspected;
    const works = worksList();
    const card = el(doc, "div", "m-ext-mig-card");
    card.appendChild(el(doc, "strong", "m-ext-mig-card-title", inspected.kind === "chat" ? "选择迁入目标作品" : "设置资产导入位置"));

    if (inspected.kind === "chat") {
      if (!works.length) {
        card.appendChild(el(doc, "p", "m-ext-mig-warn", "书架中暂无可迁入的 SillyTavern (.png) 或 Agent-Tavern 作品，请先导入对应角色卡。"));
      } else {
        const field = el(doc, "div", "m-ext-mig-field");
        field.appendChild(el(doc, "label", "m-ext-mig-label", "目标作品（仅支持 ST .png 与 AT 作品）"));
        const sel = el(doc, "select", "m-select");
        for (const w of works) {
          const key = `${w.runtimeId}::${w.workId}`;
          const opt = doc.createElement("option");
          opt.value = key;
          opt.textContent = `[${ENGINE_LABELS[w.runtimeId] || w.runtimeId}] ${w.title || w.workId}`;
          if (key === state.targetWorkKey) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.disabled = state.busy;
        sel.addEventListener("change", () => {
          state.targetWorkKey = sel.value;
          invalidatePlan();
          render();
        });
        field.appendChild(sel);
        card.appendChild(field);

        const sidField = el(doc, "div", "m-ext-mig-field");
        sidField.appendChild(el(doc, "label", "m-ext-mig-label", "自定义根存档标识（可选，留空自动分配）"));
        const sidInp = el(doc, "input", "m-text-input");
        sidInp.type = "text";
        sidInp.placeholder = "例如 imported-main-save";
        sidInp.value = state.customSessionId;
        sidInp.disabled = state.busy;
        sidInp.addEventListener("input", () => {
          state.customSessionId = sidInp.value;
          invalidatePlan();
        });
        sidField.appendChild(sidInp);
        card.appendChild(sidField);
      }
    } else {
      const nameField = el(doc, "div", "m-ext-mig-field");
      nameField.appendChild(el(doc, "label", "m-ext-mig-label", "资产名称"));
      const nameInp = el(doc, "input", "m-text-input");
      nameInp.type = "text";
      nameInp.value = state.assetName;
      nameInp.disabled = state.busy;
      nameInp.addEventListener("input", () => {
        state.assetName = nameInp.value;
        invalidatePlan();
      });
      nameField.appendChild(nameInp);
      card.appendChild(nameField);

      const scopeField = el(doc, "div", "m-ext-mig-field");
      scopeField.appendChild(el(doc, "label", "m-ext-mig-label", "生效范围"));
      const scopeSel = el(doc, "select", "m-select");
      const optGlobal = doc.createElement("option");
      optGlobal.value = "global";
      optGlobal.textContent = "全局引擎配置（默认不自动启用）";
      const optWork = doc.createElement("option");
      optWork.value = "work";
      optWork.textContent = "指定作品工坊草稿（仅草稿，不直接覆盖发布版）";
      scopeSel.appendChild(optGlobal);
      if (works.length) scopeSel.appendChild(optWork);
      scopeSel.value = (state.assetScopeKind === "work" && works.length) ? "work" : "global";
      scopeSel.disabled = state.busy;
      scopeSel.addEventListener("change", () => {
        state.assetScopeKind = scopeSel.value;
        invalidatePlan();
        render();
      });
      scopeField.appendChild(scopeSel);
      card.appendChild(scopeField);

      if (state.assetScopeKind === "work" && works.length) {
        const wField = el(doc, "div", "m-ext-mig-field");
        wField.appendChild(el(doc, "label", "m-ext-mig-label", "目标作品"));
        const wSel = el(doc, "select", "m-select");
        for (const w of works) {
          const key = `${w.runtimeId}::${w.workId}`;
          const opt = doc.createElement("option");
          opt.value = key;
          opt.textContent = `[${ENGINE_LABELS[w.runtimeId] || w.runtimeId}] ${w.title || w.workId}`;
          if (key === state.targetWorkKey) opt.selected = true;
          wSel.appendChild(opt);
        }
        wSel.disabled = state.busy;
        wSel.addEventListener("change", () => {
          state.targetWorkKey = wSel.value;
          invalidatePlan();
          render();
        });
        wField.appendChild(wSel);
        card.appendChild(wField);
      }

      const checkRow = el(doc, "label", "m-ext-mig-check-row");
      const cb = doc.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(state.assetEnabled);
      cb.disabled = state.busy;
      cb.addEventListener("change", () => {
        state.assetEnabled = cb.checked;
        invalidatePlan();
      });
      checkRow.appendChild(cb);
      checkRow.appendChild(el(doc, "span", "", "导入后立即启用此资产（原禁用单条仍保持禁用）"));
      card.appendChild(checkRow);
    }

    const planBtn = el(doc, "button", state.plan ? "m-btn-secondary m-ext-mig-full-btn" : "m-btn-primary m-ext-mig-full-btn", state.plan ? "重新检查迁入计划" : "生成导入方案并核对差异");
    planBtn.type = "button";
    planBtn.disabled = state.busy || (inspected.kind === "chat" && !works.length);
    planBtn.addEventListener("click", () => void buildPlan());
    card.appendChild(planBtn);
    body.appendChild(card);
  }

  function renderPlanCard(body) {
    const plan = state.plan;
    if (!plan) return;
    const card = el(doc, "div", "m-ext-mig-card is-plan");
    card.appendChild(el(doc, "strong", "m-ext-mig-card-title", "迁入计划与差异核对"));

    const lines = el(doc, "ul", "m-ext-mig-list");
    if (state.inspected?.kind === "chat") {
      const target = selectedWork();
      lines.appendChild(el(doc, "li", "", `目标作品：${target?.title || plan.workId || ""}（${ENGINE_LABELS[plan.runtimeId] || plan.runtimeId || ""}）`));
      lines.appendChild(el(doc, "li", "", `计划写入分支数：${(plan.branches || []).length} 条`));
      if (plan.runtimeId === "agent-tavern") {
        lines.appendChild(el(doc, "li", "", "历史楼层保持原样关闭，自下一轮起由 Agent-Tavern 正常结算与记忆。"));
      }
      for (const br of plan.branches || []) {
        if (Array.isArray(br.warnings) && br.warnings.length) {
          for (const w of br.warnings) {
            lines.appendChild(el(doc, "li", "", `分支 ${br.branchId}：${w?.message || String(w)}`));
          }
        }
      }
    } else {
      lines.appendChild(el(doc, "li", "", `目标资产：${plan.name || state.assetName || "外部资产"}（共 ${Number(plan.itemCount || 0)} 项）`));
      lines.appendChild(el(doc, "li", "", `生效位置：${plan.application === "draft-only" ? "作品工坊草稿（不会直接覆盖正式作品）" : "全局引擎配置"}`));
      if (plan.notice) {
        lines.appendChild(el(doc, "li", "", String(plan.notice)));
      }
    }
    card.appendChild(lines);

    const commitBtn = el(
      doc,
      "button",
      "m-btn-primary m-ext-mig-full-btn",
      state.pendingUnknown
        ? "结果待核实（请先核对，勿重复提交）"
        : (state.inspected?.kind === "chat" ? "确认迁入存档" : "确认导入资产")
    );
    commitBtn.type = "button";
    commitBtn.disabled = state.busy || state.pendingUnknown;
    commitBtn.addEventListener("click", () => void commitPlan());
    card.appendChild(commitBtn);
    body.appendChild(card);
  }

  function renderInspectStep(body) {
    const inspected = state.inspected;
    if (!inspected) {
      renderPickStep(body);
      return;
    }
    const rep = inspected.report || {};

    const sumCard = el(doc, "div", "m-ext-mig-card");
    const top = el(doc, "div", "m-ext-mig-summary-top");
    top.appendChild(el(doc, "strong", "m-ext-mig-card-title", state.fileName || "已体检文件"));
    const rePickBtn = el(doc, "button", "m-pill-btn", "换文件");
    rePickBtn.type = "button";
    rePickBtn.disabled = state.busy;
    rePickBtn.addEventListener("click", () => {
      state.step = "pick";
      state.inspected = null;
      state.preview = null;
      state.plan = null;
      state.errorText = "";
      render();
    });
    top.appendChild(rePickBtn);
    sumCard.appendChild(top);

    const chips = el(doc, "div", "m-ext-mig-chips");
    if (inspected.kind === "chat") {
      chips.appendChild(el(doc, "span", "m-ext-mig-chip", rep.label || "外部聊天存档"));
      chips.appendChild(el(doc, "span", "m-ext-mig-chip", `共 ${Number(rep.floorCount || 0)} 楼`));
      chips.appendChild(el(doc, "span", "m-ext-mig-chip", `${Number(rep.branchCount || inspected.branches?.length || 1)} 条分支`));
      if (rep.hasState || rep.hasVariables) chips.appendChild(el(doc, "span", "m-ext-mig-chip", "含状态/变量"));
      if (rep.hasSummary) chips.appendChild(el(doc, "span", "m-ext-mig-chip", "含来源摘要"));
    } else {
      const fmt = ASSET_FORMAT_LABELS[rep.format] || rep.label || "外部资产";
      chips.appendChild(el(doc, "span", "m-ext-mig-chip", fmt));
      chips.appendChild(el(doc, "span", "m-ext-mig-chip", `${Number(rep.itemCount || 0)} 条条目`));
    }
    sumCard.appendChild(chips);
    body.appendChild(sumCard);

    renderDiagnostics(body, "注意事项", rep.warnings);
    renderDiagnostics(body, "暂不自动转译的外部专属项（原件将只读封存）", rep.unsupported);
    renderPreviewSection(body);
    renderTargetConfig(body);
    renderPlanCard(body);
  }

  function renderDoneStep(body) {
    const res = state.commitResult;
    const cap = caps();
    const card = el(doc, "div", "m-ext-mig-card");
    if (!res) {
      card.appendChild(el(doc, "p", "m-ext-mig-desc", "迁移已完成。"));
      body.appendChild(card);
      return;
    }

    if (res.kind === "chat") {
      const rec = res.receipt || {};
      card.appendChild(el(doc, "strong", "m-ext-mig-card-title", "聊天记录已安全迁入"));
      const lines = el(doc, "ul", "m-ext-mig-list");
      lines.appendChild(el(doc, "li", "", `目标引擎：${ENGINE_LABELS[rec.runtimeId] || rec.runtimeId || ""}`));
      if (rec.activeSessionId) lines.appendChild(el(doc, "li", "", `当前活跃存档：${rec.activeSessionId}`));
      lines.appendChild(el(doc, "li", "", `已导入并核对完整分支：${(rec.branches || []).length} 条`));
      card.appendChild(lines);

      if (rec.activationWarning) {
        card.appendChild(el(doc, "p", "m-ext-mig-warn", "已核实活跃存档指针切换成功，切勿重复导入。"));
      }

      const handoffs = (rec.branches || []).filter((b) => b && b.handoffId);
      if (handoffs.length) {
        const memBox = el(doc, "div", "m-ext-mig-mem-box");
        memBox.appendChild(el(doc, "strong", "m-ext-mig-card-title", "老对话记忆建议（独立查看）"));
        for (const br of handoffs) {
          const prevData = state.memoryPreviews[br.handoffId];
          const viewBtn = el(doc, "button", "m-btn-secondary m-ext-mig-full-btn", prevData ? `刷新分支 ${br.branchId || br.sessionId} 摘要` : `查看分支 ${br.branchId || br.sessionId} 来源摘要`);
          viewBtn.type = "button";
          viewBtn.disabled = state.busy;
          viewBtn.addEventListener("click", () => void loadMemoryPreview(br.handoffId, 0));
          memBox.appendChild(viewBtn);

          if (prevData) {
            const action = prevData.action || "import";
            const canExecute = Boolean(cap.memoryExecution?.[action]);
            const items = Array.isArray(prevData.items) ? prevData.items : [];
            if (items.length) {
              const mList = el(doc, "div", "m-ext-mig-preview-list");
              for (const item of items.slice(0, 6)) {
                const row = el(doc, "div", "m-ext-mig-preview-item");
                if (item.floor != null) row.appendChild(el(doc, "div", "m-ext-mig-preview-meta", `#${item.floor}`));
                row.appendChild(el(doc, "div", "m-ext-mig-preview-text", `${String(item.text || "")}${item.truncated ? "…" : ""}`));
                mList.appendChild(row);
              }
              memBox.appendChild(mList);
            } else {
              memBox.appendChild(el(doc, "p", "m-ext-mig-desc", action === "rebuild" ? "原存档未携带独立总结记忆，历史正文已完整迁入。" : "暂无来源摘要条目。"));
            }

            if (canExecute && !prevData.confirmedStatus) {
              const btn = el(doc, "button", "m-btn-primary m-ext-mig-full-btn", action === "rebuild" ? "确认补建长期记忆" : "确认导入来源摘要");
              btn.type = "button";
              btn.disabled = state.busy;
              btn.addEventListener("click", () => void runMemoryAction(br.handoffId, action));
              memBox.appendChild(btn);
            } else if (prevData.confirmedStatus) {
              memBox.appendChild(el(doc, "p", "m-ext-mig-desc", "已受理记忆处理请求。"));
            } else {
              memBox.appendChild(el(
                doc,
                "p",
                "m-ext-mig-desc",
                "本版支持查看老对话摘要预览，自动建档 / 补建长期记忆将在后续版本开放；您现在即可直接继续游玩，下轮起由 Agent-Tavern 自动记录新记忆。"
              ));
            }
          }
        }
        card.appendChild(memBox);
      }

      const actions = el(doc, "div", "m-ext-mig-actions");
      const playBtn = el(doc, "button", "m-btn-primary m-ext-mig-full-btn", "立即继续游玩");
      playBtn.type = "button";
      playBtn.addEventListener("click", () => onCommitted({
        kind: "chat",
        runtimeId: rec.runtimeId,
        workId: rec.workId,
        sessionId: rec.activeSessionId
      }));
      const backBtn = el(doc, "button", "m-btn-secondary m-ext-mig-full-btn", "留在书架");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => onCommitted({ kind: "stay" }));
      actions.appendChild(playBtn);
      actions.appendChild(backBtn);
      card.appendChild(actions);
    } else {
      const rec = res.receipt || {};
      card.appendChild(el(doc, "strong", "m-ext-mig-card-title", "外部资产导入完成"));
      if (rec.application === "draft-only") {
        card.appendChild(el(doc, "p", "m-ext-mig-warn", "提示：该资产已写入作品工坊草稿，尚未覆盖原作品，请前往工坊检查并确认使用。"));
      }
      const backBtn = el(doc, "button", "m-btn-primary m-ext-mig-full-btn", "完成并返回");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => onCommitted({ kind: "asset", receipt: rec }));
      card.appendChild(backBtn);
    }

    body.appendChild(card);
  }

  function render() {
    if (disposed || !container) return;
    container.textContent = "";
    const wrap = el(doc, "div", "m-ext-mig-page");

    wrap.appendChild(renderStepPills());

    if (state.busy && state.busyText) {
      wrap.appendChild(el(doc, "div", "m-ext-mig-alert is-info", state.busyText));
    }
    if (state.errorText) {
      wrap.appendChild(el(doc, "div", "m-ext-mig-alert is-error", state.errorText));
    }

    if (state.step === "pick") renderPickStep(wrap);
    else if (state.step === "inspect") renderInspectStep(wrap);
    else renderDoneStep(wrap);

    container.appendChild(wrap);
  }

  render();

  return Object.freeze({
    dispose() { disposed = true; }
  });
}
