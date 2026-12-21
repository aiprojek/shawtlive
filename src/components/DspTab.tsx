import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { RotateCcw, Save, Trash2 } from 'lucide-react';
import { EQ_BAND_LABELS, EQ_PRESETS } from '../types/broadcast';
import type { CustomEqPreset, DspSettings, MeterSnapshot } from '../types/broadcast';
import { formatDb } from '../utils/config';
import {
  FieldLabel,
  SectionHeading,
  StudioInput,
  StudioSelect,
  ToggleSwitch,
} from './ui/Controls';

export function DspTab({
  dsp,
  meterRef,
  onChange,
}: {
  dsp: DspSettings;
  meterRef: RefObject<MeterSnapshot>;
  onChange: (patch: Partial<DspSettings>) => void;
}) {
  const grBarRef = useRef<HTMLDivElement | null>(null);
  const grTextRef = useRef<HTMLSpanElement | null>(null);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetError, setPresetError] = useState<string | null>(null);

  useEffect(() => {
    if (!dsp.compressorEnabled) return;
    let raf = 0;
    let last = 0;
    let active = false;
    const tick = (now: number) => {
      if (!active) return;
      if (now - last > 60) {
        last = now;
        const gr = Math.min(24, Math.max(0, meterRef.current.gainReductionDb));
        if (grBarRef.current) {
          grBarRef.current.style.transform = `scaleX(${gr / 24})`;
        }
        if (grTextRef.current) {
          grTextRef.current.textContent = gr > 0.1 ? `-${gr.toFixed(1)} dB` : '0.0 dB';
        }
      }
      raf = requestAnimationFrame(tick);
    };
    const syncLoop = () => {
      if (document.hidden) {
        active = false;
        cancelAnimationFrame(raf);
      } else if (!active) {
        active = true;
        raf = requestAnimationFrame(tick);
      }
    };
    syncLoop();
    document.addEventListener('visibilitychange', syncLoop);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', syncLoop);
    };
  }, [dsp.compressorEnabled, meterRef]);

  const handleBandChange = (idx: number, val: number) => {
    const next = [...dsp.eqGains];
    next[idx] = val;
    onChange({ eqGains: next, eqPreset: 'Kustom' });
  };

  const customPresets = dsp.customEqPresets ?? [];
  const activeCustomPreset = customPresets.find((p) => p.name === dsp.eqPreset) ?? null;
  const selectValue = EQ_PRESETS[dsp.eqPreset]
    ? `builtin:${dsp.eqPreset}`
    : activeCustomPreset
      ? `custom:${activeCustomPreset.id}`
      : 'Kustom';

  const handlePreset = (val: string) => {
    if (val.startsWith('builtin:')) {
      const name = val.slice('builtin:'.length);
      const preset = EQ_PRESETS[name];
      if (!preset) return;
      onChange({ eqPreset: name, eqGains: [...preset], eqEnabled: true });
      return;
    }
    if (val.startsWith('custom:')) {
      const id = val.slice('custom:'.length);
      const found = customPresets.find((p) => p.id === id);
      if (!found) return;
      onChange({ eqPreset: found.name, eqGains: [...found.gains], eqEnabled: true });
    }
  };

  const handleSaveCustomPreset = () => {
    const clean = presetNameDraft.trim().slice(0, 40);
    if (!clean) return;
    const lower = clean.toLowerCase();
    const collidesBuiltin = Object.keys(EQ_PRESETS).some((k) => k.toLowerCase() === lower);
    if (collidesBuiltin || lower === 'kustom') {
      setPresetError('Nama ini dipakai preset bawaan. Gunakan nama lain.');
      return;
    }
    setPresetError(null);
    const existing = customPresets.find((p) => p.name.toLowerCase() === lower);
    const gains = dsp.eqGains.slice(0, 10).map((g) => Math.max(-15, Math.min(15, g)));
    let next: CustomEqPreset[];
    if (existing) {
      next = customPresets.map((p) => (p.id === existing.id ? { ...p, name: clean, gains } : p));
    } else {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `eq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      next = [...customPresets, { id, name: clean, gains }].slice(-24);
    }
    onChange({ customEqPresets: next, eqPreset: clean });
    setPresetNameDraft('');
    setSavingPreset(false);
  };

  const handleDeleteActiveCustomPreset = () => {
    if (!activeCustomPreset) return;
    const next = customPresets.filter((p) => p.id !== activeCustomPreset.id);
    onChange({ customEqPresets: next, eqPreset: 'Kustom' });
  };

  return (
    <div className="space-y-6">
      {/* Routing & Gain */}
      <div className="space-y-3">
        <SectionHeading
          title="Rute DSP & Gain"
          description="Pilih apakah pemrosesan EQ, kompresor, dan limiter diterapkan ke siaran, rekaman, atau keduanya."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
          <ToggleSwitch
            checked={dsp.applyToStream}
            onChange={(v) => onChange({ applyToStream: v })}
            label="Aktifkan DSP untuk siaran"
          />
          <ToggleSwitch
            checked={dsp.applyToRecord}
            onChange={(v) => onChange({ applyToRecord: v })}
            label="Aktifkan DSP untuk rekaman"
          />
          <ToggleSwitch
            checked={dsp.rememberGain}
            onChange={(v) => onChange({ rememberGain: v })}
            label="Ingat gain saat aplikasi dibuka lagi"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
          <div>
            <FieldLabel htmlFor="dsp-sgain" label="Gain siaran" value={formatDb(dsp.streamGainDb)} />
            <input
              id="dsp-sgain"
              type="range"
              min={-24}
              max={24}
              step={0.5}
              value={dsp.streamGainDb}
              onChange={(e) => onChange({ streamGainDb: Number(e.target.value) })}
              className="studio-slider studio-slider-accent w-full"
            />
          </div>
          <div>
            <FieldLabel htmlFor="dsp-rgain" label="Gain rekaman" value={formatDb(dsp.recordGainDb)} />
            <input
              id="dsp-rgain"
              type="range"
              min={-24}
              max={24}
              step={0.5}
              value={dsp.recordGainDb}
              onChange={(e) => onChange({ recordGainDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>

      {/* 10-Band Equalizer */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[200px]">
            <ToggleSwitch
              checked={dsp.eqEnabled}
              onChange={(v) => onChange({ eqEnabled: v })}
              label="Equalizer Grafis 10-Band"
              description="Rentang -15 dB hingga +15 dB per pita frekuensi."
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <StudioSelect
              aria-label="Preset equalizer"
              value={selectValue}
              onChange={(e) => handlePreset(e.target.value)}
              className="!w-auto min-w-[150px] !min-h-[40px] text-xs"
            >
              <optgroup label="Bawaan">
                {Object.keys(EQ_PRESETS).map((name) => (
                  <option key={name} value={`builtin:${name}`}>{name}</option>
                ))}
              </optgroup>
              {customPresets.length > 0 && (
                <optgroup label="Tersimpan">
                  {customPresets.map((p) => (
                    <option key={p.id} value={`custom:${p.id}`}>{p.name}</option>
                  ))}
                </optgroup>
              )}
              {selectValue === 'Kustom' && <option value="Kustom">Kustom</option>}
            </StudioSelect>
            <button
              type="button"
              onClick={() => {
                setSavingPreset((v) => !v);
                setPresetError(null);
                setPresetNameDraft(activeCustomPreset ? activeCustomPreset.name : '');
              }}
              aria-label="Simpan preset equalizer"
              title="Simpan preset kustom"
              className="flex h-[40px] w-[40px] items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.09] text-[#9CA3AF] hover:text-white"
            >
              <Save className="h-4 w-4" />
            </button>
            {activeCustomPreset && (
              <button
                type="button"
                onClick={handleDeleteActiveCustomPreset}
                aria-label={`Hapus preset ${activeCustomPreset.name}`}
                title="Hapus preset tersimpan ini"
                className="flex h-[40px] w-[40px] items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.09] text-[#9CA3AF] hover:text-[#F87171]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange({ eqGains: [...EQ_PRESETS.Flat], eqPreset: 'Flat' })}
              aria-label="Reset equalizer ke flat"
              className="flex h-[40px] w-[40px] items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.09] text-[#9CA3AF] hover:text-white"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {savingPreset && (
          <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#101215] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <StudioInput
                type="text"
                autoFocus
                maxLength={40}
                value={presetNameDraft}
                onChange={(e) => {
                  setPresetError(null);
                  setPresetNameDraft(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveCustomPreset();
                  if (e.key === 'Escape') {
                    setPresetError(null);
                    setSavingPreset(false);
                  }
                }}
                placeholder="Nama preset (mis. Podcast Malam)"
                aria-label="Nama preset equalizer baru"
                className="!min-h-[38px] flex-1 min-w-[180px] text-xs"
              />
              <button
                type="button"
                disabled={!presetNameDraft.trim()}
                onClick={handleSaveCustomPreset}
                className="min-h-[38px] rounded-xl bg-[#E5483F] px-3.5 text-xs font-semibold text-white hover:bg-[#d13b33] disabled:opacity-45 whitespace-nowrap"
              >
                Simpan
              </button>
              <button
                type="button"
                onClick={() => {
                  setPresetError(null);
                  setSavingPreset(false);
                }}
                className="min-h-[38px] rounded-xl px-3 text-xs text-[#9CA3AF] hover:text-white whitespace-nowrap"
              >
                Batal
              </button>
            </div>
            {presetError && (
              <p role="alert" className="text-xs text-[#FCA5A5]">
                {presetError}
              </p>
            )}
          </div>
        )}

        <div
          className={`overflow-x-auto no-scrollbar rounded-2xl bg-[#0D0F12] border border-white/[0.07] px-3 py-4 transition-opacity ${
            dsp.eqEnabled ? 'opacity-100' : 'opacity-45'
          }`}
        >
          <div className="grid grid-cols-10 gap-1.5 min-w-[460px]">
            {EQ_BAND_LABELS.map((label, idx) => {
              const val = dsp.eqGains[idx] ?? 0;
              return (
                <div key={label} className="flex flex-col items-center gap-2">
                  <span className="font-mono-num text-[10px] text-[#9CA3AF]">
                    {val > 0 ? `+${val.toFixed(0)}` : val.toFixed(0)}
                  </span>
                  <input
                    type="range"
                    min={-15}
                    max={15}
                    step={0.5}
                    value={val}
                    aria-label={`EQ ${label} Hz`}
                    onChange={(e) => handleBandChange(idx, Number(e.target.value))}
                    onDoubleClick={() => handleBandChange(idx, 0)}
                    className="eq-fader"
                  />
                  <span className="font-mono-num text-[11px] font-medium text-[#D1D5DB]">{label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Dynamic Range Compressor */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <ToggleSwitch
          checked={dsp.compressorEnabled}
          onChange={(v) => onChange({ compressorEnabled: v })}
          label="Dynamic Range Compressor"
          description="Menjaga volume suara penyiar tetap stabil dan padat saat siaran."
        />

        {dsp.compressorEnabled && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
              <span>Gain reduction aktif</span>
              <span ref={grTextRef} className="font-mono-num text-[#FBBF24]">0.0 dB</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#1A1D22]">
              <div
                ref={grBarRef}
                className="h-full w-full origin-right scale-x-0 rounded-full bg-[#F59E0B] transition-transform duration-75"
              />
            </div>
          </div>
        )}

        <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 transition-opacity ${dsp.compressorEnabled ? 'opacity-100' : 'opacity-45'}`}>
          <div>
            <FieldLabel htmlFor="c-thr" label="Threshold" value={`${dsp.compThresholdDb} dB`} />
            <input
              id="c-thr"
              type="range"
              min={-40}
              max={0}
              step={0.5}
              value={dsp.compThresholdDb}
              onChange={(e) => onChange({ compThresholdDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <FieldLabel htmlFor="c-rat" label="Ratio" value={`${dsp.compRatio.toFixed(1)}:1`} />
            <input
              id="c-rat"
              type="range"
              min={1}
              max={20}
              step={0.5}
              value={dsp.compRatio}
              onChange={(e) => onChange({ compRatio: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <FieldLabel htmlFor="c-att" label="Attack" value={`${dsp.compAttackMs} ms`} />
            <input
              id="c-att"
              type="range"
              min={1}
              max={250}
              step={1}
              value={dsp.compAttackMs}
              onChange={(e) => onChange({ compAttackMs: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <FieldLabel htmlFor="c-rel" label="Release" value={`${dsp.compReleaseMs} ms`} />
            <input
              id="c-rel"
              type="range"
              min={20}
              max={1000}
              step={10}
              value={dsp.compReleaseMs}
              onChange={(e) => onChange({ compReleaseMs: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <FieldLabel htmlFor="c-knee" label="Knee" value={`${dsp.compKneeDb} dB`} />
            <input
              id="c-knee"
              type="range"
              min={0}
              max={40}
              step={1}
              value={dsp.compKneeDb}
              onChange={(e) => onChange({ compKneeDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <FieldLabel htmlFor="c-mk" label="Makeup gain" value={formatDb(dsp.compMakeupDb)} />
            <input
              id="c-mk"
              type="range"
              min={0}
              max={24}
              step={0.5}
              value={dsp.compMakeupDb}
              onChange={(e) => onChange({ compMakeupDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>

        <ToggleSwitch
          checked={dsp.compAggressive}
          onChange={(v) => onChange({ compAggressive: v })}
          label="Aggressive mode"
          description="Menekan puncak sinyal seketika dengan knee keras dan attack cepat."
        />
      </div>

      {/* Limiter, High-Pass & Noise Gate */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <SectionHeading title="Filter & Pengaman Puncak" />

        <div className="space-y-3">
          <ToggleSwitch
            checked={dsp.limiterEnabled}
            onChange={(v) => onChange({ limiterEnabled: v })}
            label="Safety Limiter (anti clipping)"
            description="Menahan puncak audio agar tidak pecah di atas batas ceiling."
          />
          {dsp.limiterEnabled && (
            <div>
              <FieldLabel htmlFor="lim-c" label="Batas ceiling" value={`${dsp.limiterCeilingDb.toFixed(1)} dB`} />
              <input
                id="lim-c"
                type="range"
                min={-6}
                max={0}
                step={0.1}
                value={dsp.limiterCeilingDb}
                onChange={(e) => onChange({ limiterCeilingDb: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          )}

          <ToggleSwitch
            checked={dsp.deHumEnabled !== false}
            onChange={(v) => onChange({ deHumEnabled: v })}
            label="Peredam dengung & bising studio (De-Hum 50/60 Hz)"
            description="Menyaring dengung listrik 50/60 Hz, getaran rendah, desis halus, dan meredam bising latar saat jeda bicara."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
            <ToggleSwitch
              checked={dsp.highPassEnabled}
              onChange={(v) => onChange({ highPassEnabled: v })}
              label="High-Pass Filter (potong dengung)"
              description="Mengurangi gemuruh angin, AC, atau getaran meja (24 dB/oktaf)."
            />
            {dsp.highPassEnabled && (
              <div>
                <FieldLabel htmlFor="hpf-freq" label="Frekuensi cutoff" />
                <StudioSelect
                  id="hpf-freq"
                  value={dsp.highPassFreqHz}
                  onChange={(e) =>
                    onChange({ highPassFreqHz: Number(e.target.value) === 120 ? 120 : 80 })
                  }
                >
                  <option value={80}>80 Hz (Lembut)</option>
                  <option value={120}>120 Hz (Suara bicara)</option>
                </StudioSelect>
              </div>
            )}
          </div>

          <ToggleSwitch
            checked={dsp.gateEnabled}
            onChange={(v) => onChange({ gateEnabled: v })}
            label="Noise Gate"
            description="Meredam suara latar secara penuh dengan histeresis dan tahanan halus saat tidak ada yang berbicara."
          />
          {dsp.gateEnabled && (
            <div>
              <FieldLabel htmlFor="gate-thr" label="Ambang buka gate" value={`${dsp.gateThresholdDb} dB`} />
              <input
                id="gate-thr"
                type="range"
                min={-65}
                max={-20}
                step={1}
                value={dsp.gateThresholdDb}
                onChange={(e) => onChange({ gateThresholdDb: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
