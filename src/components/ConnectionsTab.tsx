import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Send,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  createDefaultServer,
  createDefaultStreamInfo,
} from '../types/broadcast';
import type {
  RelayServerConfig,
  RelaySettings,
  ServerProfile,
  ServerType,
  StreamInfoProfile,
  StreamSettings,
  TlsSettings,
} from '../types/broadcast';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { serverTypeLabel } from '../utils/config';
import { RelayTab } from './RelayTab';
import {
  ConfirmBanner,
  FieldLabel,
  SectionHeading,
  SegmentedControl,
  StudioInput,
  StudioSelect,
  ToggleSwitch,
} from './ui/Controls';

export type ConnectionsSubTab = 'servers' | 'relay' | 'info' | 'song';

function DraftNumberInput({
  id,
  value,
  min,
  max,
  fallback,
  onCommit,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  fallback: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      const clamped = Math.max(min, Math.min(max, fallback));
      setDraft(String(clamped));
      onCommit(clamped);
      return;
    }
    const parsed = Math.round(Number(trimmed));
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <StudioInput
      id={id}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (next.trim() !== '') {
          const parsed = Math.round(Number(next));
          if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
            onCommit(parsed);
          }
        }
      }}
      onBlur={(e) => commit(e.target.value)}
    />
  );
}

