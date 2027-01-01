// Desktop and mobile share two help pages. Legacy tutorial links open the matching guide.

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const HELP_PAGES = Object.freeze([
  { id: "quickstart", label: "快速入门", shortLabel: "快速入门", subtitle: "选故事、发第一句、回到原档" },
  { id: "guides", label: "功能导览", shortLabel: "功能导览", subtitle: "游玩、制卡、DIY 与备份" }
]);

export const QUICKSTART_FAQS = Object.freeze([
  {
    id: "apikey",
    label: "API 密钥是什么？",
    q: "API 密钥是什么？去哪里获取？会怎么保存？",
    a: "API 密钥由你选择的模型服务商提供，用于验证请求和计费。先核对接口地址，再把密钥填进设置里的专用输入框。是否记住密钥以保存选项和结果为准。别把它贴进故事、角色卡或反馈。"
  },
  {
    id: "slow",
    label: "等太久 / 断网怕重复扣费？",
    q: "模型响应较慢或中途断网时，如何降低重复发送风险？",
    a: "「停止」会请求中止生成，已发出的请求仍可能计费。断网后先看原档末尾；有「重新核对」时先核对。看不出是否送达，就保留原文和请求号，核对服务商用量，不要重复发送。"
  },
  {
    id: "blank",
    label: "导卡后要调很多参数吗？",
    q: "导入一张角色卡后，开聊前需要调很多复杂参数吗？",
    a: "先沿用原卡的开场和默认设置。若原卡另附世界书，导入时核对配套文件。先试看一轮，确认角色回应、按钮和数值变化，再决定要调哪一项。"
  },
  {
    id: "blackstrip",
    label: "复杂卡变黑条或按钮没反应？",
    q: "遇到重前端复杂卡出现黑条、空白或按钮无响应怎么办？",
    a: "先看「卡内交互与渲染」里有没有受限提示。只有了解脚本来源和访问目标时才放行。能读到正文不代表按钮已生效；先核对上一条操作的结果，别反复点击。"
  }
]);

export const TUTORIAL_TOPICS = Object.freeze([
  { id: "cardcraft", label: "制卡与改卡" },
  { id: "diy", label: "玩家 DIY" }
]);

export const OVERVIEW_CATEGORIES = Object.freeze([
  { id: "map", label: "常用入口" },
  { id: "engines", label: "选择引擎" },
  { id: "memory", label: "记忆与手记" },
  { id: "workshop", label: "工坊与分组" },
  ...TUTORIAL_TOPICS,
  { id: "safety", label: "插件与备份" }
]);

export const WORKSHOP_SLASH_COMMANDS = Object.freeze([
  { cmd: "/goal", desc: "设定改卡目标，先核对可改范围和停止条件" },
  { cmd: "/grill", desc: "请助手先追问人物动机和剧情冲突" },
  { cmd: "/play", desc: "打开试玩检查，开始前核对版本和模型用量" },
  { cmd: "/audit", desc: "检查世界书占用和触发词" },
  { cmd: "/learn", desc: "记录一条希望沿用的写作偏好" },
  { cmd: "/extract", desc: "选择小说片段，核对要提取的人物和设定" }
]);

export function createInitialHelpState(partial = {}) {
  const topic = TUTORIAL_TOPICS.some((t) => t.id === partial.tutTopic) ? partial.tutTopic : "cardcraft";
  const page = partial.page === "tutorials" || partial.page === "overview" ? "guides" : partial.page;
  const category = partial.page === "tutorials" ? legacyGuideCategory(partial.tutTopic) : partial.ovCat;
  return {
    page: HELP_PAGES.some((p) => p.id === page) ? page : "quickstart",
    qsDone: {
      s1: Boolean(partial.qsDone?.s1),
      s2: Boolean(partial.qsDone?.s2),
      s3: Boolean(partial.qsDone?.s3)
    },
    qsFaq: QUICKSTART_FAQS.some((f) => f.id === partial.qsFaq) ? partial.qsFaq : "apikey",
    ovCat: OVERVIEW_CATEGORIES.some((c) => c.id === category) ? category : "map",
    tutTopic: topic,
    copiedCmd: String(partial.copiedCmd || "")
  };
}

