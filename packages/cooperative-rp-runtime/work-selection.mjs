import { copy, fail, keys, text } from './protocol.mjs';
import { validateWork } from './work.mjs';

// 可选的开局计算／静态装配；不拥有运行实例、模型连接或世界账。
export function createWorkSelection({ id, version, questions, evaluate, buildEntry }) {
  text(id, 'selection.id');text(version, 'selection.version');
  if (!Array.isArray(questions) || !questions.length || typeof evaluate !== 'function' || typeof buildEntry !== 'function')
    fail('WORK_SELECTION_INVALID', '开局选择须有题目、程序推荐函数和静态作品factory');
  const form = copy(questions), seen = new Set(), binding = { selectionId: id, selectionVersion: version };
  for (const question of form) {
    keys(question, ['id', 'title', 'options', 'page'], 'selection.question');
    text(question.id, 'question.id');text(question.title, 'question.title');
    if (seen.has(question.id) || !Array.isArray(question.options) || !question.options.length ||
        Array.from(question.options).some(option => typeof option !== 'string' || !option.trim()) ||
        question.page !== undefined && (!Number.isSafeInteger(question.page) || question.page < 1))
      fail('WORK_SELECTION_INVALID', '题目身份、选项或页面无效');
    seen.add(question.id);
  }
  async function preview(value) {
    keys(value, ['answers'], 'selection.preview');
    const { answers } = value;
    if (!Array.isArray(answers) || answers.length !== form.length || Array.from(answers).some((value, i) =>
      !Number.isInteger(value) || value < 0 || value >= form[i].options.length))
      fail('WORK_SELECTION_ANSWERS_INVALID', '须完整回答每题，并使用该题有效选项序号');
    const fixedAnswers = copy(answers), result = copy(await evaluate(copy(fixedAnswers)));
    keys(result, ['candidates', 'data'], 'selection.result');
    if (!Array.isArray(result.candidates) || !result.candidates.length)
      fail('WORK_SELECTION_RESULT_INVALID', '程序须返回至少一位可选候选');
    const ids = new Set();
    for (const candidate of result.candidates) {
      text(candidate?.id, 'candidate.id');
      if (ids.has(candidate.id)) fail('WORK_SELECTION_RESULT_INVALID', '推荐候选身份不能重复');
      ids.add(candidate.id);
    }
    return { binding: copy(binding), answers: fixedAnswers, ...result };
  }
  return { binding: copy(binding), readQuestions: () => ({ binding: copy(binding), questions: copy(form) }), preview,
    async prepare(value) {
      keys(value, ['answers', 'candidateId'], 'selection.prepare');
      const { answers, candidateId } = value;
      text(candidateId, 'selection.candidateId');
      const selection = await preview({ answers });
      const candidate = selection.candidates.find(row => row.id === candidateId);
      if (!candidate) fail('WORK_SELECTION_CANDIDATE_INVALID', '只能选择本次完整答案推荐的候选');
      const entry = await buildEntry(copy({ answers: selection.answers, candidate,
        ...(Object.hasOwn(selection, 'data') ? { data: selection.data } : {}) }));
      const work = validateWork(entry?.work);
      entry.workPrograms?.validateWork(work);
      return { status: 'prepared-not-running', selection, selected: copy(candidate), entry: { ...entry, work } };
    },
  };
}
