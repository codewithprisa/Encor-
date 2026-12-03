import { Platform } from "react-native";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const QRCodeLib = require("qrcode");

export type TicketPdfInput = {
  code: string;
  qrUrl?: string;
  invoice: string;
  title: string;
  subtitle?: string;
  date: string;
  time: string;
  venue: string;
  area?: string;
  category: string;
  seat: string;
  holder: string;
};

function cleanFilename(raw: string) {
  return String(raw || "tiket")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Format isi QR code agar ketika dipindai dengan Google Lens / kamera HP
 * langsung membuka halaman detail tiket Encoré yang rapi.
 */
export function formatTicketQrPayload(ticket: {
  code: string;
  qrUrl?: string;
  invoice: string;
  title: string;
  date: string;
  time: string;
  venue: string;
  area?: string;
  category: string;
  seat: string;
  holder: string;
  statusLabel?: string;
}) {
  if (ticket.qrUrl) {
    return ticket.qrUrl;
  }
  return ticket.code || ticket.invoice || "ENCORE";
}

function pdfAscii(raw: string): string {
  return String(raw ?? "")
    .replace(/é/g, "e")
    .replace(/É/g, "E")
    .replace(/•/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars: number): string[] {
  const words = String(text || "-").split(/\s+/).filter(Boolean);
  if (words.length === 0) return ["-"];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += " " + w;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

const rgbFill = (r: number, g: number, b: number) =>
  `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} rg`;

const rgbStroke = (r: number, g: number, b: number) =>
  `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} RG`;

function pdfText(font: "F1" | "F2" | "F3" | "F4", size: number, x: number, y: number, text: string): string {
  return `BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfAscii(text)}) Tj ET`;
}

function pdfCenteredText(
  font: "F1" | "F2" | "F3" | "F4",
  size: number,
  centerX: number,
  y: number,
  text: string
): string {
  const approxW = pdfAscii(text).length * size * 0.48;
  return pdfText(font, size, Math.max(20, centerX - approxW / 2), y, text);
}

/**
 * Membangun dokumen PDF 1.4 vektor murni (tanpa dependensi DOM/node)
 * sehingga 100% kompatibel dengan Metro Bundler Web & React Native.
 */
function buildTicketPdfBytes(ticket: TicketPdfInput): Uint8Array {
  const PW = 595; // A4 width (pt)
  const PH = 842; // A4 height (pt)
  const cardW = 420;
  const cardX = (PW - cardW) / 2;
  const cardTop = 790;
  const cardH = 700;
  const cardBottom = cardTop - cardH;

  const ops: string[] = [];

  // Latar krem halaman
  ops.push(rgbFill(255, 247, 237), `0 0 ${PW} ${PH} re f`);

  // Kartu tiket putih + border krem
  ops.push(
    rgbFill(255, 255, 255),
    rgbStroke(241, 226, 208),
    "1.2 w",
    `${cardX} ${cardBottom} ${cardW} ${cardH} re B`
  );

  // Header biru navy Encoré
  const hdrH = 68;
  ops.push(rgbFill(43, 99, 137), `${cardX} ${cardTop - hdrH} ${cardW} ${hdrH} re f`);

  // Garis aksen bawah kartu
  ops.push(rgbFill(161, 191, 209), `${cardX} ${cardBottom} ${cardW} 14 re f`);

  // Teks header
  ops.push(rgbFill(255, 255, 255), pdfText("F3", 24, cardX + 28, cardTop - 42, "Encore"));
  ops.push(rgbFill(161, 191, 209), pdfText("F2", 10, cardX + cardW - 116, cardTop - 40, "E-TICKET RESMI"));

  // Instruksi scan
  ops.push(rgbFill(107, 76, 59), pdfCenteredText("F2", 10, PW / 2, cardTop - 98, "PINDAI DI PINTU MASUK"));

  // Bingkai QR & QR Code asli
  const qrSize = 148;
  const qrPad = 12;
  const frameSize = qrSize + qrPad * 2;
  const frameX = (PW - frameSize) / 2;
  const frameBottom = cardTop - 112 - frameSize;

  ops.push(rgbFill(242, 221, 193), `${frameX} ${frameBottom} ${frameSize} ${frameSize} re f`);
  ops.push(rgbFill(255, 255, 255), `${frameX + qrPad} ${frameBottom + qrPad} ${qrSize} ${qrSize} re f`);

  const rawCode = ticket.code || ticket.invoice || "ENCORE-TICKET";
  const qrValue = formatTicketQrPayload(ticket);
  const qrData = QRCodeLib.create(qrValue, { errorCorrectionLevel: "M" });
  const modules = qrData.modules;
  const count = modules.size;
  const cell = qrSize / count;

  ops.push(rgbFill(61, 48, 40));
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (modules.get(r, c)) {
        const rx = frameX + qrPad + c * cell;
        const ry = frameBottom + qrPad + (count - 1 - r) * cell;
        ops.push(`${rx.toFixed(2)} ${ry.toFixed(2)} ${(cell + 0.1).toFixed(2)} ${(cell + 0.1).toFixed(2)} re f`);
      }
    }
  }

  // Kode tiket di bawah QR
  ops.push(rgbFill(107, 76, 59), pdfCenteredText("F4", 9.5, PW / 2, frameBottom - 18, `ID: ${rawCode}`));

  // Garis perforasi putus-putus
  const perfY = frameBottom - 40;
  ops.push(
    rgbStroke(230, 212, 192),
    "1 w [5 4] 0 d",
    `${cardX + 20} ${perfY} m ${cardX + cardW - 20} ${perfY} l S`,
    "[] 0 d"
  );

  // Rincian Event
  let y = perfY - 34;
  const padX = cardX + 32;

  ops.push(rgbFill(43, 99, 137));
  for (const line of wrapText(ticket.title || "Konser Encore", 30).slice(0, 2)) {
    ops.push(pdfText("F3", 20, padX, y, line));
    y -= 24;
  }

  if (ticket.subtitle && ticket.subtitle !== ticket.title) {
    ops.push(rgbFill(107, 76, 59));
    for (const line of wrapText(ticket.subtitle, 46).slice(0, 2)) {
      ops.push(pdfText("F1", 11.5, padX, y, line));
      y -= 15;
    }
  }
  y -= 10;

  // Tanggal & Waktu
  ops.push(rgbFill(168, 154, 140), pdfText("F2", 9, padX, y, "TANGGAL & WAKTU"));
  y -= 15;
  ops.push(rgbFill(61, 48, 40), pdfText("F1", 12, padX, y, `${ticket.date || "-"}  -  ${ticket.time || "-"}`));
  y -= 26;

  // Lokasi
  ops.push(rgbFill(168, 154, 140), pdfText("F2", 9, padX, y, "LOKASI"));
  y -= 15;
  const locText = [ticket.venue || "-", ticket.area].filter(Boolean).join(", ");
  ops.push(rgbFill(61, 48, 40));
  for (const line of wrapText(locText, 46).slice(0, 2)) {
    ops.push(pdfText("F1", 12, padX, y, line));
    y -= 15;
  }
  y -= 10;

  // Pembatas grid
  ops.push(rgbStroke(241, 226, 208), "1 w", `${padX} ${y} m ${cardX + cardW - 32} ${y} l S`);
  y -= 24;

  // Grid 2x2: Kategori, Nomor Kursi, Pemesan, No. Invoice
  const colW = (cardW - 64) / 2;
  const cells = [
    { label: "KATEGORI", value: ticket.category || "-" },
    { label: "NOMOR KURSI", value: ticket.seat || "-" },
    { label: "PEMESAN", value: ticket.holder || "-" },
    { label: "NO. INVOICE", value: ticket.invoice || "-" },
  ];

  cells.forEach((cellItem, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = padX + col * colW;
    const cy = y - row * 48;

    ops.push(rgbFill(168, 154, 140), pdfText("F2", 8.5, cx, cy, cellItem.label));
    ops.push(rgbFill(61, 48, 40), pdfText("F2", 12, cx, cy - 16, wrapText(cellItem.value, 22)[0]));
  });

  // Catatan kaki
  ops.push(
    rgbFill(107, 76, 59),
    pdfCenteredText(
      "F1",
      9,
      PW / 2,
      cardBottom - 24,
      "Tunjukkan QR code ini kepada petugas di pintu masuk. Berlaku 1 kali check-in."
    )
  );

  const streamContent = ops.join("\n");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R /F4 8 0 R >> >> >>\nendobj\n`,
    `4 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>\nendobj\n",
    "8 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += chars[(n >> 18) & 63];
    out += chars[(n >> 12) & 63];
    out += i + 1 < bytes.length ? chars[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? chars[n & 63] : "=";
  }
  return out;
}

/**
 * Membuat file E-Ticket PDF dengan QR code asli yang dapat dipindai admin / Google Lens,
 * lalu mengunduh di Web atau membuka sheet bagikan/simpan di Native.
 */
export async function saveTicketPdf(ticket: TicketPdfInput): Promise<void> {
  const bytes = buildTicketPdfBytes(ticket);
  const fileName = `E-Ticket-${cleanFilename(ticket.invoice || ticket.code)}.pdf`;

  if (Platform.OS === "web" && typeof document !== "undefined") {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  const base64 = bytesToBase64(bytes);
  const fileUri = `${FileSystem.cacheDirectory}${fileName}`;

  await FileSystem.writeAsStringAsync(fileUri, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Perangkat ini tidak mendukung penyimpanan/bagikan PDF.");
  }

  await Sharing.shareAsync(fileUri, {
    mimeType: "application/pdf",
    UTI: "com.adobe.pdf",
    dialogTitle: `Simpan ${fileName}`,
  });
}