export function ConnectionsTab({
  subTab,
  onSubTabChange,
  servers,
  activeServerId,
  streamInfos,
  activeStreamInfoId,
  stream,
  relay,
  relayServerConfig,
  tls,
  activeSlotInfo,
  songFileName,
  onSaveServers,
  onSelectServer,
  onSaveStreamInfos,
  onSelectStreamInfo,
  onChangeStream,
  onChangeRelay,
  onRefreshRelayConfig,
  onSendSong,
  onPickSongFile,
  onClearSongFile,
  onFetchSongUrlNow,
  onNotify,
  onPath1SlotDetected,
}: {
  subTab: ConnectionsSubTab;
  onSubTabChange: (t: ConnectionsSubTab) => void;
  servers: ServerProfile[];
  activeServerId: string;
  streamInfos: StreamInfoProfile[];
  activeStreamInfoId: string;
  stream: StreamSettings;
  relay: RelaySettings;
  relayServerConfig: RelayServerConfig;
  tls: TlsSettings;
  activeSlotInfo: { active: number; max: number } | null;
  songFileName: string;
  onSaveServers: (next: ServerProfile[], nextActiveId?: string) => void;
  onSelectServer: (id: string) => void;
  onSaveStreamInfos: (next: StreamInfoProfile[], nextActiveId?: string) => void;
  onSelectStreamInfo: (id: string) => void;
  onChangeStream: (patch: Partial<StreamSettings>) => void;
  onChangeRelay: (patch: Partial<RelaySettings>) => void;
  onRefreshRelayConfig: () => void;
  onSendSong: (title: string) => void;
  onPickSongFile: () => void;
  onClearSongFile: () => void;
  onFetchSongUrlNow: () => Promise<void>;
  onNotify?: (msg: string) => void;
  onPath1SlotDetected?: (slot: { active: number; max: number }) => void;
}) {
  const [editingServer, setEditingServer] = useState<ServerProfile | null>(null);
  const [portDraft, setPortDraft] = useState('8000');
  const [sidDraft, setSidDraft] = useState('1');
  const [formError, setFormError] = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [showTurnCred, setShowTurnCred] = useState(false);
  const [testingSrv, setTestingSrv] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirmDeleteSrvId, setConfirmDeleteSrvId] = useState<string | null>(null);

  const [editingInfo, setEditingInfo] = useState<StreamInfoProfile | null>(null);
  const [confirmDeleteInfoId, setConfirmDeleteInfoId] = useState<string | null>(null);
  const [manualSong, setManualSong] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);

  const activeServer = servers.find((s) => s.id === activeServerId) ?? null;

  const openServerEditor = (srv: ServerProfile) => {
    setEditingServer({ ...srv });
    setPortDraft(String(srv.port || 8000));
    setSidDraft(String(srv.shoutcastSid || 1));
    setFormError(null);
    setTestResult(null);
    setShowPass(false);
    setShowTurnCred(false);
    setConfirmDeleteSrvId(null);
  };

  const handleCommitServer = () => {
    if (!editingServer) return;
    setFormError(null);
    const trimmedName = editingServer.name.trim() || 'Server Radio';

    if (editingServer.type === 'whip') {
      const whipUrl = editingServer.whipUrl.trim();
      try {
        const u = new URL(whipUrl);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') {
          throw new Error('bad-proto');
        }
      } catch {
        setFormError('Masukkan URL endpoint WebRTC WHIP yang valid (diawali https:// atau http://).');
        return;
      }
      const turnUrl = (editingServer.whipTurnUrl ?? '').trim();
      if (turnUrl && !/^(turn|turns|stun|stuns):/i.test(turnUrl)) {
        setFormError('URL server TURN/STUN harus diawali turn:, turns:, stun:, atau stuns:.');
        return;
      }
      const nextItem: ServerProfile = {
        ...editingServer,
        name: trimmedName,
        whipUrl,
        whipTurnUrl: turnUrl,
        whipTurnUsername: (editingServer.whipTurnUsername ?? '').trim(),
        whipTurnCredential: editingServer.whipTurnCredential ?? '',
      };
      const exists = servers.some((s) => s.id === nextItem.id);
      const nextList = exists
        ? servers.map((s) => (s.id === nextItem.id ? nextItem : s))
        : [...servers, nextItem];
      onSaveServers(nextList, nextItem.id);
      setEditingServer(null);
      setTestResult(null);
      return;
    }

    const host = editingServer.host.trim();
    if (!host) {
      setFormError('Alamat host / IP server radio wajib diisi.');
      return;
    }
    if (/\s/.test(host) || host.includes('://')) {
      setFormError('Masukkan nama host atau IP saja tanpa spasi maupun http:// / https://.');
      return;
    }
    if (/[\\/?#]/.test(host)) {
      setFormError('Alamat host tidak boleh mengandung path atau tanda "/". Masukkan mountpoint di kolom Mountpoint.');
      return;
    }
    if (/^[^:\[\]]+:\d+$/.test(host)) {
      setFormError('Pisahkan nomor port ke kolom Port, bukan di dalam Alamat host.');
      return;
    }
    const customStatsUrl = editingServer.customStatsUrl.trim();
    if (customStatsUrl) {
      try {
        const u = new URL(customStatsUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          throw new Error('bad-proto');
        }
      } catch {
        setFormError('URL statistik pendengar kustom harus diawali http:// atau https://.');
        return;
      }
    }
    const parsedPort = Number(portDraft.trim());
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setFormError('Port harus berupa angka bulat antara 1 hingga 65535.');
      return;
    }
    const parsedSid = Math.max(1, Math.round(Number(sidDraft.trim()) || 1));

    const nextItem: ServerProfile = {
      ...editingServer,
      name: trimmedName,
      host,
      port: parsedPort,
      shoutcastSid: parsedSid,
      customStatsUrl,
    };
    const exists = servers.some((s) => s.id === nextItem.id);
    const nextList = exists
      ? servers.map((s) => (s.id === nextItem.id ? nextItem : s))
      : [...servers, nextItem];
    onSaveServers(nextList, nextItem.id);
    setEditingServer(null);
    setTestResult(null);
  };

  const handleDeleteServer = (id: string) => {
    const next = servers.filter((s) => s.id !== id);
    const nextActive = activeServerId === id ? (next[0]?.id ?? '') : activeServerId;
    onSaveServers(next, nextActive);
    setConfirmDeleteSrvId(null);
  };

  const handleDuplicateServer = (srv: ServerProfile) => {
    const copy = createDefaultServer({ ...srv, id: undefined, name: `${srv.name} (Salinan)` });
    onSaveServers([...servers, copy], copy.id);
  };

  const handleTestServer = async (srv: ServerProfile) => {
    setTestingSrv(true);
    setTestResult(null);
    try {
      if (srv.type === 'whip') {
        try {
          const u = new URL(srv.whipUrl.trim());
          if (u.protocol !== 'https:' && u.protocol !== 'http:') {
            throw new Error('URL WHIP harus https:// atau http://');
          }
          setTestResult({ ok: true, message: 'Format URL WHIP valid. Koneksi WebRTC dilakukan saat siaran dimulai.' });
        } catch {
          setTestResult({ ok: false, message: 'URL endpoint WebRTC WHIP tidak valid.' });
        }
        return;
      }
      const cleanHost = srv.host.trim();
      if (!cleanHost) {
        setTestResult({ ok: false, message: 'Alamat host server wajib diisi terlebih dahulu.' });
        return;
      }
      const res = await fetchWithTimeout(
        '/api/test-server',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            host: cleanHost,
            port: srv.port,
            protocol: srv.type,
            tls: srv.tls,
            rejectUnauthorized: !tls.ignoreCertErrors,
            customCa: tls.customCaPem || undefined,
          }),
        },
        12_000,
      );
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setTestResult({ ok: false, message: 'Server uji koneksi tidak mengembalikan respons JSON yang valid.' });
        return;
      }
      const data = (await res.json()) as { ok: boolean; message?: string; error?: string; latencyMs?: number };
      setTestResult({
        ok: data.ok,
        message: data.ok ? `${data.message} (${data.latencyMs ?? 0} ms)` : data.error || 'Gagal terhubung.',
      });
    } catch {
      setTestResult({ ok: false, message: 'Gagal menjalankan uji koneksi.' });
    } finally {
      setTestingSrv(false);
    }
  };

  const handleCommitInfo = () => {
    if (!editingInfo) return;
    const item = { ...editingInfo, name: editingInfo.name.trim() || 'Radio ShawtLive' };
    const exists = streamInfos.some((i) => i.id === item.id);
    const next = exists ? streamInfos.map((i) => (i.id === item.id ? item : i)) : [...streamInfos, item];
    onSaveStreamInfos(next, item.id);
    setEditingInfo(null);
  };

  const handleDeleteInfo = (id: string) => {
    if (streamInfos.length <= 1) return;
    const next = streamInfos.filter((i) => i.id !== id);
    onSaveStreamInfos(next, activeStreamInfoId === id ? next[0].id : activeStreamInfoId);
    setConfirmDeleteInfoId(null);
  };

  return (
    <div className="space-y-6">
      <SegmentedControl
        fullWidth
        value={subTab}
        onChange={onSubTabChange}
        options={[
          { value: 'servers', label: 'Server' },
          { value: 'relay', label: 'Jalur Worker' },
          { value: 'info', label: 'Info Stream' },
          { value: 'song', label: 'Judul & Stream' },
        ]}
      />

      {subTab === 'servers' && (
        <div className="space-y-5">
          {!editingServer ? (
            <>
              <SectionHeading
                title="Daftar Server Siaran"
                description="Simpan profil Icecast, SHOUTcast v1/v2, Radio.co, atau WebRTC WHIP tanpa batas."
                action={
                  <button
                    type="button"
                    onClick={() => openServerEditor(createDefaultServer())}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#E5483F] px-3.5 text-xs font-semibold text-white hover:bg-[#d13b33] whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Tambah</span>
                  </button>
                }
              />

              {confirmDeleteSrvId && (() => {
                const target = servers.find((s) => s.id === confirmDeleteSrvId);
                if (!target) return null;
                return (
                  <ConfirmBanner
                    message={`Hapus profil server "${target.name}"?`}
                    confirmLabel="Hapus"
                    onConfirm={() => handleDeleteServer(target.id)}
                    onCancel={() => setConfirmDeleteSrvId(null)}
                  />
                );
              })()}

              {servers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/[0.14] bg-[#101215] px-5 py-10 text-center space-y-3">
                  <p className="text-sm font-medium text-[#E5E7EB]">Belum ada server radio</p>
                  <p className="text-xs text-[#9CA3AF] max-w-sm mx-auto leading-relaxed">
                    Tambahkan detail server Icecast, SHOUTcast, Radio.co, atau endpoint WebRTC WHIP untuk mulai siaran.
                  </p>
                  <button
                    type="button"
                    onClick={() => openServerEditor(createDefaultServer())}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#22262E] border border-white/[0.09] px-4 text-xs font-semibold text-white hover:bg-[#2B303A]"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Buat Profil Server</span>
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
                  {servers.map((srv) => {
                    const selected = srv.id === activeServerId;
                    return (
                      <div
                        key={srv.id}
                        className={`flex items-center justify-between gap-3 px-4 py-3.5 transition-colors ${
                          selected ? 'bg-[#191D24]' : 'hover:bg-white/[0.02]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectServer(srv.id)}
                          className="flex flex-1 items-center gap-3 text-left min-w-0"
                        >
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                              selected ? 'border-[#E5483F] bg-[#E5483F]' : 'border-white/25'
                            }`}
                          >
                            {selected && <Check className="h-3 w-3 text-white stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#F3F4F6] truncate">{srv.name}</div>
                            <div className="mt-0.5 text-xs text-[#9CA3AF] font-mono-num truncate">
                              {serverTypeLabel(srv.type)} ·{' '}
                              {srv.type === 'whip'
                                ? srv.whipUrl || 'URL WHIP kosong'
                                : `${srv.host || 'Host kosong'}:${srv.port}${
                                    srv.type === 'icecast' || srv.type === 'radioco'
                                      ? srv.mountpoint
                                      : ` (SID ${srv.shoutcastSid})`
                                  }`}
                              {srv.tls ? ' · TLS' : ''}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDuplicateServer(srv)}
                            aria-label={`Duplikat ${srv.name}`}
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openServerEditor(srv)}
                            aria-label={`Edit ${srv.name}`}
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSrvId(srv.id)}
                            aria-label={`Hapus ${srv.name}`}
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F87171] hover:bg-white/[0.06]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              <SectionHeading
                title={servers.some((s) => s.id === editingServer.id) ? 'Edit Server' : 'Tambah Server'}
                description="Kredensial disimpan lokal di perangkat Anda dan tidak pernah dicatat di log."
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <FieldLabel htmlFor="srv-name" label="Nama profil" />
                  <StudioInput
                    id="srv-name"
                    value={editingServer.name}
                    onChange={(e) => setEditingServer({ ...editingServer, name: e.target.value })}
                    placeholder="Contoh: Studio Utama"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="srv-type" label="Tipe server" />
                  <StudioSelect
                    id="srv-type"
                    value={editingServer.type}
                    onChange={(e) => {
                      const type = e.target.value as ServerType;
                      setFormError(null);
                      const isShout = type === 'shoutcast1' || type === 'shoutcast2';
                      const nextUsername = isShout
                        ? editingServer.username === 'source'
                          ? ''
                          : editingServer.username
                        : editingServer.username || 'source';
                      setEditingServer({
                        ...editingServer,
                        type,
                        username: nextUsername,
                        mountpoint: type === 'radioco' ? '/live' : editingServer.mountpoint || '/stream',
                      });
                    }}
                  >
                    <option value="icecast">Icecast 2 / AzuraCast</option>
                    <option value="shoutcast1">SHOUTcast v1</option>
                    <option value="shoutcast2">SHOUTcast v2</option>
                    <option value="radioco">Radio.co</option>
                    <option value="whip">WebRTC (WHIP — Latensi Rendah)</option>
                  </StudioSelect>
                </div>

                {editingServer.type === 'whip' ? (
                  <>
                    <div className="sm:col-span-2">
                      <FieldLabel htmlFor="srv-whip" label="URL Endpoint WHIP (RFC 9725)" />
                      <StudioInput
                        id="srv-whip"
                        value={editingServer.whipUrl}
                        onChange={(e) => {
                          setFormError(null);
                          setEditingServer({ ...editingServer, whipUrl: e.target.value });
                        }}
                        placeholder="https://customer-xxx.cloudflarestream.com/.../webRTC/publish"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <FieldLabel htmlFor="srv-whip-tok" label="Bearer Token (opsional)" />
                      <div className="relative">
                        <StudioInput
                          id="srv-whip-tok"
                          type={showPass ? 'text' : 'password'}
                          value={editingServer.whipToken}
                          onChange={(e) => setEditingServer({ ...editingServer, whipToken: e.target.value })}
                          placeholder="Token otorisasi WHIP"
                          className="pr-11"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass((v) => !v)}
                          aria-label={showPass ? 'Sembunyikan token' : 'Tampilkan token'}
                          className="absolute right-1 top-1 flex h-[36px] w-[36px] items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white"
                        >
                          {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <div className="sm:col-span-2 pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="sm:col-span-2">
                        <FieldLabel htmlFor="srv-turn-url" label="Server TURN / STUN kustom (opsional)" />
                        <StudioInput
                          id="srv-turn-url"
                          value={editingServer.whipTurnUrl ?? ''}
                          onChange={(e) => {
                            setFormError(null);
                            setEditingServer({ ...editingServer, whipTurnUrl: e.target.value });
                          }}
                          placeholder="turns:turn.radioku.com:5349"
                        />
                        <p className="mt-1 text-[11px] text-[#8B92A0]">
                          Berguna di jaringan kantor/seluler dengan firewall ketat. Header <span className="font-mono">Link: rel=&quot;ice-server&quot;</span> dari server WHIP juga didukung otomatis.
                        </p>
                      </div>
                      <div>
                        <FieldLabel htmlFor="srv-turn-user" label="Username TURN (opsional)" />
                        <StudioInput
                          id="srv-turn-user"
                          value={editingServer.whipTurnUsername ?? ''}
                          onChange={(e) => setEditingServer({ ...editingServer, whipTurnUsername: e.target.value })}
                          placeholder="turnuser"
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="srv-turn-cred" label="Kredensial TURN (opsional)" />
                        <div className="relative">
                          <StudioInput
                            id="srv-turn-cred"
                            type={showTurnCred ? 'text' : 'password'}
                            value={editingServer.whipTurnCredential ?? ''}
                            onChange={(e) =>
                              setEditingServer({ ...editingServer, whipTurnCredential: e.target.value })
                            }
                            placeholder="password / credential"
                            className="pr-11"
                          />
                          <button
                            type="button"
                            onClick={() => setShowTurnCred((v) => !v)}
                            aria-label={showTurnCred ? 'Sembunyikan kredensial' : 'Tampilkan kredensial'}
                            className="absolute right-1 top-1 flex h-[36px] w-[36px] items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white"
                          >
                            {showTurnCred ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <FieldLabel htmlFor="srv-host" label="Alamat host / IP (tanpa http://)" />
                      <StudioInput
                        id="srv-host"
                        value={editingServer.host}
                        onChange={(e) => {
                          setFormError(null);
                          setEditingServer({ ...editingServer, host: e.target.value });
                        }}
                        placeholder="stream.radioku.com"
                      />
                    </div>
                    <div>
                      <FieldLabel
                        htmlFor="srv-port"
                        label={
                          editingServer.type === 'shoutcast1' || editingServer.type === 'shoutcast2'
                            ? 'Port dasar (source di port + 1)'
                            : 'Port'
                        }
                      />
                      <StudioInput
                        id="srv-port"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={65535}
                        value={portDraft}
                        onChange={(e) => {
                          setFormError(null);
                          setPortDraft(e.target.value);
                          const n = Number(e.target.value.trim());
                          if (Number.isInteger(n) && n >= 1 && n <= 65535) {
                            setEditingServer({ ...editingServer, port: n });
                          }
                        }}
                        onBlur={() => {
                          const n = Number(portDraft.trim());
                          if (Number.isInteger(n) && n >= 1 && n <= 65535) {
                            setPortDraft(String(n));
                            setEditingServer({ ...editingServer, port: n });
                          }
                        }}
                      />
                    </div>

                    <div>
                      <FieldLabel htmlFor="srv-pass" label="Password source / DJ" />
                      <div className="relative">
                        <StudioInput
                          id="srv-pass"
                          type={showPass ? 'text' : 'password'}
                          value={editingServer.password}
                          onChange={(e) => setEditingServer({ ...editingServer, password: e.target.value })}
                          placeholder="Masukkan password"
                          className="pr-11"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass((v) => !v)}
                          aria-label={showPass ? 'Sembunyikan password' : 'Tampilkan password'}
                          className="absolute right-1 top-1 flex h-[36px] w-[36px] items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white"
                        >
                          {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    {(editingServer.type === 'icecast' ||
                      editingServer.type === 'radioco' ||
                      editingServer.type === 'shoutcast2') && (
                      <div>
                        <FieldLabel
                          htmlFor="srv-user"
                          label={editingServer.type === 'shoutcast2' ? 'DJ Username (opsional)' : 'Username Icecast'}
                        />
                        <StudioInput
                          id="srv-user"
                          value={editingServer.username}
                          onChange={(e) => setEditingServer({ ...editingServer, username: e.target.value })}
                          placeholder={editingServer.type === 'shoutcast2' ? 'djname' : 'source'}
                        />
                      </div>
                    )}

                    {(editingServer.type === 'icecast' || editingServer.type === 'radioco') && (
                      <>
                        <div>
                          <FieldLabel htmlFor="srv-mount" label="Mountpoint" />
                          <StudioInput
                            id="srv-mount"
                            value={editingServer.mountpoint}
                            onChange={(e) => {
                              setFormError(null);
                              setEditingServer({ ...editingServer, mountpoint: e.target.value });
                            }}
                            placeholder="/live"
                          />
                          {editingServer.mountpoint.replace(/\s+/g, '') === '/' && (
                            <p className="mt-1.5 text-[11px] leading-relaxed text-[#9CA3AF]">
                              Mountpoint <span className="font-mono">/</span> digunakan oleh sebagian panel DJ (misalnya AzuraCast / Liquidsoap / Centova AutoDJ). Jika server membalas 404 atau 401, coba ganti sesuai mountpoint di panel (contoh: <span className="font-mono">/stream</span> atau <span className="font-mono">/live</span>).
                            </p>
                          )}
                        </div>
                        <div>
                          <FieldLabel htmlFor="srv-method" label="Metode protokol Icecast" />
                          <StudioSelect
                            id="srv-method"
                            value={editingServer.icecastMethod}
                            onChange={(e) => {
                              const v = e.target.value;
                              setEditingServer({
                                ...editingServer,
                                icecastMethod:
                                  v === 'SOURCE' ? 'SOURCE' : v === 'ICE1' ? 'ICE1' : 'PUT',
                              });
                            }}
                          >
                            <option value="PUT">PUT (Icecast 2.4+ · auto fallback)</option>
                            <option value="SOURCE">SOURCE (HTTP/1.0 · Icecast lama)</option>
                            <option value="ICE1">SOURCE (ICE/1.0 — server lama / kompatibel)</option>
                          </StudioSelect>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-[#8B92A0]">
                            Otomatis beralih bila metode awal ditolak, timeout, atau koneksi ditutup (kecuali 401/403/404). Untuk Icecast lama / Centova Cast, coba <span className="font-mono">SOURCE (HTTP/1.0)</span> atau <span className="font-mono">SOURCE (ICE/1.0)</span>, dan pastikan username memakai <span className="font-mono">source</span> atau username DJ.
                          </p>
                        </div>
                        {editingServer.type === 'radioco' && (
                          <div className="sm:col-span-2">
                            <p className="text-[11px] leading-relaxed text-[#8B92A0]">
                              Radio.co: jika dashboard Anda memberikan kredensial Live DJ bergaya SHOUTcast (tanpa mountpoint), pilih tipe <span className="text-[#D1D5DB]">SHOUTcast v1/v2</span>. Untuk jumlah pendengar, isi URL status publik Radio.co pada kolom statistik kustom di bawah.
                            </p>
                          </div>
                        )}
                      </>
                    )}

                    {editingServer.type === 'shoutcast1' && (
                      <div className="sm:col-span-2">
                        <p className="text-[11px] leading-relaxed text-[#8B92A0]">
                          SHOUTcast hanya mendukung codec <span className="text-[#D1D5DB]">MP3</span> atau <span className="text-[#D1D5DB]">AAC</span>. Mode v1 memakai 1 stream per port (tanpa SID).
                        </p>
                      </div>
                    )}

                    {editingServer.type === 'shoutcast2' && (
                      <div>
                        <FieldLabel htmlFor="srv-sid" label="Stream ID (SID)" />
                        <StudioInput
                          id="srv-sid"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={sidDraft}
                          onChange={(e) => {
                            setSidDraft(e.target.value);
                            const n = Math.round(Number(e.target.value.trim()));
                            if (Number.isFinite(n) && n >= 1) {
                              setEditingServer({ ...editingServer, shoutcastSid: n });
                            }
                          }}
                          onBlur={() => {
                            const n = Math.max(1, Math.round(Number(sidDraft.trim()) || 1));
                            setSidDraft(String(n));
                            setEditingServer({ ...editingServer, shoutcastSid: n });
                          }}
                        />
                        <p className="mt-1.5 text-[11px] leading-relaxed text-[#8B92A0]">
                          SHOUTcast hanya mendukung codec <span className="text-[#D1D5DB]">MP3</span> atau <span className="text-[#D1D5DB]">AAC</span>.
                        </p>
                      </div>
                    )}

                    <div className="sm:col-span-2 pt-1">
                      <ToggleSwitch
                        checked={editingServer.tls}
                        onChange={(v) => setEditingServer({ ...editingServer, tls: v })}
                        label="Gunakan enkripsi SSL/TLS"
                        description="Aktifkan jika server radio mendukung koneksi source terenkripsi."
                      />
                    </div>

                    <div className="sm:col-span-2 pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <FieldLabel htmlFor="srv-stats-url" label="URL statistik pendengar kustom" />
                        <StudioInput
                          id="srv-stats-url"
                          value={editingServer.customStatsUrl}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, customStatsUrl: e.target.value })
                          }
                          placeholder="Opsional (contoh: JSON AzuraCast)"
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="srv-stats-mount" label="Mountpoint statistik kustom" />
                        <StudioInput
                          id="srv-stats-mount"
                          value={editingServer.customStatsMount}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, customStatsMount: e.target.value })
                          }
                          placeholder="Opsional (contoh: /radio.mp3)"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {formError && (
                <p role="alert" className="text-xs leading-relaxed text-[#FCA5A5]">
                  {formError}
                </p>
              )}

              {testResult && (
                <p className={`text-xs leading-relaxed ${testResult.ok ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}`}>
                  {testResult.message}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => {
                    const parsedPort = Number(portDraft.trim());
                    handleTestServer({
                      ...editingServer,
                      port: Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
                        ? parsedPort
                        : editingServer.port,
                    });
                  }}
                  disabled={testingSrv}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-4 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] disabled:opacity-50 whitespace-nowrap"
                >
                  {testingSrv ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}
                  <span>Uji Koneksi</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingServer(null);
                      setFormError(null);
                      setTestResult(null);
                    }}
                    className="min-h-[44px] rounded-xl px-4 text-xs font-medium text-[#A1A7B3] hover:text-white hover:bg-white/[0.06]"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitServer}
                    className="min-h-[44px] rounded-xl bg-[#E5483F] px-5 text-xs font-semibold text-white hover:bg-[#d13b33]"
                  >
                    Simpan Server
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'relay' && (
        <RelayTab
          relay={relay}
          serverConfig={relayServerConfig}
          activeSlotInfo={activeSlotInfo}
          onChange={onChangeRelay}
          onRefreshConfig={onRefreshRelayConfig}
          onNotify={onNotify}
          onPath1SlotDetected={onPath1SlotDetected}
        />
      )}

      {subTab === 'info' && (
        <div className="space-y-5">
          {!editingInfo ? (
            <>
              <SectionHeading
                title="Profil Info Stream"
                description="Informasi stasiun atau acara yang tampil di pemutar pendengar dan direktori radio."
                action={
                  <button
                    type="button"
                    onClick={() => setEditingInfo(createDefaultStreamInfo({ name: 'Acara Baru' }))}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#22262E] border border-white/[0.09] px-3.5 text-xs font-semibold text-white hover:bg-[#2B303A] whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Tambah</span>
                  </button>
                }
              />

              {confirmDeleteInfoId && (() => {
                const target = streamInfos.find((i) => i.id === confirmDeleteInfoId);
                if (!target) return null;
                return (
                  <ConfirmBanner
                    message={`Hapus profil info stream "${target.name}"?`}
                    confirmLabel="Hapus"
                    onConfirm={() => handleDeleteInfo(target.id)}
                    onCancel={() => setConfirmDeleteInfoId(null)}
                  />
                );
              })()}

              <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
                {streamInfos.map((info) => {
                  const selected = info.id === activeStreamInfoId;
                  return (
                    <div
                      key={info.id}
                      className={`flex items-center justify-between gap-3 px-4 py-3.5 ${
                        selected ? 'bg-[#191D24]' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectStreamInfo(info.id)}
                        className="flex flex-1 items-center gap-3 text-left min-w-0"
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            selected ? 'border-[#E5483F] bg-[#E5483F]' : 'border-white/25'
                          }`}
                        >
                          {selected && <Check className="h-3 w-3 text-white stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#F3F4F6] truncate">{info.name}</div>
                          <div className="text-xs text-[#9CA3AF] truncate">
                            {info.genre || 'Umum'} · {info.isPublic ? 'Publik' : 'Privat'}
                            {info.description ? ` · ${info.description}` : ''}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingInfo({ ...info });
                            setConfirmDeleteInfoId(null);
                          }}
                          aria-label={`Edit ${info.name}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        {streamInfos.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteInfoId(info.id)}
                            aria-label={`Hapus ${info.name}`}
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F87171] hover:bg-white/[0.06]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <SectionHeading title="Detail Info Stream" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <FieldLabel htmlFor="info-name" label="Nama stasiun / acara" />
                  <StudioInput
                    id="info-name"
                    value={editingInfo.name}
                    onChange={(e) => setEditingInfo({ ...editingInfo, name: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="info-genre" label="Genre" />
                  <StudioInput
                    id="info-genre"
                    value={editingInfo.genre}
                    onChange={(e) => setEditingInfo({ ...editingInfo, genre: e.target.value })}
                    placeholder="Pop, Indie, Talkshow"
                  />
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor="info-desc" label="Deskripsi" />
                  <StudioInput
                    id="info-desc"
                    value={editingInfo.description}
                    onChange={(e) => setEditingInfo({ ...editingInfo, description: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor="info-url" label="Situs web" />
                  <StudioInput
                    id="info-url"
                    value={editingInfo.url}
                    onChange={(e) => setEditingInfo({ ...editingInfo, url: e.target.value })}
                    placeholder="https://radioku.com"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="info-irc" label="IRC (opsional)" />
                  <StudioInput
                    id="info-irc"
                    value={editingInfo.irc}
                    onChange={(e) => setEditingInfo({ ...editingInfo, irc: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="info-icq" label="ICQ / Kontak (opsional)" />
                  <StudioInput
                    id="info-icq"
                    value={editingInfo.icq}
                    onChange={(e) => setEditingInfo({ ...editingInfo, icq: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor="info-aim" label="AIM / Handle lain (opsional)" />
                  <StudioInput
                    id="info-aim"
                    value={editingInfo.aim}
                    onChange={(e) => setEditingInfo({ ...editingInfo, aim: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <ToggleSwitch
                    checked={editingInfo.isPublic}
                    onChange={(v) => setEditingInfo({ ...editingInfo, isPublic: v })}
                    label="Publikasikan ke direktori server (ice-public)"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setEditingInfo(null)}
                  className="min-h-[44px] rounded-xl px-4 text-xs font-medium text-[#A1A7B3] hover:text-white"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleCommitInfo}
                  className="min-h-[44px] rounded-xl bg-[#E5483F] px-5 text-xs font-semibold text-white hover:bg-[#d13b33]"
                >
                  Simpan Info
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'song' && (
        <div className="space-y-6">
          {/* Manual song update */}
          <div className="space-y-3">
            <SectionHeading
              title="Pembaruan Judul Siaran"
              description="Mountpoint Icecast dan password SHOUTcast otomatis di-URL-encode agar aman untuk karakter khusus."
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = manualSong.trim();
                if (!trimmed || !activeServer || activeServer.type === 'whip') return;
                onSendSong(trimmed);
                setManualSong('');
              }}
              className="flex items-center gap-2"
            >
              <StudioInput
                value={manualSong}
                onChange={(e) => setManualSong(e.target.value)}
                placeholder="Ketik Judul / Pengisi Siaran"
              />
              <button
                type="submit"
                disabled={!manualSong.trim() || !activeServer || activeServer.type === 'whip'}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Kirim</span>
              </button>
            </form>

            {stream.songHistory.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-xs text-[#8B92A0]">Riwayat terakhir (ketuk untuk kirim ulang)</span>
                <div className="flex flex-wrap gap-1.5">
                  {stream.songHistory.slice(0, 8).map((title) => (
                    <button
                      key={title}
                      type="button"
                      onClick={() => onSendSong(title)}
                      className="min-h-[34px] max-w-full truncate rounded-lg bg-[#1A1D22] border border-white/[0.08] px-3 text-xs text-[#D1D5DB] hover:bg-[#23272F] hover:text-white"
                    >
                      {title}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <FieldLabel htmlFor="song-prefix" label="Awalan (prefix)" />
                <StudioInput
                  id="song-prefix"
                  value={stream.songPrefix}
                  onChange={(e) => onChangeStream({ songPrefix: e.target.value })}
                  placeholder="LIVE: "
                />
              </div>
              <div>
                <FieldLabel htmlFor="song-suffix" label="Akhiran (suffix)" />
                <StudioInput
                  id="song-suffix"
                  value={stream.songSuffix}
                  onChange={(e) => onChangeStream({ songSuffix: e.target.value })}
                  placeholder=" | ShawtLive"
                />
              </div>
              <div>
                <FieldLabel htmlFor="song-delay" label="Tunda kirim (detik)" />
                <DraftNumberInput
                  id="song-delay"
                  min={0}
                  max={120}
                  fallback={0}
                  value={stream.songDelaySec}
                  onCommit={(v) => onChangeStream({ songDelaySec: v })}
                />
              </div>
            </div>
          </div>

          {/* Update from file */}
          <div className="border-t border-white/[0.07] pt-5 space-y-3">
            <ToggleSwitch
              checked={stream.songUpdateFromFile}
              onChange={(v) => onChangeStream({ songUpdateFromFile: v })}
              label="Baca judul siaran otomatis dari file .txt"
              description="Cocok untuk keluaran Now Playing dari software DJ atau pemutar lokal."
            />
            {stream.songUpdateFromFile && (
              <div className="space-y-3 pl-0 sm:pl-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onPickSongFile}
                    className="flex min-h-[42px] items-center gap-2 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3.5 text-xs font-medium text-[#F3F4F6] hover:bg-[#23272F]"
                  >
                    <FileText className="h-4 w-4" />
                    <span>{songFileName ? `File: ${songFileName}` : 'Pilih file .txt'}</span>
                  </button>
                  {songFileName && (
                    <button
                      type="button"
                      onClick={onClearSongFile}
                      className="min-h-[42px] rounded-xl px-3 text-xs text-[#9CA3AF] hover:text-[#F87171]"
                    >
                      Lepas
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel htmlFor="song-file-int" label="Interval cek file (detik)" />
                    <DraftNumberInput
                      id="song-file-int"
                      min={2}
                      max={120}
                      fallback={5}
                      value={stream.songFileIntervalSec}
                      onCommit={(v) => onChangeStream({ songFileIntervalSec: v })}
                    />
                  </div>
                  <div className="flex items-end">
                    <ToggleSwitch
                      checked={stream.songFileFirstLineOnly}
                      onChange={(v) => onChangeStream({ songFileFirstLineOnly: v })}
                      label="Baca baris pertama saja"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Update from URL */}
          <div className="border-t border-white/[0.07] pt-5 space-y-3">
            <ToggleSwitch
              checked={stream.songUpdateFromUrl}
              onChange={(v) => onChangeStream({ songUpdateFromUrl: v })}
              label="Ambil judul siaran otomatis dari URL"
              description="Mendukung teks polos atau respons JSON (mis. now_playing.song.text)."
            />
            {stream.songUpdateFromUrl && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor="song-url" label="URL sumber judul siaran" />
                  <StudioInput
                    id="song-url"
                    value={stream.songUrl}
                    onChange={(e) => onChangeStream({ songUrl: e.target.value })}
                    placeholder="https://example.com/nowplaying.txt"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="song-json-path" label="Path JSON (kosongkan jika teks polos)" />
                  <StudioInput
                    id="song-json-path"
                    value={stream.songUrlJsonPath}
                    onChange={(e) => onChangeStream({ songUrlJsonPath: e.target.value })}
                    placeholder="now_playing.song.text"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="song-url-int" label="Interval cek (detik)" />
                  <DraftNumberInput
                    id="song-url-int"
                    min={5}
                    max={300}
                    fallback={10}
                    value={stream.songUrlIntervalSec}
                    onCommit={(v) => onChangeStream({ songUrlIntervalSec: v })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="button"
                    disabled={fetchingUrl || !stream.songUrl.trim()}
                    onClick={async () => {
                      setFetchingUrl(true);
                      try {
                        await onFetchSongUrlNow();
                      } finally {
                        setFetchingUrl(false);
                      }
                    }}
                    className="flex min-h-[40px] items-center gap-2 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3.5 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] disabled:opacity-40"
                  >
                    {fetchingUrl && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Ambil & Kirim Sekarang</span>
                  </button>
                </div>
              </div>
            )}

            <ToggleSwitch
              checked={stream.songUpdateFromDeck}
              onChange={(v) => onChangeStream({ songUpdateFromDeck: v })}
              label="Gunakan nama file dari Deck Audio Sekunder"
              description="Saat memutar file lokal di input sekunder, judulnya otomatis dikirim ke server."
            />
          </div>

          {/* Connection automation */}
          <div className="border-t border-white/[0.07] pt-5 space-y-3">
            <SectionHeading title="Otomasi Koneksi & Statistik" />
            <ToggleSwitch
              checked={stream.connectAtStartup}
              onChange={(v) => onChangeStream({ connectAtStartup: v })}
              label="Hubungkan otomatis saat aplikasi dibuka"
              description="Browser tertentu memerlukan satu ketukan pengguna sebelum audio/mikrofon dapat dimulai."
            />
            <ToggleSwitch
              checked={stream.autoReconnect}
              onChange={(v) => onChangeStream({ autoReconnect: v })}
              label="Sambung ulang otomatis jika terputus"
            />
            {stream.autoReconnect && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="rec-delay" label="Jeda sambung ulang (detik)" />
                  <DraftNumberInput
                    id="rec-delay"
                    min={2}
                    max={120}
                    fallback={5}
                    value={stream.reconnectDelaySec}
                    onCommit={(v) => onChangeStream({ reconnectDelaySec: v })}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="rec-max" label="Batas percobaan (0 = tanpa batas)" />
                  <DraftNumberInput
                    id="rec-max"
                    min={0}
                    max={100}
                    fallback={0}
                    value={stream.maxReconnectAttempts}
                    onCommit={(v) => onChangeStream({ maxReconnectAttempts: v })}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <FieldLabel htmlFor="sig-conn" label="Siaran otomatis saat ada sinyal (detik)" />
                <DraftNumberInput
                  id="sig-conn"
                  min={0}
                  max={600}
                  fallback={0}
                  value={stream.connectOnSignalSec}
                  onCommit={(v) => onChangeStream({ connectOnSignalSec: v })}
                />
              </div>
              <div>
                <FieldLabel htmlFor="sil-disc" label="Putus otomatis saat hening (detik)" />
                <DraftNumberInput
                  id="sil-disc"
                  min={0}
                  max={3600}
                  fallback={0}
                  value={stream.disconnectOnSilenceSec}
                  onCommit={(v) => onChangeStream({ disconnectOnSilenceSec: v })}
                />
              </div>
            </div>

            <ToggleSwitch
              checked={stream.fetchListenerStats}
              onChange={(v) => onChangeStream({ fetchListenerStats: v })}
              label="Tampilkan jumlah pendengar aktif"
              description="Disembunyikan otomatis jika server tidak menyediakan statistik pendengar."
            />
          </div>
        </div>
      )}
    </div>
  );
}
