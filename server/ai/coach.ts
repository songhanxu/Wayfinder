// 成长教练：情境角色扮演 + 量化评估，让“能力是否真的提升”可以被验证。

import type { ChatMessage, CoachScores, CoachSession } from '../../src/lib/types.ts';
import { SCENARIOS } from '../../src/lib/scenarios.ts';
import { chatJSON, chatText } from '../llm.ts';
import { now, uid, userContext } from '../db.ts';
import { clamp, countHits, sentences } from '../text.ts';

function scenario(id: string) {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error('训练场景不存在');
  return s;
}

export async function coachReply(scenarioId: string, messages: ChatMessage[]): Promise<string> {
  const s = scenario(scenarioId);
  const llm = await chatText([
    {
      role: 'system',
      content: `你正在和用户进行沟通情境训练。你扮演：${s.role}。场景：${s.brief}
要求：完全进入角色，用口语回应，1-3 句话，像真实的人一样有自己的立场和情绪，会追问细节、提出质疑；不要给用户任何指导或点评，不要跳出角色。`,
    },
    { role: 'assistant', content: s.opening },
    ...messages.map((m) => ({ role: m.role, content: m.content })),
  ]);
  if (llm) return llm;
  const turn = messages.filter((m) => m.role === 'user').length;
  return s.followUps[turn - 1] || '好，我了解了。今天先这样吧。';
}

export async function evaluate(scenarioId: string, messages: ChatMessage[]): Promise<CoachSession> {
  const s = scenario(scenarioId);
  const userText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  const fallback = ruleEvaluate(s.checklist, userText, messages);

  const llm = await chatJSON<{ scores: CoachScores; strengths: string[]; improvements: string[]; betterVersion: string }>(
    `你是沟通教练，请评估用户在情境训练中的表现。场景：${s.brief}
评分维度（0-10 分，要有区分度，不要都给中间分）：
- structure：是否先结论后细节、条理清晰
- completeness：是否覆盖关键要点：${s.checklist.map((c) => c.point).join('、')}
- specificity：是否有具体信息（时间、数据、事实），而不是空泛表态
- empathy：语气是否得体，是否照顾对方的关切
同时给出 2-3 条做得好的地方、2-3 条改进建议（引用用户原话），以及一段示范性的更好回答 betterVersion（用于用户的第一句回应）。
输出 {"scores":{"structure":0,"completeness":0,"specificity":0,"empathy":0},"strengths":[],"improvements":[],"betterVersion":""}`,
    `${userContext()}\n\n对话：\n对方：${s.opening}\n${messages.map((m) => `${m.role === 'user' ? '用户' : '对方'}：${m.content}`).join('\n')}`,
  );
  const scores = llm?.scores
    ? (Object.fromEntries(Object.entries(llm.scores).map(([k, v]) => [k, clamp(Math.round(Number(v) || 0), 0, 10)])) as unknown as CoachScores)
    : fallback.scores;
  const overall = Math.round(((scores.structure + scores.completeness + scores.specificity + scores.empathy) / 4) * 10) / 10;
  return {
    id: uid('c_'),
    scenarioId,
    title: s.title,
    messages,
    evaluation: {
      scores,
      overall,
      strengths: llm?.strengths?.length ? llm.strengths : fallback.strengths,
      improvements: llm?.improvements?.length ? llm.improvements : fallback.improvements,
      betterVersion: llm?.betterVersion || undefined,
    },
    createdAt: now(),
  };
}

function ruleEvaluate(checklist: { point: string; words: string[] }[], text: string, messages: ChatMessage[]) {
  const covered = checklist.filter((c) => countHits(text, c.words) > 0);
  const missing = checklist.filter((c) => !covered.includes(c));
  const firstUser = messages.find((m) => m.role === 'user')?.content || '';
  const firstSentence = sentences(firstUser)[0] || firstUser;
  const conclusionFirst = countHits(firstSentence, checklist[0].words) > 0;
  const connectors = countHits(text, ['首先', '其次', '第一', '第二', '最后', '所以', '因此', '一是', '二是', '另外']);
  const numbers = (text.match(/\d+|[一二三两四五六七八九十]+(个|周|天|点|号|次|万|%)/g) || []).length;
  const polite = countHits(text, ['抱歉', '理解', '感谢', '谢谢', '辛苦', '您', '不好意思', '我明白']);
  const harsh = countHits(text, ['不是我的错', '没办法', '随便', '你自己', '跟我没关系', '不关我事']);
  const avgLen = text.length / Math.max(1, messages.filter((m) => m.role === 'user').length);

  const scores: CoachScores = {
    structure: clamp(3 + (conclusionFirst ? 3 : 0) + Math.min(connectors, 3) + (avgLen > 25 ? 1 : 0), 0, 10),
    completeness: clamp(Math.round((covered.length / checklist.length) * 10), 0, 10),
    specificity: clamp(2 + Math.min(numbers, 5) + (avgLen > 40 ? 2 : avgLen > 20 ? 1 : 0), 0, 10),
    empathy: clamp(Math.round(5 + Math.min(polite, 3) * 1.5 - harsh * 2), 0, 10),
  };
  const strengths: string[] = [];
  if (conclusionFirst) strengths.push('开口先讲结论，对方能马上抓住重点');
  if (covered.length) strengths.push(`覆盖了这些要点：${covered.map((c) => c.point).join('、')}`);
  if (numbers >= 2) strengths.push('使用了具体的时间或数字，信息可信度高');
  if (polite) strengths.push('语气得体，照顾了对方的感受');
  const improvements: string[] = [];
  if (!conclusionFirst) improvements.push(`第一句话“${firstSentence.slice(0, 20)}…”没有直接给出结论，建议先说结果再解释`);
  if (missing.length) improvements.push(`还可以补充：${missing.map((c) => c.point).join('、')}`);
  if (numbers < 2) improvements.push('多用具体的时间点、数据代替“尽快”“比较多”这类模糊表述');
  if (harsh) improvements.push('有些表述可能让对方觉得在推卸责任，换成“我们可以怎么做”会更好');
  return { scores, strengths: strengths.length ? strengths : ['勇敢地完成了一次练习，这本身就是进步'], improvements: improvements.length ? improvements : ['整体表现不错，下次可以尝试更精炼的表达'] };
}
