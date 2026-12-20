export type Progress = (event:{type:'status'|'delta';text:string})=>void;

// OpenAI 兼容的 SSE。工具参数可能跨多个数据帧，只有正常结束才允许执行。
export async function readCompletion(res:Response, emit:Progress, record:(n:number)=>void) {
  const calls:{id:string;type:'function';function:{name:string;arguments:string}}[]=[];
  let content='', reasoning='', buffer='', finished=false, usage=0;
  const reader=res.body!.getReader(), decoder=new TextDecoder();
  function line(raw:string) {
    if (!raw.startsWith('data:')) return;
    const data=raw.slice(5).trim();
    if (!data || data==='[DONE]') return;
    const event=JSON.parse(data);
    if (event.error) throw new Error('Model stream error');
    const n=event.usage?.total_tokens;
    if (Number.isSafeInteger(n) && n>0) usage=n;
    const choice=event.choices?.[0];
    if (!choice) return;
    const d=choice.delta ?? {};
    if (d.reasoning_content) reasoning+=d.reasoning_content;
    if (d.content) {
      content+=d.content;
      emit({type:'delta',text:d.content});
    }
    for (const part of d.tool_calls ?? []) {
      if (!Number.isInteger(part.index) || part.index<0 || part.index>=20) throw new Error('Invalid call index');
      const c=calls[part.index] ??= {id:'',type:'function',function:{name:'',arguments:''}};
      if (part.id) c.id=part.id;
      c.function.name+=part.function?.name ?? '';
      c.function.arguments+=part.function?.arguments ?? '';
    }
    if (choice.finish_reason) {
      if (choice.finish_reason!==(calls.length?'tool_calls':'stop')) throw new Error('Incomplete answer');
      finished=true;
    }
  }
  try {
    while (true) {
      const {value,done}=await reader.read();
      buffer+=decoder.decode(value,{stream:!done});
      const lines=buffer.split('\n');
      buffer=lines.pop()!;
      for (const row of lines) line(row);
      if (done) { line(buffer); break; }
    }
    if (!finished) throw new Error('Interrupted stream');
    return {content:content || null,...(reasoning?{reasoning_content:reasoning}:{}),...(calls.length?{tool_calls:calls}:{})};
  } finally {
    record(usage);
    reader.releaseLock();
  }
}
