"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Inter } from "next/font/google";
import jsQR from "jsqr";

const inter = Inter({ subsets: ["latin"], display: "swap" });

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
const API_SCAN = `${API_BASE}/api/pesanan/scan`;
const API_RIWAYAT = `${API_BASE}/api/pesanan/scan/riwayat`;

type ScannedTicket = {
  itemId: number;
  orderId: number;
  invoice: string;
  kode: string;
  pemesan: string;
  email: string;
  event: string;
  kategori: string;
  kursi: string;
  statusBayar: string;
  statusTiket: string;
};

type ScanResult = {
  valid: boolean;
  status: string;
  message: string;
  ticket?: ScannedTicket;
  scannedCode: string;
  at: string;
};

export default function ScanPage() {
  const [kodeInput, setKodeInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [stats, setStats] = useState({ totalAktif: 0, totalUsed: 0 });
  const [riwayat, setRiwayat] = useState<ScannedTicket[]>([]);
  const [loadingRiwayat, setLoadingRiwayat] = useState(true);

  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState("");
  const [camPaused, setCamPaused] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastLockRef = useRef<{ code: string; time: number }>({ code: "", time: 0 });
  const camPausedRef = useRef(camPaused);
  const verifyingRef = useRef(verifying);

  useEffect(() => {
    camPausedRef.current = camPaused;
  }, [camPaused]);

  useEffect(() => {
    verifyingRef.current = verifying;
  }, [verifying]);

  const loadRiwayat = useCallback(async () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    if (!token) return;
    try {
      const res = await fetch(API_RIWAYAT, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setStats(data.stats ?? { totalAktif: 0, totalUsed: 0 });
        setRiwayat(Array.isArray(data.riwayat) ? data.riwayat : []);
      }
    } catch {
      // abaikan gagal jaringan sementara
    } finally {
      setLoadingRiwayat(false);
    }
  }, []);

  useEffect(() => {
    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    if (!token) {
      return;
    }
    let alive = true;
    fetch(API_RIWAYAT, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })).catch(() => ({ ok: false, data: {} })))
      .then(({ ok, data }) => {
        if (!alive) return;
        if (ok) {
          setStats(data.stats ?? { totalAktif: 0, totalUsed: 0 });
          setRiwayat(Array.isArray(data.riwayat) ? data.riwayat : []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoadingRiwayat(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const verifyCode = useCallback(
    async (rawCode: string) => {
      const text = rawCode.trim();
      const urlMatch = /\/tiket\/([a-zA-Z0-9._-]+)/i.exec(text);
      const idMatch = /(?:^|\n|\r)\s*ID\s*:\s*([^\r\n]+)/i.exec(text);
      const clean = (
        urlMatch ? decodeURIComponent(urlMatch[1]) : idMatch ? idMatch[1] : text.replace(/^id:\s*/i, "")
      ).trim();
      if (!clean || verifying) return;

      const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
      if (!token) {
        setResult({
          valid: false,
          status: "UNAUTH",
          message: "Sesi admin habis. Silakan login ulang.",
          scannedCode: clean,
          at: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        });
        return;
      }

      setVerifying(true);
      try {
        const res = await fetch(API_SCAN, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ kode: clean }),
        });
        const data = await res.json().catch(() => ({}));
        setResult({
          valid: !!data.valid && res.ok,
          status: data.status ?? (res.ok ? "SUCCESS" : "ERROR"),
          message: data.message ?? (res.ok ? "Tiket valid! Check-in berhasil." : "Gagal memverifikasi tiket."),
          ticket: data.ticket,
          scannedCode: clean,
          at: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        });
        setKodeInput("");
        await loadRiwayat();
      } catch {
        setResult({
          valid: false,
          status: "NETWORK",
          message: "Tidak dapat terhubung ke server.",
          scannedCode: clean,
          at: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        });
      } finally {
        setVerifying(false);
      }
    },
    [verifying, loadRiwayat]
  );

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamActive(false);
    setCamPaused(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const verifyCodeRef = useRef(verifyCode);
  useEffect(() => {
    verifyCodeRef.current = verifyCode;
  }, [verifyCode]);

  useEffect(() => {
    if (!camActive) return;
    let active = true;

    const tick = () => {
      if (!active) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (
        video &&
        canvas &&
        streamRef.current &&
        !camPausedRef.current &&
        !verifyingRef.current &&
        video.readyState === video.HAVE_ENOUGH_DATA
      ) {
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (w > 0 && h > 0) {
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, w, h);
            const imageData = ctx.getImageData(0, 0, w, h);
            const decoded = jsQR(imageData.data, w, h, { inversionAttempts: "dontInvert" });
            if (decoded?.data) {
              const now = Date.now();
              const isSameRecent =
                lastLockRef.current.code === decoded.data && now - lastLockRef.current.time < 2500;
              if (!isSameRecent) {
                lastLockRef.current = { code: decoded.data, time: now };
                setCamPaused(true);
                void verifyCodeRef.current(decoded.data);
              }
            }
          }
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      active = false;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [camActive]);

  async function startCamera() {
    setCamError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCamError("Browser tidak mendukung akses kamera. Gunakan upload gambar QR atau input manual.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCamPaused(false);
      setCamActive(true);
    } catch {
      setCamError("Izin kamera ditolak atau kamera tidak tersedia. Gunakan upload gambar QR atau input manual.");
    }
  }

  function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imgData.data, canvas.width, canvas.height, {
        inversionAttempts: "attemptBoth",
      });
      if (!decoded?.data) {
        setResult({
          valid: false,
          status: "QR_UNREADABLE",
          message: "QR code tidak terbaca dari gambar tersebut. Pastikan gambar jelas atau masukkan kode manual.",
          scannedCode: file.name,
          at: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        });
        return;
      }
      void verifyCode(decoded.data);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setCamError("Gagal membaca file gambar.");
    };
    img.src = url;
  }

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    void verifyCode(kodeInput);
  }

  return (
    <main className={`sc-page ${inter.className}`}>
      <style>{css}</style>

      <header className="sc-head">
        <div>
          <h1>Scan &amp; Check-in Tiket</h1>
          <p>
            Pindai QR code tiket penonton menggunakan kamera, unggah screenshot QR, atau masukkan kode tiket.
            Tiket yang sudah di-scan otomatis terkunci dan tidak dapat dipakai ulang.
          </p>
        </div>

        <div className="sc-stats">
          <div className="sc-stat">
            <span>TIKET AKTIF</span>
            <strong>{stats.totalAktif}</strong>
          </div>
          <div className="sc-stat sc-stat-used">
            <span>SUDAH CHECK-IN</span>
            <strong>{stats.totalUsed}</strong>
          </div>
        </div>
      </header>

      <section className="sc-grid">
        {/* Panel Scanner */}
        <article className="sc-card">
          <div className="sc-card-head">
            <h2>Pemindai QR Code</h2>
            <div className="sc-cam-actions">
              {!camActive ? (
                <button type="button" className="sc-btn-primary" onClick={startCamera}>
                  Nyalakan Kamera
                </button>
              ) : (
                <>
                  {camPaused && (
                    <button
                      type="button"
                      className="sc-btn-primary"
                      onClick={() => {
                        lastLockRef.current = { code: "", time: 0 };
                        setCamPaused(false);
                      }}
                    >
                      Scan Berikutnya
                    </button>
                  )}
                  <button type="button" className="sc-btn-outline" onClick={stopCamera}>
                    Matikan Kamera
                  </button>
                </>
              )}
              <button
                type="button"
                className="sc-btn-outline"
                onClick={() => fileInputRef.current?.click()}
              >
                Upload Gambar QR
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handleImageUpload}
              />
            </div>
          </div>

          <div className={`sc-viewport ${camActive ? "active" : ""}`}>
            <video ref={videoRef} className="sc-video" playsInline muted />
            <canvas ref={canvasRef} hidden />

            {!camActive && (
              <div className="sc-placeholder">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
                  <rect x="7" y="7" width="4" height="4" />
                  <rect x="13" y="7" width="4" height="4" />
                  <rect x="7" y="13" width="4" height="4" />
                  <path d="M13 13h4v4h-2" />
                </svg>
                <p>Kamera belum aktif. Klik &quot;Nyalakan Kamera&quot; atau &quot;Upload Gambar QR&quot;.</p>
              </div>
            )}

            {camActive && camPaused && (
              <div className="sc-paused-badge">
                QR Terdeteksi — Klik &quot;Scan Berikutnya&quot; untuk memindai tiket lain
              </div>
            )}
          </div>

          {camError && <p className="sc-err">{camError}</p>}

          <form className="sc-manual" onSubmit={handleManualSubmit}>
            <label htmlFor="manual-qr">Atau ketik / tempel Kode Tiket (ID) / Scanner USB</label>
            <div className="sc-manual-row">
              <input
                ref={inputRef}
                id="manual-qr"
                type="text"
                placeholder="Tempel kode QR tiket (contoh: 550e8400-e29b-41d4-...)"
                value={kodeInput}
                onChange={(e) => setKodeInput(e.target.value)}
              />
              <button type="submit" className="sc-btn-primary" disabled={verifying || !kodeInput.trim()}>
                {verifying ? "Memeriksa..." : "Check-in"}
              </button>
            </div>
          </form>
        </article>

        {/* Panel Hasil Validasi */}
        <article className="sc-card">
          <h2>Status Verifikasi Tiket</h2>
          {!result ? (
            <div className="sc-empty">
              <p>Belum ada tiket yang dipindai pada sesi ini.</p>
              <small>Arahkan QR code dari aplikasi Encoré atau file PDF tiket user ke pemindai.</small>
            </div>
          ) : (
            <div className={`sc-result ${result.valid ? "ok" : "bad"}`}>
              <div className="sc-res-head">
                <span className="sc-res-badge">
                  {result.valid
                    ? "VALID · CHECK-IN BERHASIL"
                    : result.status === "ALREADY_USED"
                    ? "DITOLAK · SUDAH PERNAH DI-SCAN"
                    : "TIDAK VALID"}
                </span>
                <span className="sc-res-time">{result.at}</span>
              </div>

              <p className="sc-res-msg">{result.message}</p>

              {result.ticket && (
                <dl className="sc-kvs">
                  <div>
                    <dt>Event</dt>
                    <dd>{result.ticket.event}</dd>
                  </div>
                  <div>
                    <dt>Pemesan</dt>
                    <dd>
                      {result.ticket.pemesan} ({result.ticket.email})
                    </dd>
                  </div>
                  <div>
                    <dt>Kategori &amp; Kursi</dt>
                    <dd>
                      {result.ticket.kategori} · {result.ticket.kursi}
                    </dd>
                  </div>
                  <div>
                    <dt>No. Invoice</dt>
                    <dd>{result.ticket.invoice}</dd>
                  </div>
                  <div>
                    <dt>Status Tiket Sekarang</dt>
                    <dd className="mono">{result.ticket.statusTiket.toUpperCase()}</dd>
                  </div>
                </dl>
              )}

              <p className="sc-res-code">Kode: {result.scannedCode}</p>
            </div>
          )}
        </article>
      </section>

      {/* Riwayat Tiket yang Sudah Check-in */}
      <section className="sc-card sc-history">
        <div className="sc-card-head">
          <h2>Riwayat Tiket Sudah Di-scan ({riwayat.length})</h2>
          <button type="button" className="sc-btn-outline" onClick={loadRiwayat}>
            Muat Ulang
          </button>
        </div>

        <div className="sc-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Event</th>
                <th>Pemesan</th>
                <th>Kategori</th>
                <th>Kursi</th>
                <th>Kode QR</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loadingRiwayat && riwayat.length === 0 && (
                <tr>
                  <td colSpan={7} className="sc-td-empty">
                    Memuat riwayat check-in...
                  </td>
                </tr>
              )}
              {!loadingRiwayat && riwayat.length === 0 && (
                <tr>
                  <td colSpan={7} className="sc-td-empty">
                    Belum ada tiket yang di-scan.
                  </td>
                </tr>
              )}
              {riwayat.map((t) => (
                <tr key={t.itemId}>
                  <td>
                    <strong>{t.invoice}</strong>
                  </td>
                  <td>{t.event}</td>
                  <td>
                    <div>{t.pemesan}</div>
                    <small>{t.email}</small>
                  </td>
                  <td>{t.kategori}</td>
                  <td>{t.kursi}</td>
                  <td className="mono">{t.kode}</td>
                  <td>
                    <span className="sc-pill-used">Sudah Dipakai</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

const css = `
.sc-page {
  padding: 28px;
  max-width: 1240px;
  margin: 0 auto;
  color: var(--app-ink);
}
.sc-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 20px;
  flex-wrap: wrap;
  margin-bottom: 24px;
}
.sc-head h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
}
.sc-head p {
  margin: 6px 0 0;
  max-width: 640px;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--sb-muted);
}
.sc-stats {
  display: flex;
  gap: 12px;
}
.sc-stat {
  min-width: 132px;
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--sb-bg);
  border: 1px solid var(--sb-line);
}
.sc-stat span {
  display: block;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--sb-muted);
}
.sc-stat strong {
  display: block;
  margin-top: 4px;
  font-size: 22px;
  color: var(--sb-accent);
}
.sc-stat-used strong {
  color: #16a34a;
}
.sc-grid {
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 20px;
  margin-bottom: 24px;
}
.sc-card {
  background: var(--sb-bg);
  border: 1px solid var(--sb-line);
  border-radius: 14px;
  padding: 20px;
}
.sc-card h2 {
  margin: 0 0 14px;
  font-size: 16px;
  font-weight: 700;
}
.sc-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.sc-card-head h2 {
  margin: 0;
}
.sc-cam-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.sc-btn-primary,
.sc-btn-outline {
  height: 36px;
  padding: 0 14px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.sc-btn-primary {
  background: var(--sb-accent);
  color: #fff;
  border: 0;
}
:root[data-theme="dark"] .sc-btn-primary {
  color: #141316;
}
.sc-btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.sc-btn-outline {
  background: transparent;
  color: var(--app-ink);
  border: 1px solid var(--sb-line);
}
.sc-viewport {
  position: relative;
  height: 290px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px dashed var(--sb-line);
  background: rgba(0, 0, 0, 0.04);
  display: flex;
  align-items: center;
  justify-content: center;
}
.sc-viewport.active {
  background: #000;
  border-style: solid;
}
.sc-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: none;
}
.sc-viewport.active .sc-video {
  display: block;
}
.sc-placeholder {
  text-align: center;
  padding: 20px;
  color: var(--sb-muted);
}
.sc-placeholder svg {
  width: 44px;
  height: 44px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  margin-bottom: 8px;
}
.sc-placeholder p {
  margin: 0;
  font-size: 13px;
}
.sc-paused-badge {
  position: absolute;
  bottom: 12px;
  left: 12px;
  right: 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.78);
  color: #fff;
  font-size: 12px;
  text-align: center;
}
.sc-err {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: #dc2626;
}
.sc-manual {
  margin-top: 16px;
}
.sc-manual label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--sb-muted);
  margin-bottom: 6px;
}
.sc-manual-row {
  display: flex;
  gap: 8px;
}
.sc-manual-row input {
  flex: 1;
  height: 38px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--sb-line);
  background: transparent;
  color: var(--app-ink);
  font-size: 13px;
}
.sc-empty {
  padding: 36px 16px;
  text-align: center;
  color: var(--sb-muted);
  border: 1px dashed var(--sb-line);
  border-radius: 12px;
}
.sc-empty p {
  margin: 0 0 6px;
  font-weight: 600;
}
.sc-result {
  padding: 16px;
  border-radius: 12px;
  border: 1px solid;
}
.sc-result.ok {
  background: rgba(22, 163, 74, 0.08);
  border-color: rgba(22, 163, 74, 0.35);
}
.sc-result.bad {
  background: rgba(220, 38, 38, 0.08);
  border-color: rgba(220, 38, 38, 0.35);
}
.sc-res-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.sc-res-badge {
  font-size: 11px;
  font-weight: 800;
  padding: 4px 10px;
  border-radius: 999px;
}
.sc-result.ok .sc-res-badge {
  background: #16a34a;
  color: #fff;
}
.sc-result.bad .sc-res-badge {
  background: #dc2626;
  color: #fff;
}
.sc-res-time {
  font-size: 12px;
  color: var(--sb-muted);
}
.sc-res-msg {
  margin: 12px 0;
  font-size: 14px;
  font-weight: 600;
}
.sc-kvs {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  margin: 12px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--sb-line);
}
.sc-kvs dt {
  font-size: 11px;
  color: var(--sb-muted);
}
.sc-kvs dd {
  margin: 2px 0 0;
  font-size: 13px;
  font-weight: 600;
}
.sc-res-code {
  margin: 12px 0 0;
  font-size: 11.5px;
  font-family: monospace;
  color: var(--sb-muted);
  word-break: break-all;
}
.sc-table-wrap {
  overflow-x: auto;
}
.sc-history table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.sc-history th,
.sc-history td {
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--sb-line);
}
.sc-history th {
  font-size: 11.5px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--sb-muted);
}
.sc-history td small {
  color: var(--sb-muted);
  font-size: 11.5px;
}
.sc-td-empty {
  text-align: center !important;
  color: var(--sb-muted);
  padding: 24px !important;
}
.sc-pill-used {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(22, 163, 74, 0.14);
  color: #15803d;
}
.mono {
  font-family: monospace;
  font-size: 12px;
}
@media (max-width: 900px) {
  .sc-grid {
    grid-template-columns: 1fr;
  }
}
`;
