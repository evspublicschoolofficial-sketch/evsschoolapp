import { getAvailableVoices } from './sirenAudio';

export interface SpeakOptions {
  lang: 'hi' | 'en';
  rate?: number;
  pitch?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

export const isSpeechSupported = (): boolean => {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
};

export const stopParentVoice = (): void => {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {}
};

const pickBestVoice = (lang: 'hi' | 'en'): SpeechSynthesisVoice | null => {
  const voices = getAvailableVoices();
  if (!voices.length) return null;

  if (lang === 'hi') {
    return (
      voices.find((v) => v.lang.toLowerCase() === 'hi-in') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('hi')) ||
      voices.find((v) => v.name.toLowerCase().includes('hindi')) ||
      voices.find((v) => v.name.toLowerCase().includes('lekha')) ||
      null
    );
  }

  return (
    voices.find((v) => v.lang.toLowerCase() === 'en-in') ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en-')) ||
    voices.find((v) => v.name.toLowerCase().includes('india')) ||
    null
  );
};

export const speakParentText = (text: string, opts: SpeakOptions): boolean => {
  const clean = String(text || '').trim();
  if (!clean || !isSpeechSupported()) {
    opts.onError?.();
    return false;
  }

  try {
    window.speechSynthesis.cancel();
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }

    const utterance = new SpeechSynthesisUtterance(clean);
    const chosenVoice = pickBestVoice(opts.lang);
    if (chosenVoice) {
      utterance.voice = chosenVoice;
      utterance.lang = chosenVoice.lang;
    } else {
      utterance.lang = opts.lang === 'hi' ? 'hi-IN' : 'en-IN';
    }
    utterance.rate = opts.rate ?? (opts.lang === 'hi' ? 0.94 : 0.98);
    utterance.pitch = opts.pitch ?? 1.0;

    // Prevent WebKit/iOS garbage collection cutting speech off mid-sentence
    window.__evs_utterances = window.__evs_utterances || [];
    window.__evs_utterances.push(utterance);
    const cleanupRef = () => {
      try {
        window.__evs_utterances = (window.__evs_utterances || []).filter((u) => u !== utterance);
      } catch {}
    };

    utterance.onstart = () => opts.onStart?.();
    utterance.onend = () => {
      cleanupRef();
      opts.onEnd?.();
    };
    utterance.onerror = () => {
      cleanupRef();
      opts.onError?.();
    };

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    opts.onError?.();
    return false;
  }
};
