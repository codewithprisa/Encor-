import os from "os";
import db from "../config/db.js";

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const addr of list || []) {
      if (addr.family === "IPv4" && !addr.internal) {
        return addr.address;
      }
    }
  }
  return "localhost";
}

/**
 * Menentukan URL publik server agar QR code bisa dibuka langsung dari HP
 * (lewat ngrok jika aktif untuk port ini, atau lewat IP Wi-Fi laptop).
 */
export async function resolvePublicOrigin(req) {
  if (process.env.PUBLIC_URL) {
    return process.env.PUBLIC_URL.replace(/\/$/, "");
  }

  const port = String(process.env.PORT || 3001);

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 150);
    const res = await fetch("http://127.0.0.1:4040/api/tunnels", { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const tunnels = Array.isArray(data?.tunnels) ? data.tunnels : [];
      const match = tunnels.find((t) => {
        const addr = String(t?.config?.addr || "");
        return addr.endsWith(`:${port}`) && String(t?.public_url || "").startsWith("https://");
      });
      if (match?.public_url) {
        return String(match.public_url).replace(/\/$/, "");
      }
    }
  } catch {
    // ngrok tidak aktif untuk port ini
  }

  const reqHost = req?.get?.("host") || "";
  if (reqHost && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(reqHost)) {
    const proto = req.get("x-forwarded-proto") || req.protocol || "http";
    return `${proto}://${reqHost}`;
  }

  return `http://${getLanIp()}:${port}`;
}

const escapeHtml = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const MONTHS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

function formatTanggal(raw) {
  if (!raw) return "-";
  const dt = new Date(raw);
  if (isNaN(dt.getTime())) return String(raw);
  return `${DAYS[dt.getDay()]}, ${dt.getDate()} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
}

function formatJam(rawTime, rawDate) {
  if (rawTime) {
    const m = /^(\d{2}):(\d{2})/.exec(String(rawTime));
    if (m) return `${m[1]}:${m[2]} WIB`;
  }
  if (rawDate) {
    const dt = new Date(rawDate);
    if (!isNaN(dt.getTime()) && (dt.getHours() || dt.getMinutes())) {
      return `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")} WIB`;
    }
  }
  return "-";
}

