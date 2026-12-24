import React, { useEffect, useRef, useState } from 'react';
import {
  buildAnnouncementText,
  DEFAULT_SCHOOL_BELL_CONFIG,
  fetchSchoolBellConfigFromServer,
  loadLocalSchoolBellConfig,
  MAX_CUSTOM_AUDIO_BYTES,
  PeriodBellKind,
  PeriodBellTone,
  PeriodBellVoiceLang,
  playFullPeriodBellAlert,
  saveSchoolBellConfigToServer,
  SchoolPeriodBellConfig,
  stopAllBellAudio,
  unlockBellAudio,
} from '../utils/periodBellHelper';

interface ManagerPeriodBellPanelProps {
  managerName?: string;
}

export const ManagerPeriodBellPanel: React.FC<ManagerPeriodBellPanelProps> = ({ managerName }) => {
  const [config, setConfig] = useState<SchoolPeriodBellConfig>(() => loadLocalSchoolBellConfig());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchSchoolBellConfigFromServer(true)
      .then((loaded) => {
        if (active) setConfig(loaded);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const showFeedback = (ok: boolean, msg: string) => {
    setFeedback({ ok, msg });
    window.setTimeout(() => setFeedback(null), 5000);
  };

  const patch = (partial: Partial<SchoolPeriodBellConfig>) => {
    setConfig((prev) => ({ ...prev, ...partial }));
  };

  const handleTest = (kind: PeriodBellKind, overrideTone?: PeriodBellTone) => {
    unlockBellAudio();
    const effectiveCfg = overrideTone ? { ...config, tone: overrideTone } : config;
    const text = buildAnnouncementText({
      kind,
      config: effectiveCfg,
      periodLabel: kind === 'break' ? 'लंच ब्रेक' : 'दूसरा पीरियड',
      classLabel: '5',
      subjectName: 'गणित',
      roomNumber: '3',
    });
    playFullPeriodBellAlert({
      kind,
      config: effectiveCfg,
      announcementText: text,
      vibrate: effectiveCfg.vibrate,
    });
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      showFeedback(false, 'कृपया सिर्फ़ ऑडियो फ़ाइल (MP3, WAV, OGG) चुनें।');
      return;
    }
    if (file.size > MAX_CUSTOM_AUDIO_BYTES) {
      showFeedback(false, 'ऑडियो फ़ाइल 1.4 MB से छोटी रखें ताकि सभी फ़ोन पर तेज़ चले।');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:audio/')) {
        showFeedback(false, 'ऑडियो फ़ाइल पढ़ी नहीं जा सकी।');
        return;
      }
      patch({
        tone: 'custom_audio',
        customAudioDataUrl: dataUrl,
        customAudioFileName: file.name,
      });
      showFeedback(true, `"${file.name}" लोड हो गई — सेव करने के लिए 'डेटाबेस में सेव करें' दबाएँ।`);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const payload: SchoolPeriodBellConfig = {
        ...config,
        updatedBy: managerName || 'Manager',
      };
      const res = await saveSchoolBellConfigToServer(payload);
      setConfig(res.config);
      if (res.ok && res.dbSynced) {
        showFeedback(true, 'बेल और अनाउंसमेंट सेटिंग डेटाबेस (Supabase) में सेव हो गई — सभी टीचर फ़ोन पर तुरंत लागू!');
      } else if (res.ok) {
        showFeedback(true, 'बेल सेटिंग सर्वर पर सेव हो गई (Supabase सिंक अभी उपलब्ध नहीं है)।');
      } else {
        showFeedback(false, res.error || 'सेटिंग सेव करने में दिक्कत आई।');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setConfig({ ...DEFAULT_SCHOOL_BELL_CONFIG });
    showFeedback(true, 'डिफ़ॉल्ट पीतल की घंटी सेट हो गई — लागू करने के लिए सेव करें।');
  };

  const toneOptions: Array<{ id: PeriodBellTone; label: string; desc: string; icon: string }> = [
    {
      id: 'brass_bell',
      label: 'असली पीतल की घंटी',
      desc: 'गूँजती हुई स्कूल बेल (टंनन... टंनन!)',
      icon: 'fa-bell',
    },
    {
      id: 'temple_gong',
      label: 'गहरी भारी घंटी (Gong)',
      desc: 'बड़े हॉल/ऑफ़िस स्पीकर के लिए भारी आवाज़',
      icon: 'fa-drum',
    },
    {
      id: 'soft_chime',
      label: 'मीठी हल्की टोन',
      desc: 'क्लासरूम के अंदर शांत नोटिफिकेशन',
      icon: 'fa-music',
    },
    {
      id: 'custom_audio',
      label: 'अपनी MP3 बेल',
      desc: config.customAudioFileName || 'खुद की बेल फ़ाइल अपलोड करें (max 1.4MB)',
      icon: 'fa-file-audio',
    },
  ];

  return (
    <div className="bg-white rounded-2xl border border-amber-200/80 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-[#0c2340] via-[#16365c] to-[#0c2340] px-4 sm:px-5 py-4 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0 text-lg shadow-sm">
            <i className={`fa-solid fa-bell ${config.masterEnabled ? 'animate-pulse' : ''}`} aria-hidden="true"></i>
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-amber-300 leading-tight">
              स्कूल पीरियड बेल व हिंदी अनाउंसमेंट सेटिंग
            </h3>
            <p className="text-xs text-slate-200 mt-0.5">
              पूरे स्कूल के लिए असली घंटी की आवाज़, बोलने वाला अलर्ट और छुट्टी नियम — डेटाबेस (Supabase) में सुरक्षित
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => patch({ masterEnabled: !config.masterEnabled })}
          className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
            config.masterEnabled
              ? 'bg-emerald-500 hover:bg-emerald-400 text-white'
              : 'bg-slate-600 hover:bg-slate-500 text-slate-100'
          }`}
        >
          <i className={`fa-solid ${config.masterEnabled ? 'fa-bell' : 'fa-bell-slash'}`} aria-hidden="true"></i>
          <span>{config.masterEnabled ? 'स्कूल बेल: चालू' : 'स्कूल बेल: बंद'}</span>
        </button>
      </div>

      <div className="p-4 sm:p-5 space-y-5 text-xs text-slate-800">
        {loading && (
          <div className="text-slate-500 flex items-center gap-2 text-xs">
            <i className="fa-solid fa-spinner fa-spin text-amber-500" aria-hidden="true"></i>
            <span>डेटाबेस से बेल सेटिंग लोड हो रही है...</span>
          </div>
        )}

        {/* Tone Selection */}
        <div className="space-y-2">
          <div className="font-black text-slate-900 text-xs sm:text-sm">1. घंटी की आवाज़ चुनें</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {toneOptions.map((opt) => {
              const selected = config.tone === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (opt.id === 'custom_audio' && !config.customAudioDataUrl) {
                      fileInputRef.current?.click();
                      return;
                    }
                    patch({ tone: opt.id });
                    handleTest('warning', opt.id);
                  }}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                    selected
                      ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400 text-slate-950'
                      : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                  }`}
                >
                  <i
                    className={`fa-solid ${opt.icon} mt-0.5 text-sm ${
                      selected ? 'text-amber-600' : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  ></i>
                  <div className="min-w-0">
                    <div className="font-extrabold text-xs leading-tight">{opt.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">{opt.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/*"
            onChange={handleAudioUpload}
            className="hidden"
          />

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 font-bold text-slate-800 cursor-pointer flex items-center gap-1.5"
            >
              <i className="fa-solid fa-upload text-[11px]" aria-hidden="true"></i>
              <span>{config.customAudioFileName ? 'दूसरी MP3 बदलें' : 'कस्टम MP3 बेल अपलोड करें'}</span>
            </button>
            {config.customAudioDataUrl && (
              <button
                type="button"
                onClick={() =>
                  patch({
                    tone: config.tone === 'custom_audio' ? 'brass_bell' : config.tone,
                    customAudioDataUrl: '',
                    customAudioFileName: '',
                  })
                }
                className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold cursor-pointer"
              >
                MP3 हटाएँ
              </button>
            )}
          </div>
        </div>

        {/* Volume & Voice Announcement */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Volume & Rules */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-black text-slate-900">2. आवाज़ व बेल नियम</span>
              <span className="font-mono font-bold text-indigo-800 tabular-nums">
                {Math.round(config.volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min="0.1"
              max="1"
              step="0.05"
              value={config.volume}
              onChange={(e) => patch({ volume: Number(e.target.value) })}
              className="w-full accent-amber-500 cursor-pointer"
            />
            <div className="space-y-2 pt-1">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold text-slate-700">पीरियड से 2 मिनट पहले चेतावनी घंटी</span>
                <input
                  type="checkbox"
                  checked={config.preAlert2Min}
                  onChange={(e) => patch({ preAlert2Min: e.target.checked })}
                  className="w-4 h-4 accent-indigo-600 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold text-slate-700">मोबाइल वाइब्रेशन साथ में</span>
                <input
                  type="checkbox"
                  checked={config.vibrate}
                  onChange={(e) => patch({ vibrate: e.target.checked })}
                  className="w-4 h-4 accent-indigo-600 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold text-slate-700">रविवार व स्कूल छुट्टी के दिन बेल बंद</span>
                <input
                  type="checkbox"
                  checked={config.pauseOnHolidays}
                  onChange={(e) => patch({ pauseOnHolidays: e.target.checked })}
                  className="w-4 h-4 accent-indigo-600 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold text-slate-700">टीचर अपने फ़ोन पर बेल बंद/चालू कर सकें</span>
                <input
                  type="checkbox"
                  checked={config.allowTeacherMute}
                  onChange={(e) => patch({ allowTeacherMute: e.target.checked })}
                  className="w-4 h-4 accent-indigo-600 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Voice Announcement */}
          <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="font-black text-indigo-950">3. घंटी के साथ बोलकर अनाउंसमेंट</span>
              <input
                type="checkbox"
                checked={config.voiceEnabled}
                onChange={(e) => patch({ voiceEnabled: e.target.checked })}
                className="w-4 h-4 accent-indigo-700 cursor-pointer"
              />
            </label>

            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'hi', label: 'हिंदी' },
                  { id: 'en', label: 'English' },
                  { id: 'auto', label: 'Auto' },
                ] as Array<{ id: PeriodBellVoiceLang; label: string }>
              ).map((lg) => (
                <button
                  key={lg.id}
                  type="button"
                  onClick={() => patch({ voiceLang: lg.id })}
                  className={`px-3 py-1.5 rounded-lg font-bold text-xs cursor-pointer transition-colors ${
                    config.voiceLang === lg.id
                      ? 'bg-[#0c2340] text-amber-300'
                      : 'bg-white border border-indigo-200 text-slate-700 hover:bg-indigo-100'
                  }`}
                >
                  {lg.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="block font-semibold text-indigo-900 text-[11px]">
                अनाउंसमेंट की शुरुआत (हिंदी):
              </label>
              <input
                type="text"
                value={config.voicePrefixHi}
                onChange={(e) => patch({ voicePrefixHi: e.target.value })}
                placeholder="ध्यान दें!"
                className="w-full px-3 py-1.5 rounded-lg bg-white border border-indigo-200 font-semibold text-slate-900 text-xs outline-none focus:border-indigo-500"
              />
              <div className="text-[11px] text-indigo-800/80">
                उदाहरण: “{config.voicePrefixHi || 'ध्यान दें!'} अब दूसरा पीरियड शुरू हो गया है, कक्षा 5, गणित, कमरा नंबर 3।”
              </div>
            </div>
          </div>
        </div>

        {/* Live Test Strip */}
        <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5">
          <div className="font-black text-amber-950 flex items-center gap-1.5">
            <i className="fa-solid fa-volume-high text-amber-600" aria-hidden="true"></i>
            <span>अभी सुनकर टेस्ट करें:</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleTest('start')}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
            >
              🔔 पीरियड बेल + आवाज़
            </button>
            <button
              type="button"
              onClick={() => handleTest('warning')}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold cursor-pointer"
            >
              ⏳ 2-मिनट चेतावनी
            </button>
            <button
              type="button"
              onClick={() => handleTest('break')}
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer"
            >
              ☕ लंच / ब्रेक बेल
            </button>
            <button
              type="button"
              onClick={() => handleTest('dismissal')}
              className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold cursor-pointer"
            >
              🏁 छुट्टी की ट्रिपल बेल
            </button>
            <button
              type="button"
              onClick={stopAllBellAudio}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold cursor-pointer"
            >
              🔇 बंद करें
            </button>
          </div>
        </div>

        {/* Save Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="text-[11px] text-slate-500">
            {config.updatedAt
              ? `अंतिम अपडेट: ${config.updatedAt}${config.updatedBy ? ` (${config.updatedBy})` : ''}`
              : 'अभी तक डिफ़ॉल्ट सेटिंग सक्रिय है'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
            >
              डिफ़ॉल्ट करें
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-slate-800 disabled:opacity-60 text-amber-300 font-black text-xs flex items-center gap-2 cursor-pointer shadow-sm"
            >
              <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`} aria-hidden="true"></i>
              <span>{saving ? 'सेव हो रहा है...' : 'डेटाबेस में सेव करें'}</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-xl border font-bold text-xs ${
              feedback.ok
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-rose-50 border-rose-300 text-rose-900'
            }`}
          >
            {feedback.msg}
          </div>
        )}
      </div>
    </div>
  );
};

export default ManagerPeriodBellPanel;
