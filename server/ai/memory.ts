import type { AppState, MemoryItem } from '../../src/lib/types.ts';

export function memoryCommand(text:string) {
  return text.trim().match(/^记住[：:]\s*([\s\S]+)$/)?.[1]?.trim();
}

const normalize = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[\s，。！？,.!?]+/gu,'');
export function duplicate(state:AppState, content:string) {
  return state.memory.find(m => normalize(m.content) === normalize(content));
}

// 中文双字、英文单词。先过滤授权再打分，避免被禁用的内容参与排序。
function terms(text:string) {
  const keys = new Set<string>();
  for (const word of text.toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+/gu) ?? []) {
    if (/^[a-z0-9]/.test(word) || word.length === 1) keys.add(word);
    else for (let i=1;i<word.length;i++) keys.add(word.slice(i-1,i+1));
  }
  return keys;
}

export function recall(s:AppState, query:string, limit=5) {
  const keys = terms(query.slice(0,600));
  const seen = new Set<string>();
  const selected: Pick<MemoryItem,'content'|'category'|'createdAt'|'source'>[] = [];
  const ranked = s.memory.filter(m=>m.aiUsable && (m.source==='user' || s.profile.permissions.useJournal))
    .map(m=>{
      const score = [...terms(m.content)].filter(k=>keys.has(k)).length;
      return {m,score};
    }).filter(x=>!query || x.score)
    .sort((a,b)=>b.score-a.score || b.m.createdAt.localeCompare(a.m.createdAt));
  for (const {m} of ranked) {
    const key=normalize(m.content);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const {content,category,source,createdAt}=m;
    selected.push({content,category,source,createdAt});
    if (selected.length>=limit) break;
  }
  return selected;
}
