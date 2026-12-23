export interface WhipOptions {
  endpointUrl: string;
  bearerToken?: string;
  stereo: boolean;
  dtx: boolean;
  fec: boolean;
  bitrateKbps: number;
  turnServer?: {
    url: string;
    username?: string;
    credential?: string;
  };
  timeoutMs?: number;
  onStateChange?: (state: RTCPeerConnectionState) => void;
}

function isValidIceUrl(url: string): boolean {
  return /^(stuns?|turns?):/i.test(url.trim());
}

function parseIceServerLinks(linkHeader: string | null): RTCIceServer[] {
  if (!linkHeader) return [];
  const servers: RTCIceServer[] = [];
  for (const part of linkHeader.split(',')) {
    const trimmed = part.trim();
    const urlMatch = trimmed.match(/^<([^>]+)>/);
    if (!urlMatch) continue;
    const rawUrl = urlMatch[1].trim();
    if (!isValidIceUrl(rawUrl)) continue;
    if (!/;\s*rel="?ice-server"?/i.test(trimmed)) continue;
    const server: RTCIceServer = { urls: rawUrl };
    const userMatch = trimmed.match(/;\s*username="([^"]*)"/i) ?? trimmed.match(/;\s*username=([^;,\s]+)/i);
    const credMatch = trimmed.match(/;\s*credential="([^"]*)"/i) ?? trimmed.match(/;\s*credential=([^;,\s]+)/i);
    if (servers.length >= 8) break;
    if (userMatch?.[1]) server.username = userMatch[1].slice(0, 256);
    if (credMatch?.[1]) server.credential = credMatch[1].slice(0, 512);
    servers.push(server);
  }
  return servers;
}

function tuneOpusSdp(sdp: string, opts: WhipOptions): string {
  const lines = sdp.split(/\r\n/);
  let opusPt: string | null = null;
  for (const line of lines) {
    const m = line.match(/^a=rtpmap:(\d+)\s+opus\/48000\/2/i);
    if (m) {
      opusPt = m[1];
      break;
    }
  }
  if (!opusPt) return sdp;

  const overrides: Record<string, string> = {
    minptime: '10',
    useinbandfec: opts.fec ? '1' : '0',
    usedtx: opts.dtx ? '1' : '0',
    stereo: opts.stereo ? '1' : '0',
    'sprop-stereo': opts.stereo ? '1' : '0',
    maxaveragebitrate: String(Math.max(16, Math.min(510, opts.bitrateKbps)) * 1000),
  };

  const mergeFmtp = (existing: string): string => {
    const map = new Map<string, string>();
    for (const part of existing.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        map.set(trimmed.slice(0, eq).trim().toLowerCase(), trimmed.slice(eq + 1).trim());
      }
    }
    for (const [k, v] of Object.entries(overrides)) {
      map.set(k, v);
    }
    return Array.from(map.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join(';');
  };

  const fmtpPrefix = `a=fmtp:${opusPt} `;
  let found = false;
  const updated = lines.map((line) => {
    if (line.startsWith(fmtpPrefix)) {
      found = true;
      return `${fmtpPrefix}${mergeFmtp(line.slice(fmtpPrefix.length))}`;
    }
    return line;
  });

  if (!found) {
    const rtpmapIdx = updated.findIndex((l) => l.startsWith(`a=rtpmap:${opusPt} `));
    if (rtpmapIdx >= 0) {
      updated.splice(rtpmapIdx + 1, 0, `${fmtpPrefix}${mergeFmtp('')}`);
    }
  }
  return updated.join('\r\n');
}

export class WhipPublisher {
  private pc: RTCPeerConnection | null = null;
  private resourceUrl: string | null = null;
  private endpointOrigin: string | null = null;
  private token = '';

