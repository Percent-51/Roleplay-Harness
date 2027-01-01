// 世界书关键词触发由作者选择器完成；工具只补充查阅，不替代自动注入。
// 参考 ElecKoi setting-library-tools.mjs 与 dsh-tavern story-compaction.md（AGPL-3.0），未复制源码。
export const LOOKUP_VERIFICATION_INSTRUCTION = '按玩家真正要问、要去或要做的事核对依据，换种说法或另一种语言也一样。只知道名字不等于知道细节：要用尚未展开的设定时，沿原文里的名称查阅，未查到就保留未知。明确排除的事不要硬引进来。追问多轮前的旧物件、约定、原话，可用agent_tavern_search_history核实。';
export const SETTING_LOOKUP_INSTRUCTION = '世界书正文按作者关键词和原触发条件自动注入。目录和settingCandidates只供定位，不是正文。已知ID或完整原标题可直接用agent_tavern_read_setting；不确定、重名或未找到时，按原作用词通过agent_tavern_search_settings定位，再用agent_tavern_read_setting读取，不以标题推断细节。开局或转场时按需追查与眼下有关的关联；已给全文不重复查。required_entries是本轮完整供给，cooling_entries的全文仍在当前历史中。查阅不改变作者适用条件，不代替自动触发；普通顺畅对话无需硬调工具。搜索/目录用nextOffset续页，长文用handle和nextOffset续读。';

export const READ_SETTING_DESCRIPTION = 'id、ids或原标题title三选一。不激活作者条件。alreadyInjected=true本帧已有全文。sameBatchAs见同批原调用。omitted用read_tool、顶层id和项offset补读；用handle和offset=nextOffset续读至truncated=false。';
export const SEARCH_SETTINGS_DESCRIPTION = '按具体人物、地点或规则搜索公开设定目录，返回ID和标题；目录不能代替正文，需要细节时用agent_tavern_read_setting按id读取。不改变作者关键词触发。';

export function lookupInstruction(corpus) {
  if (!corpus.autonomous) return SETTING_LOOKUP_INSTRUCTION;
  const mode = corpus.lore.some(row => !row.constant && row.keywords.length)
    ? '本卡有作者触发条目，无关键词设定须自主查阅。' : '本卡无关键词自动触发。';
  return mode + '影响本轮的设定缺少依据时先查再写。用agent_tavern_list_settings按分类下钻，agent_tavern_search_settings定位后用agent_tavern_read_setting跟读原文。已知ID或唯一原标题可直接读，不能只看标题。已给全文无需重读。目录按nextOffset翻页，原文按handle和nextOffset续读。后台资料不等于角色知情，闲聊无需查书。';
}
