// Desktop v17 external chat & asset migration modal (clean-room, textContent-only for untrusted data).

const NON_RETRYABLE_CODES = new Set([
  "MIGRATION_ROLLBACK",
  "MIGRATION_ACTIVATION_UNKNOWN",
  "MIGRATION_ASSET_PARTIAL"
]);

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

export function formatMigrationError(error) {
  if (!error) return "迁移操作未能完成，请核对文件与当前状态。";
  const code = String(error.code || "");
  const parts = [];
  if (Number.isInteger(error.line) && error.line > 0) parts.push(`第 ${error.line} 行`);
  parts.push(String(error.message || "迁移操作未能完成"));
  if (error.resolution) parts.push(`处理建议：${String(error.resolution)}`);
  if (NON_RETRYABLE_CODES.has(code)) {
    parts.push("请先刷新作品库与当前存档核对状态，切勿重复提交。");
  }
  return parts.join(" · ");
}

export function eligibleMigrationWorks(works = []) {
  return (Array.isArray(works) ? works : []).filter((work) => {
    const runtimeId = work?.runtimeId;
    const workId = work?.workId || work?.id;
    if (!workId) return false;
    if (runtimeId === "sillytavern") return String(workId).toLowerCase().endsWith(".png");
    if (runtimeId === "agent-tavern") return true;
    return false;
  });
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function createDesktopExternalMigrationModal({
  doc = globalThis.document,
  api,
  getWorks = () => [],
  onCommitted = () => {},
  onToast = () => {}
} = {}) {
  let dialog = null;
  let state = resetState();
  let disposed = false;
  let openToken = 0;

  function isUncertainMigrationError(error) {
    const code = String(error?.code || "");
    if (["RPH_02_NO_RECEIPT", "REQUEST_ABORTED", "NETWORK_ERROR", "ETIMEDOUT", "ECONNRESET", "ABORT_ERR"].includes(code)) {
      return true;
    }
    const msg = String(error?.message || error || "");
    return /未收到|断连|断开|超时|timeout|aborted|network|failed to fetch/i.test(msg);
  }

  function resetState(presetWork = null) {
    return {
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
      memoryPreviews: {},
      detailsOpen: false
    };
  }

  function ensureDialog() {
    if (dialog && doc.body.contains(dialog)) return dialog;
    dialog = doc.getElementById("dialog-external-migration");
    if (!dialog) {
      dialog = doc.createElement("dialog");
      dialog.id = "dialog-external-migration";
      dialog.className = "modal-dialog modal-external-migration";
      dialog.setAttribute("aria-label", "导入外部聊天记录与资产");
      doc.body.appendChild(dialog);
    }
    return dialog;
  }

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

  async function inspectFile(file) {
    if (!file || state.busy) return;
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
      state.inspected = inspected;
      state.step = "inspect";
      state.activeBranchId = inspected.activeBranchId || inspected.branches?.[0]?.branchId || null;
      state.previewOffset = 0;
      const baseName = String(file.name || "导入资产").replace(/\.(?:jsonl|json)$/i, "").slice(0, 80);
      state.assetName = baseName || "导入资产";
      const list = worksList();
      if (!state.targetWorkKey && list[0]) {
        state.targetWorkKey = `${list[0].runtimeId}::${list[0].workId}`;
      }
      state.busyText = "正在载入分页预览…";
      render();
      state.preview = await api.externalMigration.preview({
        inspectionId: inspected.inspectionId,
        ...(inspected.kind === "chat" && state.activeBranchId ? { branchId: state.activeBranchId } : {}),
        offset: 0,
        limit: 20
      });
    } catch (error) {
      state.errorText = formatMigrationError(error);
    } finally {
      state.busy = false;
      state.busyText = "";
      render();
    }
  }

  async function loadPreviewPage(offset, branchId = state.activeBranchId) {
    if (!state.inspected || state.busy) return;
    state.busy = true;
    state.busyText = "正在读取预览分页…";
    state.errorText = "";
    render();
    try {
      const next = await api.externalMigration.preview({
        inspectionId: state.inspected.inspectionId,
        ...(state.inspected.kind === "chat" && branchId ? { branchId } : {}),
        offset: Math.max(0, offset),
        limit: 20
      });
      state.activeBranchId = branchId;
      state.previewOffset = next.offset;
      state.preview = next;
    } catch (error) {
      state.errorText = formatMigrationError(error);
    } finally {
      state.busy = false;
      state.busyText = "";
      render();
    }
  }

  async function generatePlan() {
    if (!state.inspected || state.busy) return;
    state.busy = true;
    state.busyText = "正在生成迁入计划与差异检查…";
    state.errorText = "";
    state.plan = null;
    render();
    try {
      if (state.inspected.kind === "chat") {
        const target = selectedWork();
        if (!target) throw new Error("请先在作品库导入至少一张 SillyTavern（PNG）或 Agent-Tavern 作品。");
        state.plan = await api.externalMigration.planChat({
          inspectionId: state.inspected.inspectionId,
          runtimeId: target.runtimeId,
          workId: target.workId,
          ...(state.customSessionId.trim() ? { sessionId: state.customSessionId.trim() } : {})
        });
      } else {
        const target = selectedWork();
        const scope = state.assetScopeKind === "work"
          ? (() => {
            if (!target) throw new Error("请先选择目标作品，或切换为全局配置作用域。");
            return { kind: "work", runtimeId: target.runtimeId, workId: target.workId };
          })()
          : { kind: "global" };
        state.plan = await api.externalMigration.planAsset({
          inspectionId: state.inspected.inspectionId,
          name: state.assetName.trim() || "外部导入资产",
          scope,
          enabled: Boolean(state.assetEnabled)
        });
      }
    } catch (error) {
      state.errorText = formatMigrationError(error);
    } finally {
      state.busy = false;
      state.busyText = "";
      render();
    }
  }

  async function commitPlan() {
    if (!state.inspected || !state.plan || state.busy || state.pendingUnknown || disposed) return;
    const token = openToken;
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
        if (disposed || token !== openToken) return;
        state.commitResult = { kind: "chat", receipt };
        state.step = "done";
        onToast("外部聊天记录已安全迁入并校验通过");
      } else {
        const receipt = await api.externalMigration.commitAsset({
          inspectionId: state.inspected.inspectionId,
          planId: state.plan.planId
        });
        if (disposed || token !== openToken) return;
        state.commitResult = { kind: "asset", receipt };
        state.step = "done";
        onToast(receipt.application === "draft-only" ? "外部资产已写入作品草稿（尚未应用到正式作品）" : "外部资产已写入全局配置");
      }
    } catch (error) {
      if (disposed || token !== openToken) return;
      if (isUncertainMigrationError(error)) {
        state.pendingUnknown = true;
        state.errorText = "未收到迁移落盘回执，本地服务可能已完成写入。已锁定确认按钮防止重复写入；请先关闭并核对书架或工坊草稿，再决定是否重新导入。";
      } else {
        state.errorText = formatMigrationError(error);
        if (error?.code === "MIGRATION_PLAN_INVALID") state.plan = null;
      }
    } finally {
      if (!disposed && token === openToken) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  async function loadMemoryPreview(handoffId, offset = 0) {
    if (!handoffId || state.busy || disposed) return;
    const token = openToken;
    state.busy = true;
    state.busyText = "正在读取来源摘要预览…";
    state.errorText = "";
    render();
    try {
      const data = await api.externalMigration.previewMemory({ handoffId, offset, limit: 20 });
      if (disposed || token !== openToken) return;
      state.memoryPreviews[handoffId] = data;
    } catch (error) {
      if (!disposed && token === openToken) state.errorText = formatMigrationError(error);
    } finally {
      if (!disposed && token === openToken) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  async function confirmMemoryHandoff(handoffId, action) {
    if (!handoffId || !action || state.busy || disposed) return;
    const token = openToken;
    state.busy = true;
    state.busyText = "正在提交记忆处理确认…";
    state.errorText = "";
    render();
    try {
      const res = await api.externalMigration.confirmMemory({ handoffId, action });
      if (disposed || token !== openToken) return;
      const prev = state.memoryPreviews[handoffId] || {};
      const confirmedStatus = typeof res?.status === "string" && res.status.trim() ? res.status.trim() : "unconfirmed";
      state.memoryPreviews[handoffId] = { ...prev, confirmedStatus };
      if (confirmedStatus === "unconfirmed") {
        state.errorText = "本地服务未返回明确记忆处理状态，请前往记忆页核实是否已生效，勿重复提交。";
        onToast("记忆处理回执未明，请前往记忆页核实");
      } else {
        onToast("已提交记忆处理请求");
      }
    } catch (error) {
      if (!disposed && token === openToken) {
        state.errorText = isUncertainMigrationError(error)
          ? "未收到记忆处理回执，请先到记忆页核实是否已生效，勿重复提交。"
          : formatMigrationError(error);
      }
    } finally {
      if (!disposed && token === openToken) {
        state.busy = false;
        state.busyText = "";
        render();
      }
    }
  }

  function renderDiagnosticsList(container, title, list) {
    if (!Array.isArray(list) || !list.length) return;
    const box = el(doc, "div", "ext-mig-diag-box");
    box.appendChild(el(doc, "strong", "ext-mig-diag-title", title));
    for (const row of list) {
      const item = el(doc, "div", "ext-mig-diag-row");
      const lineInfo = Number.isInteger(row.line) ? `（第 ${row.line} 行）` : "";
      const countInfo = Number(row.count) > 1 ? ` ×${row.count}` : "";
      item.textContent = `• ${String(row.message || row.code || "注意事项")}${lineInfo}${countInfo}`;
      box.appendChild(item);
    }
    container.appendChild(box);
  }

  function render() {
    const dlg = ensureDialog();
    dlg.replaceChildren();

    const head = el(doc, "div", "modal-head");
    head.appendChild(el(doc, "strong", "modal-title", "导入外部聊天记录与资产"));
    const closeBtn = el(doc, "button", "icon-btn", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭窗口");
    closeBtn.addEventListener("click", close);
    head.appendChild(closeBtn);
    dlg.appendChild(head);

    const body = el(doc, "div", "modal-body ext-mig-body");

    // Step indicator
    const steps = el(doc, "div", "ext-mig-steps");
    const stepDefs = [
      ["pick", "1. 选择文件"],
      ["inspect", "2. 体检与预览差异"],
      ["done", "3. 完成导入"]
    ];
    for (const [key, label] of stepDefs) {
      const pill = el(doc, "span", `ext-mig-step ${state.step === key ? "is-active" : ""}`, label);
      steps.appendChild(pill);
    }
    body.appendChild(steps);

    const capability = caps();
    if (!capability.available) {
      const warn = el(doc, "div", "ext-mig-alert is-warn", "外部记录迁移暂不可用，请更新或重启应用后再试。");
      body.appendChild(warn);
    }
    if (state.errorText) {
      const errBox = el(doc, "div", "ext-mig-alert is-error", state.errorText);
      errBox.setAttribute("role", "alert");
      body.appendChild(errBox);
    }
    if (state.busy && state.busyText) {
      body.appendChild(el(doc, "div", "ext-mig-alert is-info", state.busyText));
    }

    if (state.step === "pick") {
      const picker = el(doc, "div", "ext-mig-pick-box");
      picker.appendChild(el(doc, "strong", "", "支持导入外部对话存档与外置配置"));
      picker.appendChild(el(
        doc,
        "p",
        "ext-mig-sub",
        `可选择标准聊天记录（.jsonl）、多分支对话（.jsonl）或外置世界书 / 正则脚本 / 预设（.json），单文件上限 ${Math.round(capability.maxFileBytes / (1024 * 1024))} MiB。原作品与已有存档不会被覆盖。`
      ));
      const input = doc.createElement("input");
      input.type = "file";
      input.accept = ".jsonl,.json";
      input.hidden = true;
      input.id = "ext-mig-file-input";
      input.addEventListener("change", () => {
        const file = input.files?.[0];
        input.value = "";
        if (file) void inspectFile(file);
      });
      const pickBtn = el(doc, "button", "btn-primary", "选择 .jsonl / .json 文件");
      pickBtn.type = "button";
      pickBtn.disabled = state.busy || !capability.available;
      pickBtn.addEventListener("click", () => input.click());
      picker.appendChild(input);
      picker.appendChild(pickBtn);
      body.appendChild(picker);
    } else if (state.step === "inspect" && state.inspected) {
      const ins = state.inspected;
      const rep = ins.report || {};
      const summary = el(doc, "div", "ext-mig-summary-card");
      const titleRow = el(doc, "div", "ext-mig-summary-head");
      const kindLabel = ins.kind === "chat"
        ? (rep.label || "外部聊天记录")
        : (ASSET_FORMAT_LABELS[rep.format] || rep.label || "外部资产");
      titleRow.appendChild(el(doc, "strong", "", `${state.fileName} · ${kindLabel}`));
      const repickBtn = el(doc, "button", "btn-secondary", "重选文件");
      repickBtn.type = "button";
      repickBtn.disabled = state.busy;
      repickBtn.addEventListener("click", () => {
        state = resetState(selectedWork());
        render();
      });
      titleRow.appendChild(repickBtn);
      summary.appendChild(titleRow);

      const metrics = el(doc, "div", "ext-mig-metrics");
      if (ins.kind === "chat") {
        metrics.appendChild(el(doc, "span", "ext-mig-chip", `分支 ${Number(rep.branchCount || 0)} 条`));
        metrics.appendChild(el(doc, "span", "ext-mig-chip", `共 ${Number(rep.floorCount || 0)} 楼`));
        if (Number(rep.alternativeCount || 0) > 0) metrics.appendChild(el(doc, "span", "ext-mig-chip", `备选回复 ${rep.alternativeCount} 条`));
        if (rep.hasState || rep.hasVariables) metrics.appendChild(el(doc, "span", "ext-mig-chip is-accent", "含状态/变量快照"));
        if (rep.hasSummary) metrics.appendChild(el(doc, "span", "ext-mig-chip is-accent", "含来源摘要"));
      } else {
        metrics.appendChild(el(doc, "span", "ext-mig-chip", `条目 ${Number(rep.itemCount || 0)} 项`));
      }
      summary.appendChild(metrics);
      renderDiagnosticsList(summary, "注意事项", rep.warnings);
      renderDiagnosticsList(summary, "暂不自动转译的外部专属项（原件将只读封存，不丢数据）", rep.unsupported);
      body.appendChild(summary);

      // Paginated preview
      const prevSection = el(doc, "div", "ext-mig-section");
      const prevHead = el(doc, "div", "ext-mig-section-head");
      prevHead.appendChild(el(doc, "strong", "", "内容预览"));
      if (ins.kind === "chat" && Array.isArray(ins.branches) && ins.branches.length > 1) {
        const brSel = doc.createElement("select");
        brSel.className = "form-input ext-mig-select-sm";
        brSel.setAttribute("aria-label", "切换预览分支");
        for (const br of ins.branches) {
          const opt = doc.createElement("option");
          opt.value = br.branchId;
          opt.textContent = `${br.name || br.branchId}（${br.floorCount || 0} 楼）`;
          if (br.branchId === state.activeBranchId) opt.selected = true;
          brSel.appendChild(opt);
        }
        brSel.addEventListener("change", () => void loadPreviewPage(0, brSel.value));
        prevHead.appendChild(brSel);
      }
      prevSection.appendChild(prevHead);

      const listBox = el(doc, "div", "ext-mig-preview-list");
      const items = state.preview?.items || [];
      if (!items.length) {
        listBox.appendChild(el(doc, "div", "ext-mig-empty", "暂无可预览条目"));
      } else {
        for (const row of items) {
          const card = el(doc, "div", "ext-mig-preview-item");
          const meta = el(doc, "div", "ext-mig-preview-meta");
          if (ins.kind === "chat") {
            const roleText = row.role === "user" ? "玩家" : row.role === "system" ? "系统" : "角色";
            meta.textContent = `#${row.floor} · ${row.name || roleText}${Number(row.alternatives || 0) > 0 ? ` · 含 ${row.alternatives} 条备选` : ""}`;
          } else {
            meta.textContent = String(row.name || "条目");
          }
          card.appendChild(meta);
          const content = el(doc, "div", "ext-mig-preview-text", String(row.text || "") + (row.truncated ? "…（预览仅显示开头，保存后保留完整正文）" : ""));
          card.appendChild(content);
          listBox.appendChild(card);
        }
      }
      prevSection.appendChild(listBox);

      if (state.preview && Number(state.preview.total || 0) > 20) {
        const pager = el(doc, "div", "ext-mig-pager");
        const prevBtn = el(doc, "button", "btn-secondary", "上一页");
        prevBtn.type = "button";
        prevBtn.disabled = state.busy || state.preview.offset <= 0;
        prevBtn.addEventListener("click", () => void loadPreviewPage(Math.max(0, state.preview.offset - 20)));
        const pageInfo = el(doc, "span", "ext-mig-page-info", `第 ${state.preview.offset + 1}–${state.preview.offset + items.length} / 共 ${state.preview.total} 项`);
        const nextBtn = el(doc, "button", "btn-secondary", "下一页");
        nextBtn.type = "button";
        nextBtn.disabled = state.busy || state.preview.nextOffset === null || state.preview.nextOffset === undefined;
        nextBtn.addEventListener("click", () => void loadPreviewPage(state.preview.nextOffset));
        pager.appendChild(prevBtn);
        pager.appendChild(pageInfo);
        pager.appendChild(nextBtn);
        prevSection.appendChild(pager);
      }
      body.appendChild(prevSection);

      // Target configuration
      const formSection = el(doc, "div", "ext-mig-section");
      formSection.appendChild(el(doc, "strong", "", ins.kind === "chat" ? "选择迁入目标作品" : "选择资产导入位置"));
      const list = worksList();
      if (ins.kind === "chat") {
        if (!list.length) {
          formSection.appendChild(el(doc, "div", "ext-mig-alert is-warn", "作品库中暂无可绑定的 SillyTavern（PNG）或 Agent-Tavern 作品，请先导入对应角色卡。"));
        } else {
          const workSel = doc.createElement("select");
          workSel.className = "form-input";
          workSel.setAttribute("aria-label", "目标作品");
          const cur = selectedWork();
          for (const w of list) {
            const opt = doc.createElement("option");
            opt.value = `${w.runtimeId}::${w.workId}`;
            opt.textContent = `${w.title || w.workId}（${ENGINE_LABELS[w.runtimeId] || w.runtimeId}）`;
            if (cur && cur.runtimeId === w.runtimeId && cur.workId === w.workId) opt.selected = true;
            workSel.appendChild(opt);
          }
          workSel.addEventListener("change", () => {
            state.targetWorkKey = workSel.value;
            state.plan = null;
            render();
          });
          formSection.appendChild(workSel);

          const sidInput = doc.createElement("input");
          sidInput.type = "text";
          sidInput.className = "form-input";
          sidInput.placeholder = "可选：自定义根存档标识（留空自动生成安全短标识）";
          sidInput.value = state.customSessionId;
          sidInput.addEventListener("input", () => {
            state.customSessionId = sidInput.value;
            if (state.plan) { state.plan = null; render(); }
          });
          formSection.appendChild(sidInput);
        }
      } else {
        const scopeSel = doc.createElement("select");
        scopeSel.className = "form-input";
        scopeSel.setAttribute("aria-label", "资产作用域");
        for (const [val, txt] of [["global", "全局配置（对新开局与全局规则生效）"], ["work", "指定作品工坊草稿（仅写草稿，需另行采纳）"]]) {
          const opt = doc.createElement("option");
          opt.value = val;
          opt.textContent = txt;
          if (state.assetScopeKind === val) opt.selected = true;
          scopeSel.appendChild(opt);
        }
        scopeSel.addEventListener("change", () => {
          state.assetScopeKind = scopeSel.value;
          state.plan = null;
          render();
        });
        formSection.appendChild(scopeSel);

        if (state.assetScopeKind === "work" && list.length) {
          const workSel = doc.createElement("select");
          workSel.className = "form-input";
          workSel.setAttribute("aria-label", "目标作品");
          const cur = selectedWork();
          for (const w of list) {
            const opt = doc.createElement("option");
            opt.value = `${w.runtimeId}::${w.workId}`;
            opt.textContent = `${w.title || w.workId}（${ENGINE_LABELS[w.runtimeId] || w.runtimeId}）`;
            if (cur && cur.runtimeId === w.runtimeId && cur.workId === w.workId) opt.selected = true;
            workSel.appendChild(opt);
          }
          workSel.addEventListener("change", () => {
            state.targetWorkKey = workSel.value;
            state.plan = null;
            render();
          });
          formSection.appendChild(workSel);
        }

        const nameInp = doc.createElement("input");
        nameInp.type = "text";
        nameInp.className = "form-input";
        nameInp.placeholder = "导入后的资产名称";
        nameInp.value = state.assetName;
        nameInp.addEventListener("input", () => {
          state.assetName = nameInp.value;
          if (state.plan) { state.plan = null; render(); }
        });
        formSection.appendChild(nameInp);

        const enableLbl = el(doc, "label", "ext-mig-check-row");
        const enableChk = doc.createElement("input");
        enableChk.type = "checkbox";
        enableChk.checked = Boolean(state.assetEnabled);
        enableChk.addEventListener("change", () => {
          state.assetEnabled = enableChk.checked;
          state.plan = null;
          render();
        });
        enableLbl.appendChild(enableChk);
        enableLbl.appendChild(el(doc, "span", "", "导入后立即启用（原本禁用的单条规则仍保持禁用）"));
        formSection.appendChild(enableLbl);
      }

      const planBtn = el(doc, "button", state.plan ? "btn-secondary ext-mig-plan-trigger" : "btn-primary ext-mig-plan-trigger", state.plan ? "重新检查迁入计划" : "生成迁入计划与差异检查");
      planBtn.type = "button";
      planBtn.disabled = state.busy || (ins.kind === "chat" && !list.length);
      planBtn.addEventListener("click", () => void generatePlan());
      formSection.appendChild(planBtn);
      body.appendChild(formSection);

      if (state.plan) {
        const planBox = el(doc, "div", "ext-mig-plan-card");
        planBox.appendChild(el(doc, "strong", "", "迁入计划已就绪 · 请核对后确认"));
        if (ins.kind === "chat") {
          const engLbl = ENGINE_LABELS[state.plan.runtimeId] || state.plan.runtimeId;
          planBox.appendChild(el(
            doc,
            "p",
            "ext-mig-sub",
            `将向 ${engLbl} 作品迁入 ${(state.plan.branches || []).length} 条分支；完成后默认停在活跃存档。已有存档不会被修改，原始私有扩展会独立只读归档。`
          ));
          for (const br of state.plan.branches || []) {
            if (Array.isArray(br.warnings) && br.warnings.length) {
              renderDiagnosticsList(planBox, `分支 ${br.branchId} 差异提示`, br.warnings);
            }
          }
          if (state.plan.runtimeId === "agent-tavern") {
            planBox.appendChild(el(doc, "div", "ext-mig-note", "历史楼层将保持原样关闭（不伪造旧结算或旧记忆），自下一轮起由 Agent-Tavern 正常接管结算与记忆。"));
          }
        } else {
          const scopeDesc = state.plan.application === "draft-only"
            ? "仅写入所选作品的工坊草稿，尚未应用到正式作品，请稍后在工坊审核采纳。"
            : "将写入全局引擎配置库。";
          planBox.appendChild(el(doc, "p", "ext-mig-sub", `${scopeDesc}（共 ${Number(state.plan.itemCount || 0)} 项）`));
          if (state.plan.notice) {
            planBox.appendChild(el(doc, "div", "ext-mig-note", String(state.plan.notice)));
          }
        }
        body.appendChild(planBox);
      }
    } else if (state.step === "done" && state.commitResult) {
      const doneCard = el(doc, "div", "ext-mig-done-card");
      if (state.commitResult.kind === "chat") {
        const rec = state.commitResult.receipt;
        doneCard.appendChild(el(doc, "strong", "", "聊天记录已安全迁入"));
        doneCard.appendChild(el(
          doc,
          "p",
          "ext-mig-sub",
          `已导入 ${(rec.branches || []).length} 条分支并核对完整，可直接从最新活跃存档继续游玩。`
        ));
        if (rec.activationWarning) {
          doneCard.appendChild(el(doc, "div", "ext-mig-alert is-warn", "已核实活跃存档指针切换成功，切勿重复导入。"));
        }

        // AT optional memory preview (respects memoryExecution capability flag)
        const handoffs = (rec.branches || []).filter((b) => b && b.handoffId);
        if (handoffs.length) {
          const memBox = el(doc, "div", "ext-mig-section");
          memBox.appendChild(el(doc, "strong", "", "老对话记忆建议（独立查看）"));
          for (const br of handoffs) {
            const row = el(doc, "div", "ext-mig-mem-row");
            const prevData = state.memoryPreviews[br.handoffId];
            const headRow = el(doc, "div", "ext-mig-section-head");
            headRow.appendChild(el(doc, "span", "", `分支 ${br.branchId || br.sessionId}`));
            const viewBtn = el(doc, "button", "btn-secondary", prevData ? "刷新摘要预览" : "查看来源摘要");
            viewBtn.type = "button";
            viewBtn.disabled = state.busy;
            viewBtn.addEventListener("click", () => void loadMemoryPreview(br.handoffId, 0));
            headRow.appendChild(viewBtn);
            row.appendChild(headRow);
            if (prevData) {
              const action = prevData.action || "import";
              const canExecute = Boolean(capability.memoryExecution?.[action]);
              if (Array.isArray(prevData.items) && prevData.items.length) {
                for (const item of prevData.items) {
                  row.appendChild(el(doc, "div", "ext-mig-preview-text", `${item.floor ? `#${item.floor} ` : ""}${String(item.text || "")}${item.truncated ? "…" : ""}`));
                }
              } else {
                row.appendChild(el(doc, "div", "ext-mig-sub", action === "rebuild" ? "原存档未携带独立总结记忆，历史正文已完整迁入。" : "暂无来源摘要条目。"));
              }
              if (canExecute && !prevData.confirmedStatus) {
                const execBtn = el(doc, "button", "btn-primary", action === "rebuild" ? "确认补建长期记忆" : "确认导入来源摘要");
                execBtn.type = "button";
                execBtn.disabled = state.busy;
                execBtn.addEventListener("click", () => void confirmMemoryHandoff(br.handoffId, action));
                row.appendChild(execBtn);
              } else if (prevData.confirmedStatus) {
                row.appendChild(el(doc, "div", "ext-mig-note", "已受理记忆处理请求。"));
              } else {
                row.appendChild(el(
                  doc,
                  "div",
                  "ext-mig-note",
                  "本版支持查看老对话摘要预览，自动建档 / 补建长期记忆将在后续版本开放；您现在即可直接继续游玩，下轮起由 Agent-Tavern 自动记录新记忆。"
                ));
              }
            }
            memBox.appendChild(row);
          }
          doneCard.appendChild(memBox);
        }
      } else {
        const rec = state.commitResult.receipt;
        doneCard.appendChild(el(doc, "strong", "", "外部资产导入完成"));
        doneCard.appendChild(el(
          doc,
          "p",
          "ext-mig-sub",
          rec.application === "draft-only"
            ? "已写入指定作品的工坊草稿（尚未应用到正式作品），可前往工坊审核并采纳。"
            : "已写入全局引擎配置库并持久化。"
        ));
      }
      body.appendChild(doneCard);
    }

    dlg.appendChild(body);

    const foot = el(doc, "div", "modal-foot");
    if (state.step === "done" && state.commitResult?.kind === "chat") {
      const stayBtn = el(doc, "button", "btn-secondary", "留在书架");
      stayBtn.type = "button";
      stayBtn.addEventListener("click", close);
      const playBtn = el(doc, "button", "btn-primary", "立即继续游玩");
      playBtn.type = "button";
      playBtn.addEventListener("click", () => {
        const rec = state.commitResult.receipt;
        close();
        onCommitted({
          kind: "chat",
          runtimeId: rec.runtimeId,
          workId: rec.workId,
          sessionId: rec.activeSessionId
        });
      });
      foot.appendChild(stayBtn);
      foot.appendChild(playBtn);
    } else if (state.step === "done") {
      const doneBtn = el(doc, "button", "btn-primary", "完成");
      doneBtn.type = "button";
      doneBtn.addEventListener("click", () => {
        const res = state.commitResult;
        close();
        onCommitted(res);
      });
      foot.appendChild(doneBtn);
    } else {
      const cancelBtn = el(doc, "button", "btn-secondary", "取消");
      cancelBtn.type = "button";
      cancelBtn.disabled = state.busy;
      cancelBtn.addEventListener("click", close);
      foot.appendChild(cancelBtn);
      if (state.step === "inspect" && state.plan) {
        const commitBtn = el(
          doc,
          "button",
          "btn-primary",
          state.pendingUnknown
            ? "结果待核实（请先核对，勿重复提交）"
            : (state.inspected?.kind === "chat" ? "确认迁入存档" : "确认导入资产")
        );
        commitBtn.type = "button";
        commitBtn.disabled = state.busy || state.pendingUnknown;
        commitBtn.addEventListener("click", () => void commitPlan());
        foot.appendChild(commitBtn);
      }
    }
    dlg.appendChild(foot);
  }

  function open(options = {}) {
    disposed = false;
    openToken += 1;
    state = resetState(options.presetWork || null);
    const dlg = ensureDialog();
    render();
    if (!dlg.open) dlg.showModal();
    if (options.file) void inspectFile(options.file);
  }

  function close() {
    disposed = true;
    openToken += 1;
    if (dialog && dialog.open) dialog.close();
  }

  return Object.freeze({
    open,
    openWithFile(file, options = {}) { open({ ...options, file }); },
    close,
    getState: () => ({ ...state })
  });
}