  async start(stream: MediaStream, opts: WhipOptions): Promise<void> {
    let parsed: URL;
    try {
      parsed = new URL(opts.endpointUrl.trim());
    } catch {
      throw new Error('URL endpoint WebRTC WHIP tidak valid.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('URL WHIP harus menggunakan https:// atau http://.');
    }

    this.endpointOrigin = parsed.origin;
    this.token = opts.bearerToken?.trim() ?? '';

    const iceServers: RTCIceServer[] = [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' },
    ];
    const customTurnUrl = opts.turnServer?.url?.trim();
    if (customTurnUrl && isValidIceUrl(customTurnUrl)) {
      const turn: RTCIceServer = { urls: customTurnUrl };
      if (opts.turnServer?.username?.trim()) turn.username = opts.turnServer.username.trim().slice(0, 256);
      if (opts.turnServer?.credential?.trim()) turn.credential = opts.turnServer.credential.trim().slice(0, 512);
      iceServers.push(turn);
    }

    // RFC 9725: coba ambil konfigurasi ICE/TURN server via OPTIONS sebelum createOffer
    const preflightHeaders: Record<string, string> = {};
    if (this.token) preflightHeaders.Authorization = `Bearer ${this.token}`;
    try {
      const optCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const optTimer = optCtrl ? setTimeout(() => optCtrl.abort(), 2000) : null;
      try {
        const optRes = await fetch(parsed.toString(), {
          method: 'OPTIONS',
          headers: preflightHeaders,
          signal: optCtrl?.signal,
        });
        const optIce = parseIceServerLinks(optRes.headers.get('Link'));
        if (optIce.length > 0) {
          iceServers.push(...optIce);
        }
      } finally {
        if (optTimer !== null) clearTimeout(optTimer);
      }
    } catch {
      // Abaikan bila endpoint tidak mendukung OPTIONS atau dibatasi CORS
    }

    const pc = new RTCPeerConnection({
      iceServers,
      bundlePolicy: 'max-bundle',
    });
    this.pc = pc;

    try {
      pc.onconnectionstatechange = () => {
        opts.onStateChange?.(pc.connectionState);
      };
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' && pc.connectionState !== 'failed') {
          opts.onStateChange?.('failed');
        }
      };

      const audioTrack = stream.getAudioTracks()[0];
      if (!audioTrack) {
        throw new Error('Track audio tidak tersedia untuk WebRTC WHIP.');
      }

      const transceiver = pc.addTransceiver(audioTrack, {
        direction: 'sendonly',
        streams: [stream],
      });

      if (transceiver.sender.setParameters) {
        try {
          const senderParams = transceiver.sender.getParameters();
          senderParams.encodings = [
            {
              ...(senderParams.encodings?.[0] ?? {}),
              maxBitrate: Math.max(16, Math.min(510, opts.bitrateKbps)) * 1000,
            },
          ];
          await transceiver.sender.setParameters(senderParams);
        } catch {
          // Optional browser support
        }
      }

      const offer = await pc.createOffer();
      const tunedSdp = offer.sdp ? tuneOpusSdp(offer.sdp, opts) : offer.sdp;
      await pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });

      // Tunggu ICE gathering selesai singkat (maks 3.5 detik agar kandidat TURN sempat terkumpul di jaringan seluler)
      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === 'complete') {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          pc.removeEventListener('icegatheringstatechange', onState);
          resolve();
        }, 3500);
        const onState = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(timer);
            pc.removeEventListener('icegatheringstatechange', onState);
            resolve();
          }
        };
        pc.addEventListener('icegatheringstatechange', onState);
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/sdp',
        Accept: 'application/sdp',
      };
      if (this.token) {
        headers.Authorization = `Bearer ${this.token}`;
      }

      let res: Response;
      const timeoutMs = Math.max(3000, Math.min(30_000, opts.timeoutMs ?? 12_000));
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        res = await fetch(parsed.toString(), {
          method: 'POST',
          headers,
          body: pc.localDescription?.sdp ?? tunedSdp ?? '',
          signal: controller?.signal,
        });
      } catch (err) {
        throw err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? new Error('Waktu koneksi ke server WebRTC WHIP habis.')
          : err;
      } finally {
        if (timer !== null) clearTimeout(timer);
      }

      if (!res.ok) {
        let detail = '';
        try {
          const text = (await res.text()).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 180);
          if (text && !/^</.test(text)) detail = `: ${text}`;
        } catch {
          // ignore body read errors
        }
        throw new Error(`Server WHIP menolak koneksi (HTTP ${res.status})${detail}`);
      }

      // RFC 9725: terapkan ICE server dari header Link jika tersedia
      const advertisedIce = parseIceServerLinks(res.headers.get('Link'));
      if (advertisedIce.length > 0 && typeof pc.setConfiguration === 'function') {
        try {
          pc.setConfiguration({
            iceServers: [...iceServers, ...advertisedIce],
            bundlePolicy: 'max-bundle',
          });
        } catch {
          // Optional browser support
        }
      }

      const location = res.headers.get('Location');
      if (location) {
        try {
          const resolved = new URL(location, parsed.toString());
          if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
            this.resourceUrl = resolved.toString();
          }
        } catch {
          this.resourceUrl = null;
        }
      }

      const MAX_SDP_BYTES = 64 * 1024;
      const declaredLen = Number(res.headers.get('content-length') || 0);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_SDP_BYTES) {
        try { await res.body?.cancel(); } catch {}
        throw new Error('Respons SDP dari server WHIP terlalu besar.');
      }
      let answerSdp = '';
      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let total = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              total += value.byteLength;
              if (total > MAX_SDP_BYTES) {
                try { await reader.cancel(); } catch {}
                throw new Error('Respons SDP dari server WHIP terlalu besar.');
              }
              answerSdp += decoder.decode(value, { stream: true });
            }
          }
          answerSdp += decoder.decode();
        } finally {
          try { reader.releaseLock(); } catch {}
        }
      } else {
        answerSdp = (await res.text()).slice(0, MAX_SDP_BYTES);
      }
      if (!answerSdp.trim().startsWith('v=')) {
        throw new Error('Respons server WHIP bukan format SDP yang valid.');
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  async getStatsSummary(): Promise<{ bytesSent: number; rttMs: number | null }> {
    if (!this.pc) return { bytesSent: 0, rttMs: null };
    let bytesSent = 0;
    let rttMs: number | null = null;
    try {
      const stats = await this.pc.getStats();
      stats.forEach((report) => {
        if (report.type === 'outbound-rtp' && report.kind === 'audio') {
          if (typeof report.bytesSent === 'number') bytesSent = report.bytesSent;
        }
        if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          if (typeof report.currentRoundTripTime === 'number') {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }
        }
      });
    } catch {
      // ignore
    }
    return { bytesSent, rttMs };
  }

  async stop(): Promise<void> {
    if (this.resourceUrl) {
      const url = this.resourceUrl;
      this.resourceUrl = null;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
      try {
        const target = new URL(url);
        const sameOrigin = Boolean(this.endpointOrigin && target.origin === this.endpointOrigin);
        await fetch(url, {
          method: 'DELETE',
          headers: this.token && sameOrigin ? { Authorization: `Bearer ${this.token}` } : undefined,
          signal: controller?.signal,
        });
      } catch {
        // ignore teardown errors
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    }
    this.endpointOrigin = null;
    if (this.pc) {
      try {
        this.pc.getSenders().forEach((s) => this.pc?.removeTrack(s));
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
  }
}