async function fetchTicketByCode(kode, { consume = false } = {}) {
  const clean = String(kode ?? "").trim();
  if (!clean) return null;

  let row = null;
  let justCheckedIn = false;

  if (consume) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [[locked]] = await conn.query(
        `SELECT oi.id AS item_id, oi.order_id, oi.ticket_status, oi.qr_code, oi.price,
                o.invoice_number, o.payment_status, o.order_status,
                u.name AS pemesan,
                tt.ticket_name, tt.event_id,
                s.section, s.row_name, s.seat_number
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN users u ON u.id = o.user_id
           JOIN ticket_types tt ON tt.id = oi.ticket_type_id
           LEFT JOIN seats s ON s.id = oi.seat_id
          WHERE oi.qr_code = ?
          LIMIT 1
          FOR UPDATE`,
        [clean]
      );
      if (locked) {
        row = locked;
        if (locked.payment_status === "paid" && locked.ticket_status === "active") {
          const [upd] = await conn.query(
            "UPDATE order_items SET ticket_status = 'used' WHERE id = ? AND ticket_status = 'active'",
            [locked.item_id]
          );
          if (upd.affectedRows === 1) {
            row = { ...locked, ticket_status: "used" };
            justCheckedIn = true;
          }
        }
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } else {
    const [[found]] = await db.query(
      `SELECT oi.id AS item_id, oi.order_id, oi.ticket_status, oi.qr_code, oi.price,
              o.invoice_number, o.payment_status, o.order_status,
              u.name AS pemesan,
              tt.ticket_name, tt.event_id,
              s.section, s.row_name, s.seat_number
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN users u ON u.id = o.user_id
         JOIN ticket_types tt ON tt.id = oi.ticket_type_id
         LEFT JOIN seats s ON s.id = oi.seat_id
        WHERE oi.qr_code = ?
        LIMIT 1`,
      [clean]
    );
    row = found || null;
  }

  if (!row) return null;

  const [[ev]] = await db.query("SELECT * FROM events WHERE id = ? LIMIT 1", [row.event_id]);

  let venueName = ev?.venue || ev?.venue_name || ev?.location || ev?.lokasi || "-";
  let venueCity = ev?.city || ev?.kota || ev?.area || "";
  if (ev?.venue_id) {
    const [[vn]] = await db.query("SELECT venue_name, city FROM venues WHERE id = ? LIMIT 1", [ev.venue_id]);
    if (vn) {
      venueName = vn.venue_name || venueName;
      venueCity = vn.city || venueCity;
    }
  }

  let artNames = [];
  try {
    const [artRows] = await db.query(
      `SELECT a.artist_name AS name
         FROM event_artists ea
         JOIN artists a ON a.id = ea.artist_id
        WHERE ea.event_id = ?`,
      [row.event_id]
    );
    artNames = artRows.map((a) => a.name).filter(Boolean);
  } catch {
    // abaikan jika tabel event_artists tidak dipakai
  }
  if (artNames.length === 0 && ev?.artist_id) {
    const [[ar]] = await db.query("SELECT artist_name AS name FROM artists WHERE id = ? LIMIT 1", [ev.artist_id]);
    if (ar?.name) artNames = [ar.name];
  }

  const rawPoster = ev?.poster || ev?.image || ev?.image_url || ev?.banner || "";
  const posterPath = rawPoster
    ? String(rawPoster).startsWith("http")
      ? String(rawPoster)
      : rawPoster.includes("/")
        ? `/${rawPoster.replace(/^\/+/, "")}`
        : `/uploads/poster/${rawPoster}`
    : "";

  const dateVal = ev?.event_date || ev?.date || ev?.start_date || ev?.tanggal;
  const timeVal = ev?.event_time || ev?.time || ev?.start_time || ev?.waktu || ev?.jam;

  return {
    kode: row.qr_code,
    invoice: row.invoice_number,
    pemesan: row.pemesan || "-",
    event: ev?.title || "Konser Encoré",
    artis: artNames.join(", ") || ev?.title || "",
    tanggal: formatTanggal(dateVal),
    jam: formatJam(timeVal, dateVal),
    venue: venueName,
    kota: venueCity,
    poster: posterPath,
    kategori: row.ticket_name || "-",
    kursi: row.section ? `${row.section} ${row.row_name}-${row.seat_number}` : "Standing / Bebas",
    paymentStatus: row.payment_status,
    ticketStatus: row.ticket_status,
    justCheckedIn,
  };
}

function getStatusInfo(t) {
  if (t.justCheckedIn) {
    return {
      label: "SCAN KE-1 BERHASIL · TIKET VALID",
      note: "Tiket terverifikasi untuk 1x masuk. QR code ini sekarang otomatis HANGUS dan tidak dapat di-scan lagi.",
      bg: "#DCFCE7",
      fg: "#166534",
      dot: "#16A34A",
      voided: false,
    };
  }
  if (t.ticketStatus === "used") {
    return {
      label: "TIKET HANGUS · SUDAH PERNAH DI-SCAN",
      note: "Tiket ini sudah pernah di-scan sebelumnya dan dinyatakan HANGUS. Tidak dapat digunakan atau di-scan ulang!",
      bg: "#FEE2E2",
      fg: "#991B1B",
      dot: "#DC2626",
      voided: true,
    };
  }
  if (t.ticketStatus === "transferred") {
    return {
      label: "SUDAH DITRANSFER",
      note: "Tiket ini sudah dipindahkan ke pengguna lain sehingga QR ini tidak berlaku.",
      bg: "#E5E7EB",
      fg: "#374151",
      dot: "#6B7280",
      voided: true,
    };
  }
  if (t.paymentStatus === "paid" && t.ticketStatus === "active") {
    return {
      label: "TIKET VALID & AKTIF",
      note: "Tiket resmi Encoré. Berlaku untuk 1 kali scan di pintu masuk.",
      bg: "#DCFCE7",
      fg: "#166534",
      dot: "#16A34A",
      voided: false,
    };
  }
  if (t.paymentStatus === "pending") {
    return {
      label: "MENUNGGU VERIFIKASI ADMIN",
      note: "Pembayaran pesanan ini sedang menunggu konfirmasi admin.",
      bg: "#FEF3C7",
      fg: "#92400E",
      dot: "#D97706",
      voided: false,
    };
  }
  return {
    label: "TIKET HANGUS / TIDAK BERLAKU",
    note: "Tiket telah dibatalkan, ditolak, atau di-refund.",
    bg: "#FEE2E2",
    fg: "#B91C1C",
    dot: "#DC2626",
    voided: true,
  };
}

