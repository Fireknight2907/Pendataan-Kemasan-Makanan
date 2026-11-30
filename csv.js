/**
 * Modul validasi input (failsafe) dan generator CSV untuk Data Produk.
 *
 * Format CSV gabungan (1 file untuk semua user, khusus Admin):
 *   Nama Petugas 1
 *   ID,Nama Produk dan Merek,Jenis Produk,Pabrik/PT,Suhu,Waktu Produksi,Waktu Expired,Masa Simpan (Hari)
 *   1,Beng beng,Makanan,PT asdw,27,12022025,12122026,668
 *   2,...
 *
 *   Nama Petugas 2
 *   ID,Nama Produk dan Merek,Jenis Produk,Pabrik/PT,Suhu,Waktu Produksi,Waktu Expired,Masa Simpan (Hari)
 *   1,...
 *
 * Spesifikasi teknis:
 * - Format tanggal di CSV: DDMMYYYY (contoh: 12022025)
 * - Delimiter: koma (,), aturan quoting standar RFC 4180 / Python csv.writer
 * - Encoding: UTF-8 tanpa BOM, line ending CRLF (\r\n)
 */
(function (global) {
  "use strict";

  const MIN_YEAR = 1950;
  const MAX_YEAR = 2100;
  const MIN_TEMP = -100;
  const MAX_TEMP = 200;
  // Nilai penanda khusus di kolom DATE Supabase saat produk tidak memiliki tanggal produksi (tampil & ekspor CSV sebagai "0")
  const NO_PROD_DATE_SENTINEL = "1950-01-01";

  function isNoProductionDate(value) {
    if (value === null || value === undefined) return false;
    const trimmed = String(value).trim();
    return trimmed === "0" || trimmed === NO_PROD_DATE_SENTINEL;
  }

  const CSV_HEADERS = [
    "ID",
    "Nama Produk dan Merek",
    "Jenis Produk",
    "Pabrik/PT",
    "Suhu",
    "Waktu Produksi",
    "Waktu Expired",
    "Masa Simpan (Hari)",
  ];

  function pad2(num) {
    return String(num).padStart(2, "0");
  }

  /**
   * Mengubah Nama menjadi slug username konsisten (contoh: "Budi Santoso" -> "budi.santoso").
   */
  function normalizeUsernameSlug(nama) {
    const cleaned = sanitizeSingleLineText(nama).toLowerCase();
    return cleaned
      .replace(/[^a-z0-9]+/g, ".")
      .replace(/^\.+|\.+$/g, "");
  }

  /**
   * Mengubah Nama menjadi email internal untuk Supabase Auth.
   */
  function nameToAuthEmail(nama, domain) {
    const slug = normalizeUsernameSlug(nama);
    if (!slug) return "";
    return `${slug}@${domain || "pendataanproduk.com"}`;
  }

  /**
   * Mem-parsing dan memvalidasi tanggal ISO (YYYY-MM-DD) secara ketat.
   * Menolak tanggal mustahil (misal 2025-02-29, 2025-04-31) dan tahun di luar 1950–2100.
   */
  function parseISODate(isoStr) {
    if (typeof isoStr !== "string") return null;
    const trimmed = isoStr.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (
      year < MIN_YEAR ||
      year > MAX_YEAR ||
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31
    ) {
      return null;
    }

    const utcMs = Date.UTC(year, month - 1, day);
    const dt = new Date(utcMs);

    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return null;
    }

    return { year, month, day, utcMs, iso: trimmed };
  }

  /**
   * Mengubah YYYY-MM-DD -> DDMMYYYY (format asli di Data Produk.csv).
   * Jika produk tidak punya tanggal produksi (sentinel / "0"), mengembalikan "0".
   */
  function formatDateToDDMMYYYY(isoStr) {
    if (isNoProductionDate(isoStr)) return "0";
    const parsed = parseISODate(isoStr);
    if (!parsed) return "";
    return `${pad2(parsed.day)}${pad2(parsed.month)}${parsed.year}`;
  }

  /**
   * Mengubah YYYY-MM-DD -> DD/MM/YYYY agar mudah dibaca di tabel web.
   * Jika tidak ada tanggal produksi, mengembalikan "0".
   */
  function formatDateDisplay(isoStr) {
    if (isNoProductionDate(isoStr)) return "0";
    const parsed = parseISODate(isoStr);
    if (!parsed) return "-";
    return `${pad2(parsed.day)}/${pad2(parsed.month)}/${parsed.year}`;
  }

  /**
   * Menghitung selisih hari (Waktu Expired - Waktu Produksi) menggunakan UTC
   * sehingga 100% sama dengan (date2 - date1).days di register.py.
   * Jika tidak ada tanggal produksi ("0"), mengembalikan 0.
   */
  function calculateShelfLifeDays(prodIso, expIso) {
    const exp = parseISODate(expIso);
    if (!exp) return null;
    if (isNoProductionDate(prodIso)) return 0;
    const prod = parseISODate(prodIso);
    if (!prod) return null;
    return Math.round((exp.utcMs - prod.utcMs) / 86400000);
  }

  /**
   * Membersihkan spasi berlebih dan karakter baris baru agar tidak merusak baris CSV.
   */
  function sanitizeSingleLineText(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  /**
   * Validasi input suhu.
   * Menerima angka tunggal (27, -18, 4.5) atau rentang (2-8, -20--18).
   */
  function validateTemperature(raw) {
    const cleaned = sanitizeSingleLineText(raw)
      .replace(/\s*°\s*[cC]$/i, "")
      .replace(/\s+[cC]$/i, "")
      .trim();

    if (!cleaned) {
      return { valid: false, error: "Suhu wajib diisi." };
    }

    // Normalisasi tanda minus Unicode (−, –, —) ke '-', koma desimal ke '.', serta spasi setelah minus
    const normalizedInput = cleaned
      .replace(/[\u2212\u2012\u2013\u2014\uFE63\uFF0D]/g, "-")
      .replace(/,/g, ".")
      .replace(/^\+\s*/, "")
      .replace(/^-\s+(\d)/, "-$1");

    const singleMatch = /^(-?\d+(?:\.\d+)?)$/.exec(normalizedInput);
    if (singleMatch) {
      const num = Number(singleMatch[1]);
      if (!Number.isFinite(num) || num < MIN_TEMP || num > MAX_TEMP) {
        return {
          valid: false,
          error: `Nilai suhu harus antara ${MIN_TEMP}°C sampai ${MAX_TEMP}°C.`,
        };
      }
      return { valid: true, normalized: singleMatch[1] };
    }

    const rangeMatch =
      /^(-?\d+(?:\.\d+)?)\s*(?:-|s\/d|sd|to)\s*(-?\d+(?:\.\d+)?)$/i.exec(
        normalizedInput
      );
    if (rangeMatch) {
      const minVal = Number(rangeMatch[1]);
      const maxVal = Number(rangeMatch[2]);
      if (
        !Number.isFinite(minVal) ||
        !Number.isFinite(maxVal) ||
        minVal < MIN_TEMP ||
        maxVal > MAX_TEMP ||
        minVal > MAX_TEMP ||
        maxVal < MIN_TEMP
      ) {
        return {
          valid: false,
          error: `Rentang suhu harus antara ${MIN_TEMP}°C sampai ${MAX_TEMP}°C.`,
        };
      }
      if (minVal > maxVal) {
        return {
          valid: false,
          error: "Suhu awal pada rentang tidak boleh lebih besar dari suhu akhir (contoh: 2-8).",
        };
      }
      return { valid: true, normalized: `${rangeMatch[1]}-${rangeMatch[2]}` };
    }

    return {
      valid: false,
      error: "Masukkan angka suhu yang valid (contoh: 27, -18, 4.5, atau rentang 2-8).",
    };
  }

  /**
   * Validasi menyeluruh seluruh field produk (failsafe form tambah & edit).
   */
  function validateProductInput(input) {
    const errors = {};
    const warnings = [];

    const nama_produk = sanitizeSingleLineText(input.nama_produk);
    const jenis_produk = sanitizeSingleLineText(input.jenis_produk);
    const pabrik_pt = sanitizeSingleLineText(input.pabrik_pt);
    const tempCheck = validateTemperature(input.suhu);
    const waktu_produksi = sanitizeSingleLineText(input.waktu_produksi);
    const waktu_expired = sanitizeSingleLineText(input.waktu_expired);

    if (!nama_produk) {
      errors.nama_produk = "Nama Produk dan Merek wajib diisi.";
    } else if (nama_produk.length > 150) {
      errors.nama_produk = "Nama Produk maksimal 150 karakter.";
    }

    if (!jenis_produk) {
      errors.jenis_produk = "Jenis Produk wajib diisi.";
    } else if (jenis_produk.length > 100) {
      errors.jenis_produk = "Jenis Produk maksimal 100 karakter.";
    }

    if (!pabrik_pt) {
      errors.pabrik_pt = "Pabrik/PT wajib diisi.";
    } else if (pabrik_pt.length > 150) {
      errors.pabrik_pt = "Pabrik/PT maksimal 150 karakter.";
    }

    if (!tempCheck.valid) {
      errors.suhu = tempCheck.error;
    }

    const noProductionDate =
      Boolean(input.no_production_date) || isNoProductionDate(waktu_produksi);

    const parsedProd = noProductionDate ? null : parseISODate(waktu_produksi);
    if (!noProductionDate) {
      if (!waktu_produksi) {
        errors.waktu_produksi =
          'Waktu Produksi wajib dipilih (atau klik tombol "Tidak ada (0)").';
      } else if (!parsedProd) {
        errors.waktu_produksi = `Tanggal Produksi tidak valid (tahun harus ${MIN_YEAR}–${MAX_YEAR}).`;
      }
    }

    const parsedExp = parseISODate(waktu_expired);
    if (!waktu_expired) {
      errors.waktu_expired = "Waktu Expired wajib dipilih.";
    } else if (!parsedExp || parsedExp.iso === NO_PROD_DATE_SENTINEL) {
      errors.waktu_expired = `Tanggal Expired tidak valid (tahun harus ${MIN_YEAR}–${MAX_YEAR}).`;
    }

    let days = null;
    if (noProductionDate && parsedExp && parsedExp.iso !== NO_PROD_DATE_SENTINEL) {
      days = 0;
    } else if (parsedProd && parsedExp) {
      days = Math.round((parsedExp.utcMs - parsedProd.utcMs) / 86400000);
      if (days < 0) {
        errors.waktu_expired =
          "Waktu Expired tidak boleh lebih awal dari Waktu Produksi.";
      } else if (days === 0) {
        warnings.push(
          "Perhatian: Waktu Expired sama dengan Waktu Produksi (masa simpan 0 hari)."
        );
      }
    }

    const valid = Object.keys(errors).length === 0;
    return {
      valid,
      errors,
      warnings,
      days,
      cleaned: valid
        ? {
            nama_produk,
            jenis_produk,
            pabrik_pt,
            suhu: tempCheck.normalized,
            waktu_produksi: noProductionDate
              ? NO_PROD_DATE_SENTINEL
              : parsedProd.iso,
            waktu_expired: parsedExp.iso,
          }
        : null,
    };
  }

  /**
   * Escaping sel CSV mengikuti standar Python csv.writer (dialect 'excel').
   */
  function escapeCsvCell(value) {
    const str = value === null || value === undefined ? "" : String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function formatProductRowToCsvLine(row, sequenceId) {
    const noProd = isNoProductionDate(row.waktu_produksi);
    const wp = noProd ? "0" : formatDateToDDMMYYYY(row.waktu_produksi);
    const we = formatDateToDDMMYYYY(row.waktu_expired);
    const computedDays = noProd
      ? 0
      : typeof row.masa_simpan_hari === "number" &&
          Number.isFinite(row.masa_simpan_hari)
        ? row.masa_simpan_hari
        : calculateShelfLifeDays(row.waktu_produksi, row.waktu_expired);

    const cells = [
      sequenceId !== undefined ? sequenceId : row.id,
      row.nama_produk,
      row.jenis_produk,
      row.pabrik_pt,
      row.suhu,
      wp,
      we,
      computedDays === null ? "" : computedDays,
    ];

    return cells.map(escapeCsvCell).join(",");
  }

  /**
   * Membangun 1 file CSV polos (tanpa pemisah nama petugas).
   */
  function buildCsvString(rows, renumberIds) {
    const sorted = Array.isArray(rows)
      ? [...rows].sort((a, b) => Number(a.id) - Number(b.id))
      : [];

    const lines = [CSV_HEADERS.map(escapeCsvCell).join(",")];
    sorted.forEach((row, index) => {
      lines.push(
        formatProductRowToCsvLine(row, renumberIds ? index + 1 : row.id)
      );
    });

    return lines.join("\r\n") + "\r\n";
  }

  /**
   * Membangun 1 file CSV gabungan yang dipisahkan per Nama User:
   *   Nama User
   *   ID,Nama Produk dan Merek,Jenis Produk,Pabrik/PT,Suhu,Waktu Produksi,Waktu Expired,Masa Simpan (Hari)
   *   1,...
   *   2,...
   *   (baris kosong)
   *   Nama User Berikutnya
   *   ...
   *
   * Hanya menyertakan data aktif (deleted_at == null).
   * Nomor ID di dalam setiap blok user diurutkan rapi 1, 2, 3, ...
   */
  function buildGroupedCsvString(rows, profiles) {
    const activeRows = (Array.isArray(rows) ? rows : []).filter(
      (r) => !r.deleted_at
    );

    const profileMap = new Map();
    if (Array.isArray(profiles)) {
      for (const p of profiles) {
        profileMap.set(String(p.id), p);
      }
    }

    // Kelompokkan baris aktif berdasarkan user_id
    const groupsMap = new Map();
    for (const row of activeRows) {
      const uid = String(row.user_id || "unknown");
      if (!groupsMap.has(uid)) {
        const prof = profileMap.get(uid);
        groupsMap.set(uid, {
          userId: uid,
          nama: prof ? prof.nama : row.petugas_nama || "Tanpa Nama",
          role: prof ? prof.role : "petugas",
          createdAt: prof ? prof.created_at || "" : "",
          items: [],
        });
      }
      groupsMap.get(uid).items.push(row);
    }

    // Urutkan kelompok: Petugas dulu (abjad nama), Admin di akhir (jika Admin ikut input)
    const groups = [...groupsMap.values()].sort((a, b) => {
      if (a.role !== b.role) return a.role === "admin" ? 1 : -1;
      return a.nama.localeCompare(b.nama, "id");
    });

    const headerLine = CSV_HEADERS.map(escapeCsvCell).join(",");
    const blocks = [];

    for (const group of groups) {
      const sortedItems = [...group.items].sort(
        (a, b) => Number(a.id) - Number(b.id)
      );
      const sectionLines = [escapeCsvCell(group.nama), headerLine];
      sortedItems.forEach((row, idx) => {
        sectionLines.push(formatProductRowToCsvLine(row, idx + 1));
      });
      blocks.push(sectionLines.join("\r\n"));
    }

    if (blocks.length === 0) {
      return headerLine + "\r\n";
    }

    return blocks.join("\r\n\r\n") + "\r\n";
  }

  /**
   * Memicu download file CSV (UTF-8 tanpa BOM) langsung di browser.
   */
  function triggerCsvDownload(csvText, filename) {
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename || "Data Produk.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return csvText;
  }

  function downloadCsvFile(rows, filename) {
    return triggerCsvDownload(buildCsvString(rows, false), filename);
  }

  function downloadGroupedCsvFile(rows, profiles, filename) {
    return triggerCsvDownload(
      buildGroupedCsvString(rows, profiles),
      filename || "Data Produk.csv"
    );
  }

  global.ProdukCSV = {
    CSV_HEADERS,
    MIN_YEAR,
    MAX_YEAR,
    MIN_TEMP,
    MAX_TEMP,
    NO_PROD_DATE_SENTINEL,
    isNoProductionDate,
    normalizeUsernameSlug,
    nameToAuthEmail,
    parseISODate,
    formatDateToDDMMYYYY,
    formatDateDisplay,
    calculateShelfLifeDays,
    sanitizeSingleLineText,
    validateTemperature,
    validateProductInput,
    escapeCsvCell,
    buildCsvString,
    buildGroupedCsvString,
    downloadCsvFile,
    downloadGroupedCsvFile,
  };
})(typeof window !== "undefined" ? window : globalThis);
