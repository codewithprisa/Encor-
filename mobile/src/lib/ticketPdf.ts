import { Platform } from "react-native";
import { jsPDF } from "jspdf";
import * as Sharing from "expo-sharing";

// qrcode sudah terpasang sebagai dependensi react-native-qrcode-svg
// eslint-disable-next-line @typescript-eslint/no-require-imports
const QRCodeLib = require("qrcode");

export type TicketPdfInput = {
  code: string;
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

type RGB = [number, number, number];

const C = {
  bg: [255, 247, 237] as RGB,
  white: [255, 255, 255] as RGB,
  brand: [43, 99, 137] as RGB,
  accent: [161, 191, 209] as RGB,
  sand: [242, 221, 193] as RGB,
  ink: [61, 48, 40] as RGB,
  muted: [107, 76, 59] as RGB,
  line: [241, 226, 208] as RGB,
};

function cleanFilename(raw: string) {
  return String(raw || "tiket")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Format isi QR code agar ketika dipindai dengan Google Lens / kamera HP
 * langsung menampilkan detail tiket, sekaligus tetap menyimpan ID unik
 * untuk verifikasi & check-in sekali pakai di halaman Admin.
 */
export function formatTicketQrPayload(ticket: {
  code: string;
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
  const lokasi = [ticket.venue || "-", ticket.area].filter(Boolean).join(", ");
  return [
    "ENCORE E-TICKET",
    `Event: ${ticket.title || "-"}`,
    `Jadwal: ${ticket.date || "-"} • ${ticket.time || "-"}`,
    `Lokasi: ${lokasi}`,
    `Pemesan: ${ticket.holder || "-"}`,
    `Kategori: ${ticket.category || "-"}`,
    `Kursi: ${ticket.seat || "-"}`,
    `Invoice: ${ticket.invoice || "-"}`,
    ...(ticket.statusLabel ? [`Status: ${ticket.statusLabel}`] : []),
    `ID: ${ticket.code || ticket.invoice}`,
  ].join("\n");
}

/**
 * Membuat file E-Ticket PDF dengan QR code asli yang dapat dipindai admin,
 * lalu mengunduh di Web atau membuka sheet bagikan/simpan di Native.
 */
export async function saveTicketPdf(ticket: TicketPdfInput): Promise<void> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const PW = 210;
  const cardW = 148;
  const cardX = (PW - cardW) / 2;
  const cardY = 18;
  const cardH = 248;

  const setFill = (c: RGB) => doc.setFillColor(c[0], c[1], c[2]);
  const setDraw = (c: RGB) => doc.setDrawColor(c[0], c[1], c[2]);
  const setText = (c: RGB) => doc.setTextColor(c[0], c[1], c[2]);

  // Latar halaman krem lembut
  setFill(C.bg);
  doc.rect(0, 0, PW, 297, "F");

  // Kartu tiket putih
  setFill(C.white);
  setDraw(C.line);
  doc.setLineWidth(0.5);
  doc.roundedRect(cardX, cardY, cardW, cardH, 6, 6, "FD");

  // Header biru navy Encoré
  setFill(C.brand);
  doc.roundedRect(cardX, cardY, cardW, 24, 6, 6, "F");
  doc.rect(cardX, cardY + 14, cardW, 10, "F");

  doc.setFont("times", "bold");
  doc.setFontSize(20);
  setText(C.white);
  doc.text("Encoré", cardX + 10, cardY + 14.5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  setText(C.accent);
  doc.text("E-TICKET RESMI", cardX + cardW - 10, cardY + 14, { align: "right" });

  // Instruksi pindai
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setText(C.muted);
  doc.text("PINDAI DI PINTU MASUK", PW / 2, cardY + 35, { align: "center" });

  // Bingkai & QR Code vektor asli
  const qrSize = 48;
  const qrPad = 4;
  const frameSize = qrSize + qrPad * 2;
  const frameX = (PW - frameSize) / 2;
  const frameY = cardY + 40;

  setFill(C.sand);
  doc.roundedRect(frameX, frameY, frameSize, frameSize, 3, 3, "F");
  setFill(C.white);
  doc.rect(frameX + qrPad, frameY + qrPad, qrSize, qrSize, "F");

  const rawCode = ticket.code || ticket.invoice || "ENCORE-TICKET";
  const qrValue = formatTicketQrPayload(ticket);
  const qrData = QRCodeLib.create(qrValue, { errorCorrectionLevel: "M" });
  const modules = qrData.modules;
  const count = modules.size;
  const cell = qrSize / count;

  setFill(C.ink);
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (modules.get(r, c)) {
        doc.rect(frameX + qrPad + c * cell, frameY + qrPad + r * cell, cell + 0.05, cell + 0.05, "F");
      }
    }
  }

  // Kode tiket di bawah QR
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  setText(C.muted);
  doc.text(`ID: ${rawCode}`, PW / 2, frameY + frameSize + 7, { align: "center" });

  // Garis perforasi putus-putus + takikan kiri-kanan
  const perfY = frameY + frameSize + 15;
  setDraw(C.line);
  doc.setLineWidth(0.5);
  doc.setLineDashPattern([2.2, 2.2], 0);
  doc.line(cardX + 8, perfY, cardX + cardW - 8, perfY);
  doc.setLineDashPattern([], 0);

  setFill(C.bg);
  doc.circle(cardX, perfY, 4.5, "F");
  doc.circle(cardX + cardW, perfY, 4.5, "F");

  // Judul Event & Artis
  let y = perfY + 14;
  const padX = cardX + 12;
  const innerW = cardW - 24;

  doc.setFont("times", "bold");
  doc.setFontSize(18);
  setText(C.brand);
  const titleLines = doc.splitTextToSize(ticket.title || "Konser Encoré", innerW);
  doc.text(titleLines, padX, y);
  y += titleLines.length * 7 + 1;

  if (ticket.subtitle && ticket.subtitle !== ticket.title) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    setText(C.muted);
    const subLines = doc.splitTextToSize(ticket.subtitle, innerW);
    doc.text(subLines, padX, y);
    y += subLines.length * 5 + 4;
  } else {
    y += 4;
  }

  // Tanggal & Waktu
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setText(C.muted);
  doc.text("TANGGAL & WAKTU", padX, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  setText(C.ink);
  doc.text(`${ticket.date || "-"}  •  ${ticket.time || "-"}`, padX, y + 5.5);
  y += 14;

  // Lokasi
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setText(C.muted);
  doc.text("LOKASI", padX, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  setText(C.ink);
  const locText = [ticket.venue || "-", ticket.area].filter(Boolean).join(", ");
  const locLines = doc.splitTextToSize(locText, innerW);
  doc.text(locLines, padX, y + 5.5);
  y += locLines.length * 5 + 10;

  // Pembatas grid
  setDraw(C.line);
  doc.setLineWidth(0.4);
  doc.line(padX, y, cardX + cardW - 12, y);
  y += 10;

  // Grid 2x2: Kategori, Kursi, Pemesan, No. Invoice
  const colW = innerW / 2;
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
    const cy = y + row * 17;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    setText(C.muted);
    doc.text(cellItem.label, cx, cy);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    setText(C.ink);
    const valLines = doc.splitTextToSize(String(cellItem.value), colW - 4);
    doc.text(valLines.slice(0, 2), cx, cy + 5.5);
  });

  // Garis aksen bawah kartu
  setFill(C.accent);
  doc.rect(cardX, cardY + cardH - 5, cardW, 5, "F");

  // Catatan kaki
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  setText(C.muted);
  doc.text(
    "Tunjukkan QR code ini kepada petugas di pintu masuk. Berlaku untuk 1 kali check-in.",
    PW / 2,
    cardY + cardH + 10,
    { align: "center" }
  );

  const fileName = `E-Ticket-${cleanFilename(ticket.invoice || ticket.code)}.pdf`;

  if (Platform.OS === "web") {
    doc.save(fileName);
    return;
  }

  // Native (iOS / Android): simpan ke cache directory lalu buka dialog Share/Save
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require("expo-file-system/legacy");
  const base64Uri = doc.output("datauristring");
  const base64 = base64Uri.split(",")[1];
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
