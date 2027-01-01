import { markModelInvocation } from './play-model-invocation.mjs';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { join } from 'node:path';
import { createContextInsightService, parseUsage } from '../context-insight-plugin/index.mjs';
import { createWebResearchService, createWebResearchCache, createWebResearchSettings } from '../web-research-plugin/index.mjs';
import { createVisionBridgeSettings, createVisionBridgeService } from '../vision-bridge-plugin/index.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

export const RP_CHAT_VISION_PROMPT = `请以克制、精准的文学观察者口吻描述这张玩家发送的图片，供文字角色扮演模型理解并接戏：
1. 先用 2–3 句概括核心画面（人物/神态/动作/服饰/环境光影与氛围）；
2. 若图中有清晰可见的文字、物品细节或界面信息，逐条准确列出（不要臆造看不清的字）；
3. 严禁代角色发言或替剧情做决定，只交付客观画面证据。`;

export const WORKSHOP_UI_AUDIT_PROMPT = `你是严格但公允的桌面/手机 RP 客户端视觉验收员。请审视这张角色卡隔离试玩实拍截图，只报告真实肉眼可见的缺陷，输出结构化 JSON（summary, uiIssues[]）：
重点检查 6 项：
1. 是否出现大面积白屏、纯黑屏、或只有 80px 空白占位框；
2. 是否存在深底黑字 / 浅底白字等严重对比度不可读问题；
3. 是否有文字、卡片或按钮被左右裁切、叠字遮挡或撑出异常双滚动条；
4. 是否有未渲染的原始代码外露（如 <style>、<gametxt>、\`\`\` 围栏、JS 拼接串、JSON 变量数组或思考过程）；
5. 是否有重复渲染的两个相同状态栏/开场框；
6. 整体排版是否整洁、按钮与文字层次是否清楚。
注意：尊重作者原本的美术风格（如克苏鲁暗黑、羊皮纸复古、赛博霓虹），不要因为个人审美偏好随意给正常设计挑刺。`;

export const WORKSHOP_RESEARCH_PROMPT = `当你协助作者制作同人卡或历史考据卡、且作者已开启工坊联网查资料授权时，可使用 web_search / web_fetch 核实原作人物关系、经典台词风格、时间线与专有名词：
- 提取资料后必须整理成精炼、可直接入卡的世界书条目或角色设定草案，禁止整段照抄百科排版垃圾文本；
- 若资料存在不同版本（如动画版 vs 小说原著），先简短告知作者并询问采信哪一版，再生成提案。`;

export const PLAY_RESEARCH_PROMPT = `你拥有只读联网资料查阅工具（web_search / web_fetch），但必须严格遵守以下游玩纪律：
1. 【本地优先，绝不乱搜】优先使用角色卡世界书、当前记忆档案与上文剧情。只有当玩家提到了冷门原作设定、具体历史事件、真实地理/器物细节，且本地资料中完全找不到、硬编会导致明显 OOC 时，才允许按需调用一次查证。日常抒情、情感对话、纯原创情节严禁调用。
2. 【同人防剧透铁律（当防剧透模式开启）】你只能提取与当前时间线相符的客观基础设定（人物外貌/性格底色、组织架构、招式名称、地点风貌、历史背景）。严禁把原作后续尚未发生的死亡、背叛、黑化、隐藏身世揭晓或大结局剧透带入当前角色认知或旁白暗示中。
3. 【自然融入，禁止出戏】查到的资料必须转化为符合当前叙事视角与文风的描写，禁止在正文中出现“根据维基百科/搜索结果显示/网页链接”等破坏沉浸感的词句。
4. 【单轮克制】每轮最多检索 1–2 次；若联网不可用或超时，直接顺应现有设定自然推进，不向玩家报错抱怨。`;
export const WORKSHOP_TRIAL_PROMPT = `你是工坊的「实机试玩代理」，拥有 trial_browser_* 隔离浏览器实玩工具。请严格采用【双层测试模式】执行试玩：

【第一层：作者任务优先（自由深度实玩，不设死板轮数限制）】
- 优先完整执行作者在对话中提出的全部试玩要求（例如：“把捏人流程完整走一遍”、“连续玩 6 轮测属性和背包算账”、“把全部开场白和状态栏按钮逐个点透”、“故意走作死路线看惩罚机制”、“切深色主题和手机窄屏看排版”等）。
- 如果作者只说了笼统的“帮我试玩看看有没有问题”，再由你自主按真实玩家节奏探索：走通核心开局交互、点测主要卡内按钮/标签页、推进 3–5 轮真实剧情并检查状态变化。

【第二层：全程常驻的基础体检底线（无论作者让你测什么，每一步都顺带自动盯死）】
1. 控制台 JS 报错、未捕获异常、接口 HTTP 400/500 报错；
2. 白屏、纯黑屏、80px 空白占位框或正文被意外清空；
3. 深底黑字 / 浅底白字等不可读对比度；
4. 画面裁切、卡片左偏、文字叠压或异常内部滚动条；
5. 原始代码/标签泄露（<style>、<gametxt>、\`\`\` 围栏、JS 拼接串、思考链、变量 JSON 数组）或重复副框；
6. 看似能点但无任何状态/画面变化的假按钮或死按钮。

【执行纪律与汇报】
- 全程用 trial_browser_audit 与必要时的 trial_browser_screenshot_inspect 拿真实页面/截图证据，严禁靠脑补声称“正常”；尊重作者原本美术风格，不按个人偏好乱挑刺。
- 试玩结束必调用 trial_browser_close 释放预览窗口。
- 汇报只讲三件事：① 作者指定测项的逐项真实结果；② 顺带抓到的基础底线缺陷（附复现步骤/报错原文/截图位置）；③ 可直接确认落盘的修改方案。`;