export function renderQuickstartHTML(helpState = {}, { mascotSrc = "", showJumpActions = true } = {}) {
  const st = createInitialHelpState(helpState);
  const curFaq = QUICKSTART_FAQS.find((f) => f.id === st.qsFaq) || QUICKSTART_FAQS[0];

  return `
    <div class="rph-help-root" data-help-page="quickstart">
      <div class="rph-help-hero">
        ${mascotSrc ? `<img src="${esc(mascotSrc)}" alt="小堡新手向导" class="rph-help-hero-mascot">` : ""}
        <div class="rph-help-hero-body">
          <h3 class="rph-help-h1">Roleplay Harness：从第一句话开始</h3>
          <p class="rph-help-lead">只想读开场？先去「作品」选故事。想让角色回应，再配模型。发送时，服务商会收到你的话和这局所需的故事内容，一轮可能产生多次费用。</p>
        </div>
      </div>

      <div class="rph-help-sec-title">开启第一局</div>
      <div class="rph-help-steps">
        <div class="rph-help-step-card ${st.qsDone.s1 ? "is-done" : ""}">
          <div class="rph-help-step-head">
            <label class="rph-help-check">
              <input type="checkbox" data-help-done="s1" ${st.qsDone.s1 ? "checked" : ""}>
              <span>第 1 步 · 选好回话的模型</span>
            </label>
            ${showJumpActions ? `<button type="button" class="rph-help-btn rph-help-btn--primary" data-help-act="jump-settings" data-val="models">去配模型 →</button>` : ""}
          </div>
          <p class="rph-help-desc">打开<strong>设置 → 模型与密钥</strong>，按服务商说明核对接口地址，填入密钥并保存，再添加模型。连接检查通过不代表选中的模型一定能回复。</p>
        </div>

        <div class="rph-help-step-card ${st.qsDone.s2 ? "is-done" : ""}">
          <div class="rph-help-step-head">
            <label class="rph-help-check">
              <input type="checkbox" data-help-done="s2" ${st.qsDone.s2 ? "checked" : ""}>
              <span>第 2 步 · 选故事和开场</span>
            </label>
            ${showJumpActions ? `<button type="button" class="rph-help-btn" data-help-act="jump-nav" data-val="works">去作品库 →</button>` : ""}
          </div>
          <p class="rph-help-desc">在「作品」点封面，第一次玩选开场、开新档。书架空着时，可以导入有权使用的 <strong>PNG、JSON 或 CHARX</strong> 角色卡。想接着昨天玩，选已有存档和分支。</p>
        </div>

        <div class="rph-help-step-card ${st.qsDone.s3 ? "is-done" : ""}">
          <div class="rph-help-step-head">
            <label class="rph-help-check">
              <input type="checkbox" data-help-done="s3" ${st.qsDone.s3 ? "checked" : ""}>
              <span>第 3 步 · 自己决定下一句</span>
            </label>
            ${showJumpActions ? `<button type="button" class="rph-help-btn" data-help-act="jump-nav" data-val="play">去游玩页 →</button>` : ""}
          </div>
          <div class="rph-help-mini-grid">
            <div class="rph-help-mini"><strong>先看发给谁</strong><span>核对输入框旁的模型名。若主笔和后台另有分配，也要逐项确认。去向不明就先别发。</span></div>
            <div class="rph-help-mini"><strong>说一句，做一件事</strong><span>例如：我收起信，问掌柜：“你认得这枚邮戳吗？”写好后点一次发送。</span></div>
            <div class="rph-help-mini"><strong>想换个选择</strong><span>若楼层提供分叉，可从那里另开一支。核对新分支和末尾对话，再发不同的行动。</span></div>
            <div class="rph-help-mini"><strong>下次接着玩</strong><span>等这轮处理完，记下存档名和最后一句。下次从「作品」选同一档，看到那句话再继续。</span></div>
          </div>
        </div>

        <div class="rph-help-step-card">
          <div class="rph-help-step-head"><strong>常见问题</strong></div>
          <div class="rph-help-pills">
            ${QUICKSTART_FAQS.map((faq) => `<button type="button" class="rph-help-btn ${st.qsFaq === faq.id ? "rph-help-btn--primary" : ""}" data-help-act="qs-faq" data-val="${esc(faq.id)}">${esc(faq.label)}</button>`).join("")}
          </div>
          <div class="rph-help-faq-box">
            <strong>${esc(curFaq.q)}</strong>
            <p>${esc(curFaq.a)}</p>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderGuidesHTML(helpState = {}) {
  const st = createInitialHelpState(helpState);
  let body = "";

  if (st.ovCat === "map") {
    body = `
      <div class="rph-help-card-grid">
        <div class="rph-help-feature"><strong>游玩（故事主舞台）</strong><p>沉浸阅读与续写对话。支持多开场选择、重说/编辑/分叉、自由切换三套官方主题（海雾清岚 / 书卷晴光 / 矿石画廊）及浅色/深色/跟随系统。</p></div>
        <div class="rph-help-feature"><strong>作品（个人书架）</strong><p>管理全部本机作品。支持导入 PNG/JSON/CHARX 角色卡、搜索与分组管理、导出分享，以及查看每部作品下的存档与分支。</p></div>
        <div class="rph-help-feature"><strong>记忆</strong><p>查看本局经历，写下自己的推理，或单独设置跨作品使用的偏好。</p></div>
        <div class="rph-help-feature"><strong>工坊</strong><p>选一部作品，手动改稿或请助手提建议。先核对改动，再试玩和采用。</p></div>
        <div class="rph-help-feature"><strong>分享与备份</strong><p>分享前核对文件里是哪一稿。给自己留底的私人备份可能含有不适合公开的内容，请分开保管。</p></div>
        <div class="rph-help-feature"><strong>引擎与插件</strong><p>调整玩法和模型分工，或按需开启翻译、剧情配图等功能。</p></div>
      </div>
    `;
  } else if (st.ovCat === "engines") {
    body = `
      <div class="rph-help-stack">
        <div class="rph-help-feature">
          <div class="rph-help-feature-head"><strong>SillyTavern（ST · 原味高保真）</strong><span class="rph-help-badge is-accent">默认推荐 · 适合酒馆重前端大卡</span></div>
          <p>带着熟悉的酒馆角色卡来，先用 <strong>ST（默认推荐）</strong>。选原来的开场，试一处互动，看看下一轮还记不记得这次选择。</p>
        </div>
        <div class="rph-help-feature">
          <div class="rph-help-feature-head"><strong>Agent-Tavern（AT · 长局增强 · Beta）</strong><span class="rph-help-badge is-ok">Beta · 按需查阅设定</span></div>
          <p>想让主笔查阅设定、另行结算状态时可以试用。检查后台模型的分配：写正文、整理记忆和更新状态可能分别计费。</p>
        </div>
        <div class="rph-help-feature">
          <div class="rph-help-feature-head"><strong>LWN · 活世界技术预览</strong><span class="rph-help-badge is-warn">适合多角色群像与限知推理</span></div>
          <p>适合尝试多角色群像。例如把消息只告诉一人，离开后再问另一人，看他能从哪里得知这件事。先用独立存档体验。</p>
        </div>
      </div>
    `;
  } else if (st.ovCat === "memory") {
    body = `
      <div class="rph-help-stack">
        <div class="rph-help-feature"><strong>回顾这局发生了什么</strong><p>先看作品、存档与分支，再核对剧情记忆。发现摘要和对话不符，回原楼看当时说了什么。</p></div>
        <div class="rph-help-feature"><strong>给自己留一条线索</strong><p>把猜测写进私人手记。想让模型参考时再勾选「让 AI 记住」。取消后不能收回之前已发给服务商的内容。</p></div>
        <div class="rph-help-feature"><strong>跨作品保留写作偏好</strong><p>适合写“对白简短一些”。某个角色的秘密只留在对应故事里，不要写成通用偏好。</p></div>
      </div>
    `;
  } else if (st.ovCat === "workshop") {
    body = `
      <div class="rph-help-stack">
        <div class="rph-help-feature"><strong>先认清手里的稿子</strong><p>在工坊用「创作库」找新建草稿，用「作品库」找已有作品。遇到同名卡，核对引擎、开场和当前版本。</p></div>
        <div class="rph-help-feature"><strong>请助手只改一处</strong><p>先选对作品与对话，确认允许助手做什么。要限制到某个分区，在手编页选好范围。能查阅旧对话，不等于这次已经带上旧附件。</p></div>
        <div class="rph-help-feature"><strong>保存工作稿，先试玩</strong><p>修改已有 ST 或 AT 作品时，保存的是工作稿。若把开场从东门改到西门，先在试玩里问“我们在哪碰头？”确认用的是新稿，再决定是否采用。</p></div>
        <div class="rph-help-feature"><strong>更新原作和同步旧档分开做</strong><p>采用时选「更新原作」才会改动原作；想保留两份就选另建。没有更新入口时先保留工作稿。旧档仍用原版本，要跟进新版，从目标存档打开工坊，预览差异后再同步。</p></div>
        <div class="rph-help-feature"><strong>回滚前先确认里程碑已保存到本机</strong><p>标为「仅会话」的快照会在刷新后丢失。需要保留当前改动时，先确认有对应的已保存里程碑，再回滚。</p></div>
        <div class="rph-help-feature"><strong>分享前核对导出的版本</strong><p>从作品库导出的卡片可能取自已保存的工作稿，和正在游玩的版本不同。先在独立位置重新导入，核对正文和附带材料，再分享。</p></div>
      </div>
    `;
  } else if (TUTORIAL_TOPICS.some((topic) => topic.id === st.ovCat)) {
    body = renderPracticalGuide(st);
  } else {
    body = `
      <div class="rph-help-stack">
        <div class="rph-help-feature"><strong>开插件前看权限</strong><p>先看插件要读哪些消息、会联系哪个服务。翻译、联网查资料或剧情配图可能另行发送内容或收费，只开启需要的项目。</p></div>
        <div class="rph-help-feature"><strong>想改状态，先留一条分支</strong><p>如果作品支持「风灵月影修改器」，先确认正在操作哪一档。一次只改一项，下一轮再看数值和剧情是否一致。</p></div>
        <div class="rph-help-feature"><strong>隔离边界、便携包与整机换机</strong><p>① 卡片隔离环境不接收明文 API 密钥、宿主机无关本地文件与其他作品存档；② 卡片自动发消息等可能触发模型调用的入口提供独立放行开关；③ 「设置 → 数据备份」的 <code>.zip</code> 便携包仅含作品、游戏快照与可迁移界面偏好（不含引擎预设、作者应用独立数据库或活世界整库）；④ 整机换机请先保留原库、保存编辑并排空任务，使用桌面「离线维护 → 整库备份… / 还原整库…」（<code>.rphx</code>，同工作区替换不合并、先另备目标、未加密、不含密钥或全局信任）或 Android 原生「备份与修复 → 导出整库维护快照 / 从维护快照还原」。</p></div>
      </div>
    `;
  }

  return `
    <div class="rph-help-root" data-help-page="guides">

      <h3 class="rph-help-h1">功能导览</h3>

      <div class="rph-help-pills">
        ${OVERVIEW_CATEGORIES.map((cat) => `<button type="button" class="rph-help-btn ${st.ovCat === cat.id ? "rph-help-btn--primary" : ""}" data-help-act="ov-cat" data-val="${esc(cat.id)}">${esc(cat.label)}</button>`).join("")}
      </div>
      ${body}
    </div>
  `;
}

function renderPracticalGuide(st) {
  if (st.ovCat === "cardcraft") {
    return `
      <article class="rph-help-article">
        <h4>1. 世界书怎么写，才不乱触发也不漏触发？</h4>
        <ul>
          <li><strong>常驻条目只放“每轮必守的底色”</strong>：核心世界规则、主要人物关系与文风边界保持精炼，避免把大量背景设定全部设为常驻占用上下文。</li>
          <li><strong>关键词避开高频单字</strong>：避免用「雨」「夜」「钱」等日常单字作触发词，改用「暴雨封航」「旧账本」等专有短语，显著减少无关对话误触发。</li>
          <li><strong>按主题整理条目</strong>：人物、地点、事件线分清结构，上百条设定也能快速定位和修订。</li>
        </ul>
        <h4>2. 让玩家接得住第一句</h4>
        <p>先写眼前的动作，再留一个选择：“掌柜认出了信封上的邮戳，把干布递给你。要拆信吗？”别替玩家写下“我决定拆开它”。</p>
        <p>请助手改卡时可以这样说：“只改第一段开场，保留信封和邮戳，不替我拆信。”对照改前和改后的文字，不满意就退回提案，再说明想保留哪句。</p>
        <h4>3. 工坊指令速查</h4>
        <p>先打开要改的作品，在这张卡的命令菜单里选择指令，核对材料和权限再发送。在通用 Agent 里粘贴指令会按普通消息发送，可能产生模型费用。</p>
        <div class="rph-help-cmd-list">
          ${WORKSHOP_SLASH_COMMANDS.map((item) => `<button type="button" class="rph-help-cmd" data-help-act="copy-cmd" data-val="${esc(item.cmd)}"><code>${esc(item.cmd)}</code><span>${esc(item.desc)}</span></button>`).join("")}
        </div>
        ${st.copiedCmd ? `<div class="rph-help-copy-toast">已复制指令：<code>${esc(st.copiedCmd)}</code>。请在目标作品中使用。</div>` : ""}
      </article>
    `;
  }
  return `
      <article class="rph-help-article">
        <h4>1. 分开选主笔和后台模型</h4>
        <p>在游玩页点模型名，核对默认模型、后台模型和单独指定的岗位。比如想换叙述风格，先看主笔用的是谁；只换默认模型，单独指定的主笔可能不会变。</p>
        <h4>2. 角色忘记约定？查看发给 AI 的内容</h4>
        <p>要核对模型收到的内容，先在「实际请求」开启记录，再发下一问。只查看当前分支保留的记录（最多 64 笔、合计 16 MiB），单笔过大可能不留正文。模拟预览不能证明实际发出了什么。</p>
        <h4>3. 比较两种玩法</h4>
        <p>保留原来的 ST 作品和存档。若作品详情提供另建 <strong>Agent-Tavern（AT · Beta）</strong> 版本的入口，用新档选相同开场，问同一个问题。比较回复、状态变化和用量，不把旧进度当成已迁入。</p>
      </article>
    `;
}

function legacyGuideCategory(topic) {
  if (topic === "philosophy") return "engines";
  if (topic === "future") return "map";
  return topic === "diy" ? "diy" : "cardcraft";
}

export function renderTutorialsHTML(helpState = {}) {
  return renderGuidesHTML({ ...helpState, page: "guides", ovCat: legacyGuideCategory(helpState.tutTopic) });
}

export function renderHelpPageHTML(page, helpState = {}, options = {}) {
  const key = String(page || helpState.page || "quickstart");
  if (key === "guides" || key === "overview") return renderGuidesHTML(helpState);
  if (key === "tutorials") return renderTutorialsHTML(helpState);
  return renderQuickstartHTML(helpState, options);
}
