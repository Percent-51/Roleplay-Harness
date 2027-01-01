// 参考/复用自：MagicalAstrogy & StageDog, MagVarUpdate
// src/function/update/structured_update.ts:4–234（MIT）。
// Copyright (c) 2025 MagicalAstrogy & StageDog.
// 完整许可见 mvu-protocol-NOTICE.md；仅去除类型，补 Update_Analysis 别名。
/** 标记因追加校正而补齐的旧残缺补丁，避免宽松解析器将原本忽略的内容修复成命令。 */
const INCOMPLETE_PATCH_MARKER = '<!-- mvu:discard-incomplete-json-patch -->';
/**
 * 扫描更新标签，同时屏蔽思考区和结构化数据中的标签字面量。
 * 所有偏移均对应原始 UTF-16 字符串；扫描只生成视图，不改写原始负载。
 * @param input 模型回复或已持久化的楼层正文。
 * @returns structural/visible 为等长扫描视图，tokens 记录真实标签，tail 保留末尾未闭合状态。
 */
export function scanUpdateMarkup(input) {
    // 通过等长空格屏蔽数据而不删除字符，让两个扫描视图与原文共用切片偏移。
    const structural = input.split('');
    const visible = input.split('');
    const tokens = [];
    const ignored = [];
    let mode;
    let pendingData = true;
    let quote = '';
    let escaped = false;
    let blockComment = false;
    let scalarIndent;
    let lineStart = 0;
    let markupDepth = 0;
    const hasExplicitUpdate = /<(?:updatevariable|variableupdate|update)\b[^>]*>/i.test(input);
    /** 屏蔽半开区间并保留换行；hide 同时从可见负载中隐藏思考区内容。 */
    const mask = (start, end, hide = false) => {
        for (let i = start; i < end; i++) {
            if (input[i] !== '\n' && input[i] !== '\r') {
                structural[i] = ' ';
                if (hide)
                    visible[i] = ' ';
            }
        }
    };
    for (let i = 0; i < input.length; i++) {
        const char = input[i];
        if (i === lineStart && pendingData && !ignored.length) {
            const first = input.slice(i).trimStart();
            if (first.startsWith('[') || first.startsWith('{') || /^(?:\/\/|\/\*|_\.)/.test(first))
                mode = 'json';
            else if (/^(?:-(?:\s|$)|#|[\w]+\s*:)/.test(first))
                mode = 'yaml';
        }
        if (i === lineStart && mode === 'yaml' && !quote && !ignored.length) {
            const lineEnd = input.indexOf('\n', i) < 0 ? input.length : input.indexOf('\n', i);
            const line = input.slice(i, lineEnd).replace(/\r$/, '');
            const indent = line.match(/^\s*/)?.[0].length ?? 0;
            // YAML 块标量内的标签属于文本，直到缩进退回标量声明所在层级才恢复标签识别。
            if (scalarIndent !== undefined) {
                if (!line.trim() || indent > scalarIndent) {
                    mask(i, lineEnd);
                    i = lineEnd;
                    lineStart = lineEnd + 1;
                    continue;
                }
                scalarIndent = undefined;
            }
            if (/^\s*(?:-\s+)?[^#\r\n]*:\s*[|>](?:[+-]?[1-9]?|[1-9][+-]?)\s*(?:#.*)?$/.test(line)) {
                scalarIndent = indent + (line.trimStart().startsWith('- ') ? 2 : 0);
                pendingData = false;
                mask(i, lineEnd);
                i = lineEnd;
                lineStart = lineEnd + 1;
                continue;
            }
        }
        if (char === '\n')
            lineStart = i + 1;
        // 用栈跟踪嵌套思考标签；其中的补丁示例不能成为实际更新块。
        if (ignored.length) {
            const tag = input
                .slice(i)
                .match(/^<(\/?)\s*(think|thinking|reasoning|analysis|analyze|update_analysis)\b[^>]*>/i);
            if (tag) {
                const name = tag[2].toLowerCase();
                if (tag[1]) {
                    // 闭合到最近的同名标签，同时结束内部未闭合的思考标签。
                    const opening = ignored.lastIndexOf(name);
                    if (opening >= 0)
                        ignored.length = opening;
                }
                else
                    ignored.push(name);
                mask(i, i + tag[0].length, true);
                i += tag[0].length - 1;
                if (!ignored.length)
                    pendingData = true;
            }
            else
                mask(i, i + 1, true);
            continue;
        }
        // 字符串中的闭合标签不能截断补丁，同时兼容 JSON 转义和 YAML 单引号双写。
        if (quote) {
            mask(i, i + 1);
            if (escaped)
                escaped = false;
            else if (char === '\\' && (mode !== 'yaml' || quote === '"'))
                escaped = true;
            else if (char === quote) {
                if (mode === 'yaml' && quote === "'" && input[i + 1] === "'") {
                    mask(i + 1, i + 2);
                    i++;
                }
                else
                    quote = '';
            }
            continue;
        }
        if (blockComment) {
            mask(i, i + 1);
            if (char === '*' && input[i + 1] === '/') {
                mask(i + 1, i + 2);
                i++;
                blockComment = false;
            }
            continue;
        }
        if (char === '<') {
            const tag = input
                .slice(i)
                .match(/^<(\/?)\s*(updatevariable|variableupdate|update|json_?patch|think|thinking|reasoning|analysis|analyze|update_analysis)\b[^>]*>/i);
            if (tag) {
                const name = tag[2].toLowerCase();
                if (/^(think|thinking|reasoning|analysis|analyze|update_analysis)$/.test(name)) {
                    if (!tag[1])
                        ignored.push(name);
                    mask(i, i + tag[0].length, true);
                }
                else {
                    markupDepth = Math.max(0, markupDepth + (tag[1] ? -1 : 1));
                    tokens.push({
                        name: /^json/.test(name) ? 'patch' : 'update',
                        closing: !!tag[1],
                        start: i,
                        end: i + tag[0].length,
                    });
                    mode = undefined;
                    scalarIndent = undefined;
                    pendingData = !tag[1];
                }
                i += tag[0].length - 1;
                continue;
            }
        }
        if (pendingData && !/\s/.test(char)) {
            if (input.startsWith('```', i)) {
                const end = input.indexOf('\n', i);
                if (end >= 0) {
                    i = end;
                    lineStart = end + 1;
                    continue;
                }
            }
            mode =
                char === '[' || char === '{' || input.startsWith('_.', i)
                    ? 'json'
                    : /^-(?:\s|$)/.test(input.slice(i, i + 2)) || /^[\w]+\s*:/.test(input.slice(i))
                        ? 'yaml'
                        : mode;
            pendingData = false;
        }
        // 有显式更新块时，块外单词中的撇号不是字符串起点，不能吞掉后面的块。
        // 块内的数据字符串及没有更新包装的输入仍沿用原有规则。
        const proseApostrophe = hasExplicitUpdate &&
            markupDepth === 0 &&
            char === "'" &&
            /[\p{L}\p{N}]/u.test(input[i - 1] ?? '');
        if (mode && (char === '"' || char === "'") && !proseApostrophe) {
            quote = char;
            mask(i, i + 1);
        }
        else if (mode === 'json' && input.startsWith('/*', i)) {
            blockComment = true;
            mask(i, i + 2);
            i++;
        }
        else if ((mode === 'json' && input.startsWith('//', i)) ||
            (mode === 'yaml' && char === '#' && (i === lineStart || /\s/.test(input[i - 1])))) {
            const end = input.indexOf('\n', i) < 0 ? input.length : input.indexOf('\n', i);
            mask(i, end);
            i = end - 1;
        }
        else if (mode === 'yaml' && char === ':' && /\s/.test(input[i + 1] ?? '')) {
            const rest = input.slice(i + 1).match(/^[ \t]+([^\s"'[{|>#\r\n][^\r\n]*)/);
            if (rest) {
                // YAML 普通标量允许包含类 XML 文本，冒号后的值不能误识别为结构标签。
                mask(i + 1, i + 1 + rest[0].length);
                i += rest[0].length;
            }
        }
    }
    return {
        structural: structural.join(''),
        visible: visible.join(''),
        tokens,
        tail: { quote, blockComment, reasoning: ignored },
    };
}
/**
 * 按标签类型配对更新块，忽略字符串、注释和思考区中的伪标签。
 * @param input 待扫描的原始文本。
 * @param kind patch 表示 JSONPatch，update 表示兼容的变量更新标签。
 * @returns 按起始位置排序的区间；未闭合块标记 closed=false，补齐但保持忽略的旧补丁标记 discarded。
 */
export function findUpdateMarkupBlocks(input, kind) {
    const stack = [];
    const blocks = [];
    for (const token of scanUpdateMarkup(input).tokens) {
        if (token.name !== kind)
            continue;
        if (!token.closing)
            stack.push({ start: token.start, contentStart: token.end });
        else {
            const opening = stack.pop();
            if (opening) {
                blocks.push({
                    ...opening,
                    contentEnd: token.start,
                    end: token.end,
                    closed: true,
                    ...(kind === 'patch' && input.startsWith(INCOMPLETE_PATCH_MARKER, token.end)
                        ? { discarded: true }
                        : {}),
                });
            }
        }
    }
    // 保留未闭合块供调用方决定兼容或拒绝，避免扫描阶段默默丢失截断回复。
    for (const opening of stack)
        blocks.push({ ...opening, contentEnd: input.length, end: input.length, closed: false });
    return blocks.sort((a, b) => a.start - b.start);
}