/** Desktop provider inputTokens excludes cache reads; the insight denominator includes them. */
export function insightUsageMetrics(usage, protocol) {
  if (!usage || typeof usage !== 'object') return null;
  if (Object.hasOwn(usage, 'inputTokens')) {
    if (usage.inputTokens == null || usage.outputTokens == null) return null;
    return parseUsage({ promptTokens: usage.inputTokens + (usage.cacheReadTokens ?? 0)
      + (protocol === 'anthropic' ? usage.cacheWriteTokens ?? 0 : 0),
      cachedTokens: usage.cacheReadTokens ?? undefined, completionTokens: usage.outputTokens }, { preserveMissingCache: true });
  }
  if ((usage.promptTokens ?? usage.prompt_tokens ?? usage.input_tokens) == null
    || (usage.completionTokens ?? usage.completion_tokens ?? usage.output_tokens) == null) return null;
  return parseUsage(usage, { preserveMissingCache: true });
}

export function createSecondWavePluginServices({ dataRoot, modelWindows, credentialReference,
  visionFetchImpl, webFetchImpl, webLookupImpl } = {}) {
  const contextInsightService = createContextInsightService({ dataRoot, modelWindows });
  let webCache, cacheDb, webResearchService, researchSettings;
  try {
    webCache = createWebResearchCache({ dataRoot });
    // The accepted cache owns fetch/deduplication; the host adds the requested management RPCs.
    cacheDb = openSqlite(join(dataRoot, 'web-research-plugin', 'cache.sqlite'));
    researchSettings = createWebResearchSettings({ dataRoot });
    const settings = { ...researchSettings, authorize(context) {
      if (context.scene === 'settings-diagnostic') return researchSettings.read().enabled ? { allowed: true }
        : researchSettings.authorize(context);
      return researchSettings.authorize(context);
    } };
    webResearchService = createWebResearchService({ dataRoot, settings, cache: webCache, credentialReference,
      fetchImpl: webFetchImpl, lookupImpl: webLookupImpl });
    const visionBridgeSettings = createVisionBridgeSettings({ dataRoot, credentialReference });
    const rawVision = createVisionBridgeService({ settings: visionBridgeSettings, dataRoot,
      credentialReference, fetchImpl(...args) {
        markModelInvocation();
        return (visionFetchImpl ?? globalThis.fetch)(...args);
      } });
    const visionLifetime = new AbortController();
    const visionBridgeService = { analyzeImage: input => rawVision.analyzeImage({ ...input,
      ...(input.prompt === undefined && input.purpose === 'workshop-ui-audit' ? { prompt: WORKSHOP_UI_AUDIT_PROMPT } : {}),
      signal: input.signal ? AbortSignal.any([input.signal, visionLifetime.signal]) : visionLifetime.signal }) };
    const readResearch = async () => {
      const settings = webResearchService.settings.read();
      const key = settings.credentialReference ? await credentialReference.describe(settings.credentialReference) : null;
      webCache.prune();
      return { ...settings, keyState: key?.configured ? 'configured' : 'unconfigured',
        cacheCount: cacheDb.prepare('SELECT COUNT(*) AS count FROM research_cache').get().count };
    };
    const webResearchRpc = {
      readSettings(input) { fields(input, []); return readResearch(); },
      async saveSettings(input) {
        const { key, retention, clearKey, ...patch } = input;
        fields(input, ['enabled', 'preferredWebsites', 'mode', 'wikiSource', 'wikiLanguage', 'wikiEndpoint', 'provider', 'endpoint',
          'allowPlayDefault', 'allowWorkshop', 'antiSpoilerMode', 'cacheTtlMs', 'timeoutMs', 'maxBytes', 'maxRedirects',
          'key', 'retention', 'clearKey']);
        if (key !== undefined && clearKey === true) throw hostError('WEB_CONFIG', '保存与清除密钥不能同时执行');
        if (retention !== undefined && !['process', 'machine'].includes(retention)) throw hostError('WEB_CONFIG', '密钥保留方式无效');
        // Validate configuration before changing credentials; settings.save validates atomically.
        const current = webResearchService.settings.save(patch);
        const providerRef = `web-research:${current.provider}`;
        if (key !== undefined) {
          await credentialReference.set(providerRef, key, retention ?? 'process');
          webResearchService.settings.save({ credentialReference: providerRef });
        } else if (clearKey === true && current.credentialReference) {
          await credentialReference.clear(current.credentialReference);
          if (current.credentialReference !== providerRef) {
            await credentialReference.clear(providerRef).catch(() => {});
          }
          webResearchService.settings.save({ credentialReference: '' });
        } else if (patch.provider !== undefined && current.credentialReference && current.credentialReference !== providerRef) {
          const nextDesc = await credentialReference.describe?.(providerRef).catch(() => null);
          webResearchService.settings.save({ credentialReference: nextDesc?.configured ? providerRef : '' });
        }
        return readResearch();
      },
      async grantWork(input) {
        fields(input, ['runtimeId', 'workId', 'allowed']);
        if (input.allowed === null) {
          if (typeof input.runtimeId !== 'string' || !input.runtimeId || input.runtimeId.includes(':')
            || typeof input.workId !== 'string' || !input.workId || input.workId.includes(':')) throw hostError('WEB_CONFIG', '单卡身份无效');
          const grants = webResearchService.settings.read().perWorkGrants;
          delete grants[`${input.runtimeId}:${input.workId}`];
          webResearchService.settings.save({ perWorkGrants: grants });
        } else webResearchService.settings.grantWork(input.runtimeId, input.workId, input.allowed);
        return readResearch();
      },
      clearCache(input) { fields(input, []); return { cleared: cacheDb.prepare('DELETE FROM research_cache').run().changes }; },
      testSearch(input) {
        fields(input, ['query', 'maxResults', 'domainHint']);
        // A settings diagnostic is explicitly authorized by the enabled switch, independent of play grants.
        return webResearchService.search(input, { scene: 'settings-diagnostic' });
      },
    };
    const visionBridgeRpc = {
      readSettings(input) { fields(input, []); return visionBridgeSettings.read(); },
      saveSettings: input => visionBridgeSettings.save(input),
      async clearKey(input) {
        fields(input, []); const settings = await visionBridgeSettings.load();
        if (settings.credentialReference) await credentialReference.clear(settings.credentialReference);
        return visionBridgeSettings.read();
      },
      testAnalyze(input) {
        fields(input, ['dataUrl', 'mimeType', 'purpose', 'prompt']);
        const purpose = input.purpose ?? 'rp-chat';
        return visionBridgeService.analyzeImage({ ...input, purpose,
          ...(purpose === 'rp-chat' && input.prompt === undefined ? { prompt: RP_CHAT_VISION_PROMPT } : {}) });
      },
    };
    let closed = false;
    return { contextInsightService, webResearchService, visionBridgeSettings, visionBridgeService,
      webResearchRpc, visionBridgeRpc,
      cancel() { visionLifetime.abort(hostError('VISION_BRIDGE_CANCELLED', '桌面宿主已关闭')); },
      close() {
        if (closed) return; closed = true;
        visionLifetime.abort(hostError('VISION_BRIDGE_CANCELLED', '桌面宿主已关闭'));
        webResearchService.close(); webCache.close(); researchSettings.close(); cacheDb.close(); contextInsightService.close();
      } };
  } catch (error) {
    webResearchService?.close(); if (!webResearchService) { webCache?.close(); researchSettings?.close(); }
    cacheDb?.close(); contextInsightService.close();
    throw error;
  }
}

