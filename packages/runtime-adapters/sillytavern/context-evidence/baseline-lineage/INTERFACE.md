# ST renderer baseline lineage 私有接口

本件在 build-only source 接合后，证明本地真实 Generate 原 chat row 到该次实际序列化 baseline 请求的完整原文祖先。不是保存/Node ref/content revision/final lease 证明。

## 构造与安装

createStBaselineLineageOwner({readCurrent,onPrepared}) 由真实 same-child constructor 构造；原 script.js 的 installStBaselineLineageOwner(owner) 安装该品牌对象，返回只退休本安装的函数。没有 window getter、HTTP、main RPC 或 JSON grant。

readCurrent(input) 同步返回 {operation,document,request,chat,signal,assertCurrent}；前三项为本地真实私有对象，chat 必须是此次 Generate 的原数组，signal 是原生成 signal，assertCurrent 同步返回 true。对象关联不是公开 token；缺/false/异步无资格，错误原样传播。input={chat,signal,type,depth,dryRun} 在 chat[0] 首变换之前读取。每次 Generate 独立 handle，原合法每个 sendOpenAIRequest 尝试独立 attempt；重试/工具子请求不复用 attempt。

## 原函数贯穿

原 Generate 首次替换前捕获真实引用与 mes。原 map 的已核 unchanged 输出继承；regex/附件/宏变值则失根。reasoning 重构、未知 interceptor clone/replacement 不继承。真实 setOpenAIMessages(coreChat,undefined,handle) 传数组关联；role 不改变原文字，明确 name prefix 仅移动完整 span，CR 删除失根。Prompt/preparePrompt/Message/getChat 两出口沿已根对象继承；preparePrompt 宏改文失根。ensureContentIsArray 仅继承原真实 text block，不对内容数组做文本搜索。

Prompt-ready / Generate-after-data / settings-ready 之后的实际 sendOpenAIRequest 创建 attempt。onPrepared(publication,data) 在唯一原 JSON.stringify 前同步调用；publication.status=pending 时 spans 为空。callback 可改变原发送对象，发送仍用其真实结果，但被改/替换的本笔 lineage 不补签。原 JSON.stringify 只执行一次；其结果可解析时仅用于核完整最终值。成功编码包括undefined，原样交发送，观察不成只unknown/spans空；成功才finalized。callback/序列化冻结 Error 保同对象，不再次 publish/fetch。

私有 publication: status、attempt、encodedBody、spans getter。spans 为 {row,rawText,messageIndex,path,start,end}，UTF-16，path 指实际 messages 文本字段；仅完整原 mes。不是可运输 DTO，不供秘密/header/config。callback 自己若选择保 data/body，须遵守 owner-private 记录权限。

## 限制和验收

只传祖先，不重建根。无品牌 clone/同 ID/同文本、injection/summary/snippet、system squash 和未知 provider 重构均 unknown。行被改后即使新对象同文也不搜索授根。省略/false builder 返回原 body、无新增调用。

rendererAncestryReady当前false等待原reviewer回验；rendererImplementationReady仅局部原函数旅程；finalNativeCoverageConnected=false，actualInstalled=false，capability=false。Node 原 saved proof/content ref/final lease 由父后继整件接线，本件不兑现。

范围：本目录、直属 st-baseline-lineage tests、授权 C artifact。旧 packing 模块、vendor/canonical caller、RC、服务/模型/页面不写。Explore/Plan 已定；Work 与最小原函数 VM 测试后冻供父 Critique，未独审不 Promote。

readCurrent final同步核时使用首次已复制的私有identity字段；不缓存mutable identity容器冒当前。callback变值以实际自身data属性快照核净变化，无法从函数边界观察瞬时A→B→A，因此不声明实时latest。

onPrepared必须同步；返回Promise明确拒ST_LINEAGE_PREPARED_CALLBACK_MUST_BE_SYNC，不发额外请求。

HOLD3后观察只取descriptor/prototype，不执行对象或数组getter；存在/新增/变更自身或继承toJSON hook均unknown，不能用编码同文补proof。onPrepared返回拒绝thenable同步拒绝，已接住的原Error仅保在publication.asyncCallbackError私有引用，unhandled0。成功serialize返回undefined原样交fetch，不JSON.parse失败制造send失败。
