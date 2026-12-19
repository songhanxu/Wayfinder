import { useCallback, useEffect, useRef, useState } from 'react';

// 浏览器语音识别（Chrome / Edge / Safari 支持 webkitSpeechRecognition）
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

function create(): Recognition | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const C = w.SpeechRecognition || w.webkitSpeechRecognition;
  return C ? new C() : null;
}

export const speechSupported = typeof window !== 'undefined' && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

/** 按住说话：返回实时转写文字，松开后交给 onFinal */
export function useSpeech(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const finalText = useRef('');
  const cb = useRef(onFinal);
  cb.current = onFinal;

  const start = useCallback(() => {
    const r = create();
    if (!r) {
      setError('当前浏览器不支持语音识别，请使用 Chrome 或直接打字');
      return;
    }
    finalText.current = '';
    r.lang = 'zh-CN';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      finalText.current = text;
      setInterim(text);
    };
    r.onerror = (e) => setError(e.error === 'not-allowed' ? '没有麦克风权限，请在浏览器设置中允许' : `语音识别出错：${e.error}`);
    r.onend = () => {
      setListening(false);
      setInterim('');
      if (finalText.current.trim()) cb.current(finalText.current.trim());
    };
    rec.current = r;
    setError(null);
    setListening(true);
    r.start();
  }, []);

  const stop = useCallback(() => rec.current?.stop(), []);
  useEffect(() => () => rec.current?.stop(), []);

  return { listening, interim, error, start, stop };
}

export function speak(text: string) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 1.05;
  window.speechSynthesis.speak(u);
}