export function createSecondWaveModelPort({ model, contextInsightService, webResearchService }) {
  let readUsageContext = () => null;
  const resolveModelProtocol = async selection => {
    const settings = await model.settings?.read?.();
    return settings?.value?.providers?.find(row => row.id === selection?.provider)?.protocol;
  };
  const resolveContextWindow = async selection => {
    if (typeof model.resolveContextWindow === 'function') return model.resolveContextWindow(selection);
    const catalog = await model.settings?.readCatalog?.();
    const group = catalog?.value?.groups?.find(row => row.id === selection?.provider);
    const descriptor = group?.models?.find(row => row.id === selection?.model);
    if (descriptor?.contextWindow) return descriptor.contextWindow;
    const settings = await model.settings?.read?.();
    const provider = settings?.value?.providers?.find(row => row.id === selection?.provider);
    const item = provider?.models?.find(row => typeof row === 'object' && row.id === selection?.model);
    return item?.contextWindow ?? provider?.contextWindow ?? model.contextWindow ?? null;
  };
  const captureCard = input => {
    const card = input.usageContext?.card ?? readUsageContext()?.card;
    return card && { ...card };
  };
  const record = async (card, input, usage, elapsedMs, protocol) => {
    if (!card) return false;
    const metrics = insightUsageMetrics(usage, protocol ?? await resolveModelProtocol(input.modelSelection));
    if (!metrics) return false;
    const scene = input.contextInsight?.scene ?? { sillytavern: 'st', 'agent-tavern': 'at', 'cooperative-rp-runtime': 'lw' }[card.runtimeId];
    if (!scene) return false;
    contextInsightService.recordTurnUsage({ scope: { ...card, branchId: card.branchId ?? 'main', scene },
      ...metrics, modelId: input.modelSelection.model, latencyMs: elapsedMs,
      contextWindow: await resolveContextWindow(input.modelSelection),
      ...(input.contextInsight?.context ? { context: input.contextInsight.context } : {}),
      ...(input.contextInsight?.segments ? { segments: input.contextInsight.segments } : {}),
      ...(input.contextInsight?.events ? { events: input.contextInsight.events } : {}),
      ...(scene === 'lw' ? { role: input.contextInsight?.role ?? 'assist' } : {}) }, input);
    return true;
  };
  return { ...model, webResearchService, readUsageContext: () => readUsageContext(), resolveContextWindow, resolveModelProtocol,
    bindUsageContext(read) { readUsageContext = read; model.bindUsageContext?.(read); },
    transport: { ...model.transport,
      async run(input) {
        const card = captureCard(input);
        let recorded = false; const started = performance.now();
        const reply = await model.transport.run({ ...input, onModelUsage: async entry => {
          if (await record(card, { ...input, messages: entry.messages ?? input.messages }, entry.usage, entry.elapsedMs, entry.protocol)) recorded = true;
          await input.onModelUsage?.(entry);
        } });
        if (!recorded) recorded = await record(card, input, reply?.receipt?.usage ?? reply?.usage, performance.now() - started);
        if (recorded && reply?.receipt && typeof reply.receipt === 'object') reply.receipt.contextInsightRecorded = true;
        return reply;
      },
      ...(model.transport.stream ? { async *stream(input) {
        const card = captureCard(input), started = performance.now();
        let usage, finish;
        for await (const event of model.transport.stream(input)) {
          // Some transports send a final usage-only packet. Consumers stop at finish.
          if (event.type === 'finish') { finish = event; continue; }
          if (event.type === 'usage' && insightUsageMetrics(event.usage)) usage = event.usage;
          yield event;
        }
        if (usage) await record(card, input, usage, performance.now() - started);
        if (finish) yield finish;
      } } : {}),
    } };
}