/* GET /api/tiket/:kode */
export const getPublicTicketJson = async (req, res) => {
  try {
    const t = await fetchTicketByCode(req.params.kode);
    if (!t) {
      return res.status(404).json({ message: "Tiket tidak ditemukan." });
    }
    res.json({ ...t, statusInfo: getStatusInfo(t) });
  } catch (err) {
    console.error("getPublicTicketJson error:", err);
    res.status(500).json({ message: "Gagal memuat detail tiket." });
  }
};

/* GET /tiket/:kode — Halaman E-Ticket saat QR code dipindai (1x scan saja, scan berikutnya hangus) */
export const renderPublicTicketPage = async (req, res) => {
  try {
    const purpose = String(
      req.get("purpose") || req.get("sec-purpose") || req.get("x-purpose") || ""
    ).toLowerCase();
    const ua = String(req.get("user-agent") || "");
    const isPrefetch =
      req.method !== "GET" ||
      purpose.includes("prefetch") ||
      purpose.includes("preview") ||
      String(req.get("x-moz") || "").toLowerCase() === "prefetch";
    const isBot =
      /(googlebot|adsbot|bingbot|whatsapp|telegrambot|facebookexternalhit|twitterbot|slackbot|discordbot|preview)/i.test(
        ua
      );

    const t = await fetchTicketByCode(req.params.kode, { consume: !isPrefetch && !isBot });
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");

    if (!t) {
      return res.status(404).send(`<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Tiket Tidak Ditemukan · Encoré</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#FFF7ED; color:#3D3028; display:grid; place-items:center; min-height:100vh; padding:24px; }
    .box { max-width:380px; width:100%; background:#fff; border-radius:22px; padding:28px 24px; text-align:center; box-shadow:0 12px 32px rgba(61,48,40,.12); border:1px solid #F1E2D0; }
    h1 { font-family: Georgia, serif; color:#2B6389; margin:0 0 8px; font-size:24px; }
    p { margin:0; color:#6B4C3B; font-size:14px; line-height:1.5; }
  </style>
</head>
<body>
  <div class="box">
    <h1>Tiket Tidak Ditemukan</h1>
    <p>Kode QR tiket tidak terdaftar di sistem Encoré.</p>
  </div>
</body>
</html>`);
    }

    const st = getStatusInfo(t);
    const origin = `${req.get("x-forwarded-proto") || req.protocol}://${req.get("host")}`;
    const posterUrl = t.poster
      ? t.poster.startsWith("http")
        ? t.poster
        : `${origin}${t.poster}`
      : "";

    return res.send(`<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>E-Ticket · ${escapeHtml(t.event)} | Encoré</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      background: #FFF7ED;
      color: #3D3028;
      padding: 20px 16px 36px;
      display: flex;
      justify-content: center;
    }
    .wrap { width: 100%; max-width: 420px; }
    .brand {
      text-align: center;
      margin-bottom: 14px;
      font-family: Georgia, serif;
      font-size: 26px;
      font-weight: 700;
      color: #2B6389;
      letter-spacing: 0.4px;
    }
    .brand span { font-family: system-ui, sans-serif; display:block; font-size:10.5px; letter-spacing:2px; color:#6B4C3B; font-weight:600; margin-top:2px; }
    .card {
      background: #FFFFFF;
      border-radius: 22px;
      overflow: hidden;
      box-shadow: 0 14px 36px rgba(138, 106, 79, 0.18);
      border: 1px solid #F1E2D0;
    }
    .poster { width: 100%; height: 190px; object-fit: cover; display: block; background: #A1BFD1; }
    .status-wrap { padding: 20px 22px 16px; text-align: center; }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 7px 14px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.5px;
      background: ${st.bg};
      color: ${st.fg};
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: ${st.dot}; }
    .status-note { margin: 10px 0 0; font-size: 12.5px; line-height: 1.5; color: #6B4C3B; }
    .perf {
      position: relative;
      height: 24px;
      display: flex;
      align-items: center;
      padding: 0 20px;
    }
    .perf::before, .perf::after {
      content: "";
      position: absolute;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: #FFF7ED;
      top: 0;
    }
    .perf::before { left: -12px; }
    .perf::after { right: -12px; }
    .dash { width: 100%; border-top: 2px dashed #F1E2D0; }
    .body { padding: 14px 22px 22px; }
    h1 {
      margin: 0;
      font-family: Georgia, serif;
      font-size: 24px;
      line-height: 1.25;
      color: #2B6389;
    }
    .sub { margin: 4px 0 0; font-size: 13.5px; color: #6B4C3B; }
    .meta { margin-top: 16px; display: grid; gap: 10px; }
    .meta-item { background: #FFFBF5; border: 1px solid #F5E6D3; border-radius: 12px; padding: 10px 12px; }
    .meta-label { font-size: 10px; font-weight: 700; letter-spacing: 1px; color: #A89A8C; text-transform: uppercase; }
    .meta-val { margin-top: 3px; font-size: 14px; font-weight: 600; color: #3D3028; }
    .meta-sub { font-size: 12px; color: #6B4C3B; margin-top: 2px; }
    .grid {
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid #F1E2D0;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    .cell-label { font-size: 10px; font-weight: 700; letter-spacing: 0.9px; color: #A89A8C; text-transform: uppercase; }
    .cell-val { margin-top: 3px; font-size: 14px; font-weight: 700; color: #3D3028; word-break: break-word; }
    .code-box {
      margin-top: 18px;
      padding: 10px 12px;
      border-radius: 10px;
      background: #F7F1E8;
      font-family: ui-monospace, monospace;
      font-size: 11.5px;
      color: #6B4C3B;
      text-align: center;
      word-break: break-all;
    }
    .stripe { height: 7px; background: #A1BFD1; }
    .void-stamp {
      margin-top: 12px;
      display: inline-block;
      border: 3px solid #DC2626;
      color: #DC2626;
      font-weight: 900;
      font-size: 20px;
      letter-spacing: 3px;
      padding: 4px 16px;
      border-radius: 8px;
      transform: rotate(-3deg);
    }
    .card.voided .body { opacity: 0.55; }
    .card.voided .stripe { background: #DC2626; }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="brand">Encoré<span>E-TICKET RESMI</span></div>
    <section class="card ${st.voided ? "voided" : ""}">
      ${posterUrl ? `<img class="poster" src="${escapeHtml(posterUrl)}" alt="${escapeHtml(t.event)}" />` : ""}
      <div class="status-wrap">
        <div class="pill"><span class="dot"></span>${escapeHtml(st.label)}</div>
        ${st.voided ? `<div><span class="void-stamp">HANGUS</span></div>` : ""}
        <p class="status-note">${escapeHtml(st.note)}</p>
      </div>
      <div class="perf"><div class="dash"></div></div>
      <div class="body">
        <h1>${escapeHtml(t.event)}</h1>
        ${t.artis && t.artis !== t.event ? `<p class="sub">${escapeHtml(t.artis)}</p>` : ""}

        <div class="meta">
          <div class="meta-item">
            <div class="meta-label">Tanggal &amp; Waktu</div>
            <div class="meta-val">${escapeHtml(t.tanggal)} • ${escapeHtml(t.jam)}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Lokasi</div>
            <div class="meta-val">${escapeHtml(t.venue)}</div>
            ${t.kota ? `<div class="meta-sub">${escapeHtml(t.kota)}</div>` : ""}
          </div>
        </div>

        <div class="grid">
          <div>
            <div class="cell-label">Kategori</div>
            <div class="cell-val">${escapeHtml(t.kategori)}</div>
          </div>
          <div>
            <div class="cell-label">Nomor Kursi</div>
            <div class="cell-val">${escapeHtml(t.kursi)}</div>
          </div>
          <div>
            <div class="cell-label">Pemesan</div>
            <div class="cell-val">${escapeHtml(t.pemesan)}</div>
          </div>
          <div>
            <div class="cell-label">No. Invoice</div>
            <div class="cell-val">${escapeHtml(t.invoice)}</div>
          </div>
        </div>

        <div class="code-box">ID Tiket: ${escapeHtml(t.kode)}</div>
      </div>
      <div class="stripe"></div>
    </section>
  </main>
</body>
</html>`);
  } catch (err) {
    console.error("renderPublicTicketPage error:", err);
    res.status(500).send("Terjadi kesalahan saat memuat tiket.");
  }
};
