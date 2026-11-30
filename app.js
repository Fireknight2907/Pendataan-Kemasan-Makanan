/**
 * Logika utama Web Pendataan Data Produk Multi-User (Admin & Petugas).
 *
 * Aturan akses:
 * - Petugas:
 *   - Daftar sendiri (cukup Nama & Password) -> langsung muncul di panel Admin.
 *   - Hanya melihat, menambah, edit/ubah suhu, dan soft-delete data miliknya sendiri.
 *   - TIDAK bisa melihat data petugas lain & TIDAK bisa download CSV.
 * - Admin:
 *   - Full feature: lihat semua petugas + progress target (default 100),
 *     filter produk per petugas, edit/ubah suhu semua data, pulihkan atau hapus permanen
 *     data terhapus, dan Download 1 file CSV gabungan yang dipisahkan per nama user.
 */
(function () {
  "use strict";

  const CONFIG = window.APP_CONFIG || {
    SUPABASE_URL: "",
    SUPABASE_ANON_KEY: "",
    TABLE_NAME: "data_produk",
    PROFILES_TABLE: "profiles",
    CSV_FILENAME: "Data Produk.csv",
    DEFAULT_TARGET_PER_USER: 100,
    AUTH_EMAIL_DOMAIN: "pendataanproduk.com",
  };
  const CSV = window.ProdukCSV;

  // Kunci penyimpanan lokal (fallback jika Supabase belum diisi)
  const LOCAL_USERS_KEY = "pendataan_local_users_v3";
  const LOCAL_ROWS_KEY = "pendataan_local_rows_v3";
  const LOCAL_NEXT_ID_KEY = "pendataan_local_next_id_v3";
  const LOCAL_SESSION_KEY = "pendataan_local_session_v3";

  const SELECT_PRODUCT_COLUMNS =
    "id, user_id, nama_produk, jenis_produk, pabrik_pt, suhu, waktu_produksi, waktu_expired, masa_simpan_hari, deleted_at, created_at";
  const SELECT_PROFILE_COLUMNS =
    "id, nama, username_slug, role, target_produk, created_at";

  // State aplikasi
  let supabaseClient = null;
  let isSupabaseMode = false;
  let realtimeChannel = null;
  let realtimeTimer = null;

  let currentUser = null; // { id, nama, username_slug, role, target_produk }
  let allProfiles = [];
  let products = [];

  // Filter & state UI
  let selectedAdminUserId = "all"; // "all" atau user_id tertentu
  let adminViewMode = "active"; // "active" atau "trash"
  let editingSuhuId = null;
  let noProduksiAdd = false;
  let noProduksiEdit = false;
  let isSubmitting = false;
  let confirmResolver = null;

  // Referensi elemen DOM
  const el = {
    // Auth Screen
    authScreen: document.getElementById("authScreen"),
    authConnectionBadge: document.getElementById("authConnectionBadge"),
    authConnectionText: document.getElementById("authConnectionText"),
    tabLoginBtn: document.getElementById("tabLoginBtn"),
    tabRegisterBtn: document.getElementById("tabRegisterBtn"),
    loginForm: document.getElementById("loginForm"),
    loginNama: document.getElementById("loginNama"),
    loginPassword: document.getElementById("loginPassword"),
    loginError: document.getElementById("loginError"),
    btnLoginSubmit: document.getElementById("btnLoginSubmit"),
    registerForm: document.getElementById("registerForm"),
    regNama: document.getElementById("regNama"),
    regPassword: document.getElementById("regPassword"),
    regPasswordConfirm: document.getElementById("regPasswordConfirm"),
    regPasswordHint: document.getElementById("regPasswordHint"),
    registerError: document.getElementById("registerError"),
    btnRegisterSubmit: document.getElementById("btnRegisterSubmit"),

    // Main App Screen
    appScreen: document.getElementById("appScreen"),
    topbarSubtitle: document.getElementById("topbarSubtitle"),
    connectionBadge: document.getElementById("connectionBadge"),
    connectionText: document.getElementById("connectionText"),
    currentUserBadge: document.getElementById("currentUserBadge"),
    btnDownloadCsv: document.getElementById("btnDownloadCsv"),
    btnLogout: document.getElementById("btnLogout"),

    // Petugas Progress
    petugasProgressCard: document.getElementById("petugasProgressCard"),
    petugasProgressText: document.getElementById("petugasProgressText"),
    petugasProgressPercent: document.getElementById("petugasProgressPercent"),
    petugasProgressBarFill: document.getElementById("petugasProgressBarFill"),
    petugasProgressNote: document.getElementById("petugasProgressNote"),

    // Admin Panel
    adminPanelCard: document.getElementById("adminPanelCard"),
    adminSummaryStats: document.getElementById("adminSummaryStats"),
    adminTargetInput: document.getElementById("adminTargetInput"),
    btnSaveTarget: document.getElementById("btnSaveTarget"),
    adminUserCards: document.getElementById("adminUserCards"),
    adminOwnerField: document.getElementById("adminOwnerField"),
    inputOwnerUserId: document.getElementById("inputOwnerUserId"),

    // Form Tambah Produk
    productForm: document.getElementById("productForm"),
    inputNama: document.getElementById("inputNama"),
    inputJenis: document.getElementById("inputJenis"),
    inputPabrik: document.getElementById("inputPabrik"),
    inputSuhu: document.getElementById("inputSuhu"),
    btnToggleMinusAdd: document.getElementById("btnToggleMinusAdd"),
    btnNoProduksiAdd: document.getElementById("btnNoProduksiAdd"),
    inputProduksi: document.getElementById("inputProduksi"),
    inputExpired: document.getElementById("inputExpired"),
    jenisSuggestions: document.getElementById("jenisSuggestions"),
    pabrikSuggestions: document.getElementById("pabrikSuggestions"),
    errNama: document.getElementById("errNama"),
    errJenis: document.getElementById("errJenis"),
    errPabrik: document.getElementById("errPabrik"),
    errSuhu: document.getElementById("errSuhu"),
    errProduksi: document.getElementById("errProduksi"),
    errExpired: document.getElementById("errExpired"),
    produksiPreview: document.getElementById("produksiPreview"),
    expiredPreview: document.getElementById("expiredPreview"),
    shelfLifePreview: document.getElementById("shelfLifePreview"),
    btnResetForm: document.getElementById("btnResetForm"),
    btnSubmitForm: document.getElementById("btnSubmitForm"),

    // Tabel Produk
    tableHeading: document.getElementById("tableHeading"),
    totalCount: document.getElementById("totalCount"),
    adminViewTabs: document.getElementById("adminViewTabs"),
    btnViewActive: document.getElementById("btnViewActive"),
    btnViewTrash: document.getElementById("btnViewTrash"),
    searchInput: document.getElementById("searchInput"),
    btnRefresh: document.getElementById("btnRefresh"),
    tableLoading: document.getElementById("tableLoading"),
    thPetugas: document.getElementById("thPetugas"),
    tableBody: document.getElementById("tableBody"),
    tableEmpty: document.getElementById("tableEmpty"),

    // Modal Edit
    editModal: document.getElementById("editModal"),
    editForm: document.getElementById("editForm"),
    editId: document.getElementById("editId"),
    editModalIdLabel: document.getElementById("editModalIdLabel"),
    editNama: document.getElementById("editNama"),
    editJenis: document.getElementById("editJenis"),
    editPabrik: document.getElementById("editPabrik"),
    editSuhu: document.getElementById("editSuhu"),
    btnToggleMinusEdit: document.getElementById("btnToggleMinusEdit"),
    btnNoProduksiEdit: document.getElementById("btnNoProduksiEdit"),
    editProduksi: document.getElementById("editProduksi"),
    editExpired: document.getElementById("editExpired"),
    editErrNama: document.getElementById("editErrNama"),
    editErrJenis: document.getElementById("editErrJenis"),
    editErrPabrik: document.getElementById("editErrPabrik"),
    editErrSuhu: document.getElementById("editErrSuhu"),
    editErrProduksi: document.getElementById("editErrProduksi"),
    editErrExpired: document.getElementById("editErrExpired"),
    editShelfLifePreview: document.getElementById("editShelfLifePreview"),
    btnCloseEdit: document.getElementById("btnCloseEdit"),
    btnCancelEdit: document.getElementById("btnCancelEdit"),
    btnSaveEdit: document.getElementById("btnSaveEdit"),

    // Modal Konfirmasi & Toast
    confirmModal: document.getElementById("confirmModal"),
    confirmTitle: document.getElementById("confirmTitle"),
    confirmMessage: document.getElementById("confirmMessage"),
    btnCancelConfirm: document.getElementById("btnCancelConfirm"),
    btnAcceptConfirm: document.getElementById("btnAcceptConfirm"),
    toastContainer: document.getElementById("toastContainer"),
  };

  /* =========================================================
     UTILITAS NOTIFIKASI & KONFIRMASI
     ========================================================= */

  function isAdmin() {
    return Boolean(currentUser && currentUser.role === "admin");
  }

  function showToast(message, type) {
    const toast = document.createElement("div");
    toast.className = `toast ${type ? "toast-" + type : ""}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity 0.25s ease";
      setTimeout(() => toast.remove(), 260);
    }, 3400);
  }

  function askConfirm(title, message, acceptLabel, isDanger) {
    return new Promise((resolve) => {
      confirmResolver = resolve;
      el.confirmTitle.textContent = title;
      el.confirmMessage.textContent = message;
      el.btnAcceptConfirm.textContent = acceptLabel || "Ya, Lanjutkan";
      el.btnAcceptConfirm.className = isDanger ? "btn btn-danger" : "btn btn-primary";
      el.confirmModal.classList.remove("hidden");
      el.btnAcceptConfirm.focus();
    });
  }

  function closeConfirm(result) {
    el.confirmModal.classList.add("hidden");
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn(result);
    }
  }

  function setConnectionStatus(state, text) {
    el.connectionBadge.className = `status-badge status-${state}`;
    el.connectionText.textContent = text;
    el.authConnectionBadge.className = `status-badge status-${state}`;
    el.authConnectionText.textContent = text;
  }

  /* =========================================================
     PENYIMPANAN LOKAL (FALLBACK TANPA DATABASE)
     ========================================================= */

  function seedLocalDemoIfNeeded() {
    try {
      if (localStorage.getItem(LOCAL_USERS_KEY) === null) {
        const defaultTarget = CONFIG.DEFAULT_TARGET_PER_USER || 100;
        const defaultUsers = [
          {
            id: "local-admin",
            nama: "Admin",
            username_slug: "admin",
            password: "admin",
            role: "admin",
            target_produk: defaultTarget,
            created_at: new Date().toISOString(),
          },
        ];
        localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(defaultUsers));
      }

      if (localStorage.getItem(LOCAL_ROWS_KEY) === null) {
        localStorage.setItem(LOCAL_ROWS_KEY, JSON.stringify([]));
        localStorage.setItem(LOCAL_NEXT_ID_KEY, "1");
      }
    } catch (_) {
      // Abaikan jika browser membatasi localStorage
    }
  }

  function readLocalUsers() {
    try {
      const raw = localStorage.getItem(LOCAL_USERS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalUsers(users) {
    try {
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
    } catch (_) {
      // Abaikan
    }
  }

  function readLocalRows() {
    try {
      const raw = localStorage.getItem(LOCAL_ROWS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalRows(rows) {
    try {
      localStorage.setItem(LOCAL_ROWS_KEY, JSON.stringify(rows));
    } catch (_) {
      // Abaikan
    }
  }

  function getNextLocalId(rows) {
    let nextId = 1;
    try {
      const saved = Number(localStorage.getItem(LOCAL_NEXT_ID_KEY));
      if (Number.isInteger(saved) && saved > 0) nextId = saved;
    } catch (_) {
      // Abaikan
    }
    for (const r of rows) {
      if (Number(r.id) >= nextId) nextId = Number(r.id) + 1;
    }
    try {
      localStorage.setItem(LOCAL_NEXT_ID_KEY, String(nextId + 1));
    } catch (_) {
      // Abaikan
    }
    return nextId;
  }

  function saveLocalSession(userId) {
    try {
      if (userId) {
        localStorage.setItem(LOCAL_SESSION_KEY, String(userId));
      } else {
        localStorage.removeItem(LOCAL_SESSION_KEY);
      }
    } catch (_) {
      // Abaikan
    }
  }

  function readLocalSession() {
    try {
      return localStorage.getItem(LOCAL_SESSION_KEY);
    } catch (_) {
      return null;
    }
  }

  /* =========================================================
     INISIALISASI BACKEND & OTENTIKASI
     ========================================================= */

  function initBackend() {
    const url = (CONFIG.SUPABASE_URL || "").trim();
    const key = (CONFIG.SUPABASE_ANON_KEY || "").trim();
    const hasValidConfig = /^https?:\/\/.+/i.test(url) && key.length > 10;

    if (hasValidConfig) {
      if (typeof window.supabase === "undefined" || !window.supabase.createClient) {
        setConnectionStatus("error", "Library Supabase gagal dimuat");
        showToast("Gagal memuat library Supabase. Periksa koneksi internet.", "error");
        return;
      }
      supabaseClient = window.supabase.createClient(url, key);
      isSupabaseMode = true;
      setConnectionStatus("online", "Terhubung");
      el.regPasswordHint.textContent = "Minimal 6 karakter.";
    } else {
      isSupabaseMode = false;
      setConnectionStatus("local", "Lokal");
      el.regPasswordHint.textContent = "Minimal 6 karakter.";
      seedLocalDemoIfNeeded();
    }
  }

  function switchAuthTab(mode) {
    el.loginError.classList.add("hidden");
    el.registerError.classList.add("hidden");

    if (mode === "register") {
      el.tabLoginBtn.classList.remove("active");
      el.tabLoginBtn.setAttribute("aria-selected", "false");
      el.tabRegisterBtn.classList.add("active");
      el.tabRegisterBtn.setAttribute("aria-selected", "true");
      el.loginForm.classList.add("hidden");
      el.registerForm.classList.remove("hidden");
      el.regNama.focus();
    } else {
      el.tabRegisterBtn.classList.remove("active");
      el.tabRegisterBtn.setAttribute("aria-selected", "false");
      el.tabLoginBtn.classList.add("active");
      el.tabLoginBtn.setAttribute("aria-selected", "true");
      el.registerForm.classList.add("hidden");
      el.loginForm.classList.remove("hidden");
      el.loginNama.focus();
    }
  }

  function showAuthError(targetEl, message) {
    targetEl.textContent = message;
    targetEl.classList.remove("hidden");
  }

  async function restoreSession() {
    if (isSupabaseMode && supabaseClient) {
      try {
        const { data } = await supabaseClient.auth.getSession();
        if (data && data.session && data.session.user) {
          const profile = await fetchSupabaseProfile(data.session.user.id);
          if (profile) {
            await enterApp(profile);
            return;
          }
        }
      } catch (err) {
        console.error("Gagal memulihkan sesi Supabase:", err);
      }
      showAuthScreen();
      return;
    }

    const savedId = readLocalSession();
    if (savedId) {
      const users = readLocalUsers();
      const found = users.find((u) => u.id === savedId);
      if (found) {
        await enterApp(stripLocalPassword(found));
        return;
      }
    }
    showAuthScreen();
  }

  function stripLocalPassword(userObj) {
    return {
      id: userObj.id,
      nama: userObj.nama,
      username_slug: userObj.username_slug,
      role: userObj.role,
      target_produk: userObj.target_produk || CONFIG.DEFAULT_TARGET_PER_USER || 100,
      created_at: userObj.created_at,
    };
  }

  async function fetchSupabaseProfile(userId) {
    const { data, error } = await supabaseClient
      .from(CONFIG.PROFILES_TABLE)
      .select(SELECT_PROFILE_COLUMNS)
      .eq("id", userId)
      .single();

    if (error) throw error;
    return data;
  }

  async function handleLoginSubmit(event) {
    event.preventDefault();
    el.loginError.classList.add("hidden");

    const nama = CSV.sanitizeSingleLineText(el.loginNama.value);
    const password = el.loginPassword.value;
    const slug = CSV.normalizeUsernameSlug(nama);

    if (!nama || slug.length < 2) {
      showAuthError(el.loginError, "Masukkan Nama Anda terlebih dahulu.");
      el.loginNama.focus();
      return;
    }
    if (!password) {
      showAuthError(el.loginError, "Masukkan Password terlebih dahulu.");
      el.loginPassword.focus();
      return;
    }

    el.btnLoginSubmit.disabled = true;
    el.btnLoginSubmit.textContent = "Memeriksa...";

    try {
      if (isSupabaseMode && supabaseClient) {
        const email = CSV.nameToAuthEmail(nama, CONFIG.AUTH_EMAIL_DOMAIN);
        const { data, error } = await supabaseClient.auth.signInWithPassword({
          email,
          password,
        });
        if (error) {
          throw new Error("Nama atau password salah. Pastikan Anda sudah mendaftar.");
        }
        const profile = await fetchSupabaseProfile(data.user.id);
        await enterApp(profile);
      } else {
        const users = readLocalUsers();
        const found = users.find(
          (u) =>
            u.username_slug === slug ||
            u.nama.toLowerCase() === nama.toLowerCase()
        );
        if (!found || found.password !== password) {
          throw new Error("Nama atau password salah.");
        }
        saveLocalSession(found.id);
        await enterApp(stripLocalPassword(found));
      }
      el.loginForm.reset();
    } catch (err) {
      showAuthError(el.loginError, err.message || "Gagal masuk.");
    } finally {
      el.btnLoginSubmit.disabled = false;
      el.btnLoginSubmit.textContent = "Masuk";
    }
  }

  async function handleRegisterSubmit(event) {
    event.preventDefault();
    el.registerError.classList.add("hidden");

    const nama = CSV.sanitizeSingleLineText(el.regNama.value);
    const password = el.regPassword.value;
    const confirmPassword = el.regPasswordConfirm.value;
    const slug = CSV.normalizeUsernameSlug(nama);
    const minPassLen = isSupabaseMode ? 6 : 4;

    if (!nama || nama.length < 2 || slug.length < 2) {
      showAuthError(
        el.registerError,
        "Nama minimal 2 huruf/angka (contoh: Citra atau Budi)."
      );
      el.regNama.focus();
      return;
    }
    if (password.length < minPassLen) {
      showAuthError(
        el.registerError,
        `Password minimal ${minPassLen} karakter.`
      );
      el.regPassword.focus();
      return;
    }
    if (password !== confirmPassword) {
      showAuthError(el.registerError, "Ulangi Password tidak sama.");
      el.regPasswordConfirm.focus();
      return;
    }

    el.btnRegisterSubmit.disabled = true;
    el.btnRegisterSubmit.textContent = "Mendaftarkan...";

    try {
      if (isSupabaseMode && supabaseClient) {
        const email = CSV.nameToAuthEmail(nama, CONFIG.AUTH_EMAIL_DOMAIN);
        const { data, error } = await supabaseClient.auth.signUp({
          email,
          password,
          options: {
            data: { nama },
          },
        });

        if (error) {
          if (/already registered|already exists/i.test(error.message || "")) {
            throw new Error(
              `Nama "${nama}" sudah terdaftar. Silakan masuk di tab Masuk atau gunakan nama lain.`
            );
          }
          throw error;
        }

        if (!data.session) {
          throw new Error(
            'Akun dibuat, namun pengaturan "Confirm email" di Supabase masih aktif. Matikan "Confirm email" di Dashboard Supabase -> Authentication -> Providers -> Email.'
          );
        }

        // Tunggu sebentar agar trigger pembuatan profile selesai
        await new Promise((r) => setTimeout(r, 250));
        const profile = await fetchSupabaseProfile(data.user.id);
        showToast(`Selamat datang, ${profile.nama}! Akun berhasil dibuat.`, "success");
        await enterApp(profile);
      } else {
        const users = readLocalUsers();
        const exists = users.some(
          (u) =>
            u.username_slug === slug ||
            u.nama.toLowerCase() === nama.toLowerCase()
        );
        if (exists) {
          throw new Error(
            `Nama "${nama}" sudah terdaftar. Silakan masuk di tab Masuk atau gunakan nama lain.`
          );
        }

        const adminUser = users.find((u) => u.role === "admin");
        const target = adminUser
          ? adminUser.target_produk || CONFIG.DEFAULT_TARGET_PER_USER || 100
          : CONFIG.DEFAULT_TARGET_PER_USER || 100;

        const newUser = {
          id: "local-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          nama,
          username_slug: slug,
          password,
          role: "petugas",
          target_produk: target,
          created_at: new Date().toISOString(),
        };
        users.push(newUser);
        writeLocalUsers(users);
        saveLocalSession(newUser.id);
        showToast(`Akun user "${nama}" berhasil dibuat.`, "success");
        await enterApp(stripLocalPassword(newUser));
      }
      el.registerForm.reset();
    } catch (err) {
      showAuthError(el.registerError, err.message || "Gagal mendaftar.");
    } finally {
      el.btnRegisterSubmit.disabled = false;
      el.btnRegisterSubmit.textContent = "Daftar & Masuk";
    }
  }

  async function handleLogout() {
    unsubscribeRealtime();
    if (isSupabaseMode && supabaseClient) {
      try {
        await supabaseClient.auth.signOut();
      } catch (_) {
        // Abaikan
      }
    } else {
      saveLocalSession(null);
    }

    currentUser = null;
    allProfiles = [];
    products = [];
    selectedAdminUserId = "all";
    adminViewMode = "active";
    editingSuhuId = null;

    el.productForm.reset();
    clearFieldErrors("add");
    setNoProduksiMode("add", false);
    el.searchInput.value = "";
    showAuthScreen();
    showToast("Anda telah keluar.", "");
  }

  function showAuthScreen() {
    el.appScreen.classList.add("hidden");
    el.authScreen.classList.remove("hidden");
    switchAuthTab("login");
  }

  async function enterApp(profile) {
    currentUser = profile;
    selectedAdminUserId = "all";
    adminViewMode = "active";
    editingSuhuId = null;

    el.authScreen.classList.add("hidden");
    el.appScreen.classList.remove("hidden");

    // Sesuaikan tampilan sesuai role (Admin vs Petugas)
    const adminMode = isAdmin();
    el.currentUserBadge.textContent = adminMode
      ? `Admin: ${profile.nama}`
      : `User: ${profile.nama}`;
    el.currentUserBadge.className = adminMode ? "user-pill is-admin" : "user-pill";

    el.topbarSubtitle.textContent = adminMode
      ? "Mode Admin — pantau seluruh user, kelola data, dan unduh CSV gabungan."
      : "Mode User — input & kelola data produk milik Anda sendiri.";

    // Download CSV, Panel Rekap, Tab Terhapus, Kolom Petugas HANYA untuk Admin!
    el.btnDownloadCsv.classList.toggle("hidden", !adminMode);
    el.adminPanelCard.classList.toggle("hidden", !adminMode);
    el.adminOwnerField.classList.toggle("hidden", !adminMode);
    el.adminViewTabs.classList.toggle("hidden", !adminMode);
    el.thPetugas.classList.toggle("hidden", !adminMode);

    // Progress card pribadi hanya untuk Petugas
    el.petugasProgressCard.classList.toggle("hidden", adminMode);

    if (adminMode) {
      el.adminTargetInput.value = String(
        profile.target_produk || CONFIG.DEFAULT_TARGET_PER_USER || 100
      );
    }

    updateMainPreview();
    if (isSupabaseMode) {
      subscribeRealtime();
    }
    await loadAllData(false);
  }

  /* =========================================================
     LOAD DATA & OPERASI CRUD (SUPABASE & LOKAL)
     ========================================================= */

  async function loadAllData(silent) {
    if (!currentUser) return;
    if (!silent) el.tableLoading.classList.remove("hidden");

    try {
      if (isSupabaseMode && supabaseClient) {
        // 1. Muat profil (Admin melihat semua petugas; Petugas melihat profilnya sendiri)
        const profQuery = supabaseClient
          .from(CONFIG.PROFILES_TABLE)
          .select(SELECT_PROFILE_COLUMNS)
          .order("created_at", { ascending: true });

        const { data: profData, error: profErr } = await profQuery;
        if (profErr) throw profErr;
        allProfiles = Array.isArray(profData) ? profData : [];

        // Sinkronkan target terbaru ke currentUser
        const freshMe = allProfiles.find((p) => p.id === currentUser.id);
        if (freshMe) currentUser = freshMe;

        // 2. Muat data produk (RLS Supabase otomatis menyaring milik sendiri untuk Petugas)
        const { data: prodData, error: prodErr } = await supabaseClient
          .from(CONFIG.TABLE_NAME)
          .select(SELECT_PRODUCT_COLUMNS)
          .order("id", { ascending: true });
        if (prodErr) throw prodErr;
        products = Array.isArray(prodData) ? prodData : [];

        setConnectionStatus("online", "Terhubung");
      } else {
        const users = readLocalUsers().map(stripLocalPassword);
        const rows = readLocalRows().sort((a, b) => Number(a.id) - Number(b.id));

        const freshMe = users.find((u) => u.id === currentUser.id);
        if (freshMe) currentUser = freshMe;

        if (isAdmin()) {
          allProfiles = users;
          products = rows;
        } else {
          // Petugas HANYA melihat profil & data aktif miliknya sendiri
          allProfiles = freshMe ? [freshMe] : [currentUser];
          products = rows.filter(
            (r) => r.user_id === currentUser.id && !r.deleted_at
          );
        }
      }

      if (isAdmin()) {
        renderAdminOwnerSelect();
        renderAdminPanel();
      } else {
        renderPetugasProgress();
      }

      updateSuggestions();
      renderTable();
    } catch (err) {
      console.error("Gagal memuat data:", err);
      if (isSupabaseMode) {
        setConnectionStatus("error", "Koneksi Supabase Bermasalah");
      }
      showToast(
        "Gagal memuat data: " + (err.message || "Periksa koneksi/konfigurasi."),
        "error"
      );
    } finally {
      el.tableLoading.classList.add("hidden");
    }
  }

  async function insertProduct(cleaned, ownerUserId) {
    const targetUserId = isAdmin() && ownerUserId ? ownerUserId : currentUser.id;
    const payload = {
      ...cleaned,
      user_id: targetUserId,
    };

    if (isSupabaseMode && supabaseClient) {
      const { data, error } = await supabaseClient
        .from(CONFIG.TABLE_NAME)
        .insert([payload])
        .select(SELECT_PRODUCT_COLUMNS)
        .single();

      if (error) throw error;
      products.push(data);
      products.sort((a, b) => Number(a.id) - Number(b.id));
      return data;
    }

    const allRows = readLocalRows();
    const newRow = {
      id: getNextLocalId(allRows),
      ...payload,
      masa_simpan_hari: CSV.calculateShelfLifeDays(
        cleaned.waktu_produksi,
        cleaned.waktu_expired
      ),
      deleted_at: null,
      created_at: new Date().toISOString(),
    };
    allRows.push(newRow);
    allRows.sort((a, b) => Number(a.id) - Number(b.id));
    writeLocalRows(allRows);

    products.push(newRow);
    products.sort((a, b) => Number(a.id) - Number(b.id));
    return newRow;
  }

  async function updateProductRow(id, patch) {
    if (isSupabaseMode && supabaseClient) {
      const { data, error } = await supabaseClient
        .from(CONFIG.TABLE_NAME)
        .update(patch)
        .eq("id", id)
        .select(SELECT_PRODUCT_COLUMNS)
        .single();

      if (error) throw error;
      products = products.map((r) => (Number(r.id) === Number(id) ? data : r));
      return data;
    }

    const allRows = readLocalRows();
    let updated = null;
    const nextAll = allRows.map((row) => {
      if (Number(row.id) !== Number(id)) return row;
      // Pengamanan lokal: petugas hanya bisa mengubah miliknya sendiri
      if (!isAdmin() && row.user_id !== currentUser.id) return row;
      const merged = { ...row, ...patch };
      merged.masa_simpan_hari = CSV.calculateShelfLifeDays(
        merged.waktu_produksi,
        merged.waktu_expired
      );
      updated = merged;
      return merged;
    });
    writeLocalRows(nextAll);
    if (updated) {
      products = products.map((r) => (Number(r.id) === Number(id) ? updated : r));
    }
    return updated;
  }

  async function softDeleteProductRow(id) {
    const nowIso = new Date().toISOString();
    if (isSupabaseMode && supabaseClient) {
      // Penting: jangan panggil .select() karena policy SELECT petugas menyembunyikan baris dengan deleted_at != null
      const { error } = await supabaseClient
        .from(CONFIG.TABLE_NAME)
        .update({ deleted_at: nowIso })
        .eq("id", id);

      if (error) throw error;
      if (isAdmin()) {
        products = products.map((r) =>
          Number(r.id) === Number(id) ? { ...r, deleted_at: nowIso } : r
        );
      } else {
        products = products.filter((r) => Number(r.id) !== Number(id));
      }
      return;
    }

    const allRows = readLocalRows().map((row) => {
      if (Number(row.id) !== Number(id)) return row;
      if (!isAdmin() && row.user_id !== currentUser.id) return row;
      return { ...row, deleted_at: nowIso };
    });
    writeLocalRows(allRows);
    if (isAdmin()) {
      products = allRows;
    } else {
      products = allRows.filter(
        (r) => r.user_id === currentUser.id && !r.deleted_at
      );
    }
  }

  async function restoreProductRow(id) {
    if (!isAdmin()) return;
    if (isSupabaseMode && supabaseClient) {
      const { data, error } = await supabaseClient
        .from(CONFIG.TABLE_NAME)
        .update({ deleted_at: null })
        .eq("id", id)
        .select(SELECT_PRODUCT_COLUMNS)
        .single();
      if (error) throw error;
      products = products.map((r) => (Number(r.id) === Number(id) ? data : r));
      return;
    }

    const allRows = readLocalRows().map((row) =>
      Number(row.id) === Number(id) ? { ...row, deleted_at: null } : row
    );
    writeLocalRows(allRows);
    products = allRows;
  }

  async function hardDeleteProductRow(id) {
    if (!isAdmin()) return;
    if (isSupabaseMode && supabaseClient) {
      const { error } = await supabaseClient
        .from(CONFIG.TABLE_NAME)
        .delete()
        .eq("id", id);
      if (error) throw error;
      products = products.filter((r) => Number(r.id) !== Number(id));
      return;
    }

    const nextAll = readLocalRows().filter((r) => Number(r.id) !== Number(id));
    writeLocalRows(nextAll);
    products = nextAll;
  }

  async function saveTargetForAllUsers(newTarget) {
    if (!isAdmin()) return;
    if (isSupabaseMode && supabaseClient) {
      // Update semua profil di database
      const ids = allProfiles.map((p) => p.id);
      if (ids.length > 0) {
        const { error } = await supabaseClient
          .from(CONFIG.PROFILES_TABLE)
          .update({ target_produk: newTarget })
          .in("id", ids);
        if (error) throw error;
      }
      allProfiles = allProfiles.map((p) => ({ ...p, target_produk: newTarget }));
      currentUser.target_produk = newTarget;
      return;
    }

    const users = readLocalUsers().map((u) => ({ ...u, target_produk: newTarget }));
    writeLocalUsers(users);
    allProfiles = users.map(stripLocalPassword);
    currentUser.target_produk = newTarget;
  }

  function subscribeRealtime() {
    unsubscribeRealtime();
    if (!supabaseClient) return;

    const triggerReload = () => {
      clearTimeout(realtimeTimer);
      realtimeTimer = setTimeout(() => {
        if (editingSuhuId === null && currentUser) {
          loadAllData(true);
        }
      }, 250);
    };

    realtimeChannel = supabaseClient
      .channel("pendataan_realtime_sync")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: CONFIG.TABLE_NAME },
        triggerReload
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: CONFIG.PROFILES_TABLE },
        triggerReload
      )
      .subscribe();
  }

  function unsubscribeRealtime() {
    if (realtimeChannel && supabaseClient) {
      try {
        supabaseClient.removeChannel(realtimeChannel);
      } catch (_) {
        // Abaikan
      }
    }
    realtimeChannel = null;
  }

  /* =========================================================
     TAMPILAN PROGRESS PETUGAS & PANEL ADMIN
     ========================================================= */

  function getProfileName(userId) {
    const found = allProfiles.find((p) => String(p.id) === String(userId));
    return found ? found.nama : "User";
  }

  function renderPetugasProgress() {
    if (!currentUser || isAdmin()) return;
    const activeCount = products.filter((r) => !r.deleted_at).length;
    const target = currentUser.target_produk || CONFIG.DEFAULT_TARGET_PER_USER || 100;
    const pct = Math.min(100, Math.round((activeCount / target) * 100));

    el.petugasProgressText.textContent = `${activeCount} / ${target} produk`;
    el.petugasProgressPercent.textContent = `${pct}%`;
    el.petugasProgressBarFill.style.width = `${pct}%`;
    el.petugasProgressBarFill.classList.toggle("done", activeCount >= target);

    if (activeCount >= target) {
      el.petugasProgressNote.textContent =
        "Target tercapai! Data Anda sudah tercatat di rekap Admin.";
    } else {
      el.petugasProgressNote.textContent = `Kurang ${target - activeCount} produk lagi untuk mencapai target. Hanya Anda dan Admin yang dapat melihat data ini.`;
    }
  }

  function renderAdminOwnerSelect() {
    if (!isAdmin()) return;
    const prevValue = el.inputOwnerUserId.value;
    el.inputOwnerUserId.innerHTML = "";

    const ordered = [...allProfiles].sort((a, b) => {
      if (a.role !== b.role) return a.role === "admin" ? -1 : 1;
      return a.nama.localeCompare(b.nama, "id");
    });

    for (const prof of ordered) {
      const opt = document.createElement("option");
      opt.value = prof.id;
      opt.textContent =
        prof.role === "admin" ? `${prof.nama} (Admin)` : prof.nama;
      el.inputOwnerUserId.appendChild(opt);
    }

    if (prevValue && ordered.some((p) => p.id === prevValue)) {
      el.inputOwnerUserId.value = prevValue;
    } else if (
      selectedAdminUserId !== "all" &&
      ordered.some((p) => p.id === selectedAdminUserId)
    ) {
      el.inputOwnerUserId.value = selectedAdminUserId;
    } else if (currentUser) {
      el.inputOwnerUserId.value = currentUser.id;
    }
  }

  function renderAdminPanel() {
    if (!isAdmin()) return;

    const activeRows = products.filter((r) => !r.deleted_at);
    const trashRows = products.filter((r) => Boolean(r.deleted_at));
    const target = currentUser.target_produk || CONFIG.DEFAULT_TARGET_PER_USER || 100;
    el.adminTargetInput.value = String(target);

    const petugasList = allProfiles
      .filter((p) => p.role !== "admin")
      .sort((a, b) => a.nama.localeCompare(b.nama, "id"));
    const adminList = allProfiles.filter((p) => p.role === "admin");

    el.adminSummaryStats.textContent = `User terdaftar: ${petugasList.length} orang · Total produk aktif: ${activeRows.length} · Data terhapus: ${trashRows.length}`;
    el.btnViewTrash.textContent = `Data Terhapus (${trashRows.length})`;

    el.adminUserCards.innerHTML = "";

    // Kartu 1: Semua User
    const allCard = document.createElement("button");
    allCard.type = "button";
    allCard.className = `user-stat-card ${selectedAdminUserId === "all" ? "active" : ""}`;
    allCard.addEventListener("click", () => {
      selectedAdminUserId = "all";
      renderAdminPanel();
      renderTable();
    });

    const allTop = document.createElement("div");
    allTop.className = "user-stat-top";
    const allName = document.createElement("span");
    allName.className = "user-stat-name";
    allName.textContent = "Semua User";
    const allBadge = document.createElement("span");
    allBadge.className = "user-stat-badge";
    allBadge.textContent = `${activeRows.length} data`;
    allTop.appendChild(allName);
    allTop.appendChild(allBadge);

    const allMeta = document.createElement("div");
    allMeta.className = "user-stat-meta";
    allMeta.textContent = `Gabungan ${petugasList.length} user`;

    allCard.appendChild(allTop);
    allCard.appendChild(allMeta);
    el.adminUserCards.appendChild(allCard);

    // Kartu untuk setiap Petugas (yang baru daftar dengan 0 data pun langsung muncul!)
    const displayProfiles = [...petugasList];
    // Tampilkan Admin juga di kartu hanya jika Admin ikut menginput data
    for (const adm of adminList) {
      const admCount = activeRows.filter((r) => r.user_id === adm.id).length;
      if (admCount > 0) displayProfiles.push(adm);
    }

    for (const prof of displayProfiles) {
      const count = activeRows.filter((r) => r.user_id === prof.id).length;
      const pct = Math.min(100, Math.round((count / target) * 100));
      const isDone = count >= target;

      const card = document.createElement("button");
      card.type = "button";
      card.className = `user-stat-card ${
        selectedAdminUserId === prof.id ? "active" : ""
      }`;
      card.addEventListener("click", () => {
        selectedAdminUserId = prof.id;
        el.inputOwnerUserId.value = prof.id;
        renderAdminPanel();
        renderTable();
      });

      const top = document.createElement("div");
      top.className = "user-stat-top";
      const nameSpan = document.createElement("span");
      nameSpan.className = "user-stat-name";
      nameSpan.textContent =
        prof.role === "admin" ? `${prof.nama} (Admin)` : prof.nama;

      const badge = document.createElement("span");
      badge.className = `user-stat-badge ${isDone ? "done" : ""}`;
      badge.textContent = isDone ? "Selesai" : `${pct}%`;

      top.appendChild(nameSpan);
      top.appendChild(badge);

      const meta = document.createElement("div");
      meta.className = "user-stat-meta";
      meta.textContent = `${count} / ${target} produk`;

      const bar = document.createElement("div");
      bar.className = "user-mini-bar";
      const fill = document.createElement("div");
      fill.className = `user-mini-fill ${isDone ? "done" : ""}`;
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      card.appendChild(top);
      card.appendChild(meta);
      card.appendChild(bar);
      el.adminUserCards.appendChild(card);
    }
  }

  /* =========================================================
     VALIDASI FORM TAMBAH & EDIT (FAILSAFE)
     ========================================================= */

  function clearFieldErrors(prefix) {
    const map =
      prefix === "edit"
        ? [
            [el.editNama, el.editErrNama],
            [el.editJenis, el.editErrJenis],
            [el.editPabrik, el.editErrPabrik],
            [el.editSuhu, el.editErrSuhu],
            [el.editProduksi, el.editErrProduksi],
            [el.editExpired, el.editErrExpired],
          ]
        : [
            [el.inputNama, el.errNama],
            [el.inputJenis, el.errJenis],
            [el.inputPabrik, el.errPabrik],
            [el.inputSuhu, el.errSuhu],
            [el.inputProduksi, el.errProduksi],
            [el.inputExpired, el.errExpired],
          ];

    for (const [inputEl, errEl] of map) {
      inputEl.classList.remove("input-invalid");
      errEl.textContent = "";
    }
  }

  function applyFieldErrors(errors, prefix) {
    const map =
      prefix === "edit"
        ? {
            nama_produk: [el.editNama, el.editErrNama],
            jenis_produk: [el.editJenis, el.editErrJenis],
            pabrik_pt: [el.editPabrik, el.editErrPabrik],
            suhu: [el.editSuhu, el.editErrSuhu],
            waktu_produksi: [el.editProduksi, el.editErrProduksi],
            waktu_expired: [el.editExpired, el.editErrExpired],
          }
        : {
            nama_produk: [el.inputNama, el.errNama],
            jenis_produk: [el.inputJenis, el.errJenis],
            pabrik_pt: [el.inputPabrik, el.errPabrik],
            suhu: [el.inputSuhu, el.errSuhu],
            waktu_produksi: [el.inputProduksi, el.errProduksi],
            waktu_expired: [el.inputExpired, el.errExpired],
          };

    let firstInvalid = null;
    for (const [key, msg] of Object.entries(errors)) {
      if (map[key]) {
        const [inputEl, errEl] = map[key];
        inputEl.classList.add("input-invalid");
        errEl.textContent = msg;
        if (!firstInvalid) firstInvalid = inputEl;
      }
    }
    if (firstInvalid) firstInvalid.focus();
  }

  function setNoProduksiMode(prefix, enabled) {
    const isEdit = prefix === "edit";
    const active = Boolean(enabled);
    const inputEl = isEdit ? el.editProduksi : el.inputProduksi;
    const btnEl = isEdit ? el.btnNoProduksiEdit : el.btnNoProduksiAdd;
    const errEl = isEdit ? el.editErrProduksi : el.errProduksi;

    if (isEdit) {
      noProduksiEdit = active;
    } else {
      noProduksiAdd = active;
    }

    inputEl.disabled = active;
    inputEl.required = !active;
    if (active) {
      inputEl.value = "";
      inputEl.classList.remove("input-invalid");
      errEl.textContent = "";
    }

    btnEl.classList.toggle("active", active);
    btnEl.setAttribute("aria-pressed", String(active));
    btnEl.textContent = active ? "✓ Tidak ada (0)" : "Tidak ada (0)";

    if (isEdit) {
      updateEditPreview();
    } else {
      updateMainPreview();
    }
  }

  function renderShelfLifePreview(prodVal, expVal, targetEl, prodHintEl, expHintEl, isNoProd) {
    const parsedProd = isNoProd ? null : CSV.parseISODate(prodVal);
    const parsedExp = CSV.parseISODate(expVal);

    if (prodHintEl) {
      prodHintEl.textContent = isNoProd
        ? "Waktu Produksi otomatis diisi: 0 (klik tombol lagi untuk isi tanggal)"
        : parsedProd
          ? `Format di CSV: ${CSV.formatDateToDDMMYYYY(prodVal)}`
          : 'Format di CSV: DDMMYYYY (atau klik "Tidak ada (0)")';
    }

    if (expHintEl) {
      expHintEl.textContent = parsedExp
        ? `Format di CSV: ${CSV.formatDateToDDMMYYYY(expVal)}`
        : isNoProd
          ? "Wajib diisi"
          : "Harus sama atau setelah Waktu Produksi";
    }

    if (isNoProd) {
      if (!expVal) {
        targetEl.className = "shelf-preview shelf-neutral";
        targetEl.textContent =
          "Waktu Produksi: 0 (tidak diisi). Pilih Waktu Expired untuk melanjutkan.";
        return;
      }
      if (!parsedExp || parsedExp.iso === CSV.NO_PROD_DATE_SENTINEL) {
        targetEl.className = "shelf-preview shelf-error";
        targetEl.textContent = `Format Tanggal Expired belum valid (gunakan tahun ${CSV.MIN_YEAR}–${CSV.MAX_YEAR}).`;
        return;
      }
      targetEl.className = "shelf-preview shelf-ok";
      targetEl.textContent = `Waktu Produksi: 0 · Expired: ${CSV.formatDateToDDMMYYYY(expVal)} · Masa simpan: 0`;
      return;
    }

    if (!prodVal && !expVal) {
      targetEl.className = "shelf-preview shelf-neutral";
      targetEl.textContent =
        "Pilih Waktu Produksi & Waktu Expired untuk melihat masa simpan otomatis.";
      return;
    }

    if ((prodVal && !parsedProd) || (expVal && !parsedExp)) {
      targetEl.className = "shelf-preview shelf-error";
      targetEl.textContent = `Format tanggal belum valid (gunakan tahun ${CSV.MIN_YEAR}–${CSV.MAX_YEAR}).`;
      return;
    }

    if (!parsedProd || !parsedExp) {
      targetEl.className = "shelf-preview shelf-neutral";
      targetEl.textContent = "Lengkapi kedua tanggal untuk menghitung masa simpan.";
      return;
    }

    const days = CSV.calculateShelfLifeDays(prodVal, expVal);
    if (days < 0) {
      targetEl.className = "shelf-preview shelf-error";
      targetEl.textContent =
        "Tanggal tidak sesuai: Waktu Expired tidak boleh lebih awal dari Waktu Produksi.";
    } else if (days === 0) {
      targetEl.className = "shelf-preview shelf-warn";
      targetEl.textContent = `Masa simpan: 0 hari (${CSV.formatDateToDDMMYYYY(prodVal)} → ${CSV.formatDateToDDMMYYYY(expVal)}) — expired di hari yang sama.`;
    } else {
      targetEl.className = "shelf-preview shelf-ok";
      targetEl.textContent = `Masa simpan: ${days} hari (${CSV.formatDateToDDMMYYYY(prodVal)} → ${CSV.formatDateToDDMMYYYY(expVal)})`;
    }
  }

  function updateMainPreview() {
    el.inputExpired.min =
      !noProduksiAdd && CSV.parseISODate(el.inputProduksi.value)
        ? el.inputProduksi.value
        : "1950-01-02";
    renderShelfLifePreview(
      el.inputProduksi.value,
      el.inputExpired.value,
      el.shelfLifePreview,
      el.produksiPreview,
      el.expiredPreview,
      noProduksiAdd
    );
  }

  function updateEditPreview() {
    el.editExpired.min =
      !noProduksiEdit && CSV.parseISODate(el.editProduksi.value)
        ? el.editProduksi.value
        : "1950-01-02";
    renderShelfLifePreview(
      el.editProduksi.value,
      el.editExpired.value,
      el.editShelfLifePreview,
      null,
      null,
      noProduksiEdit
    );
  }

  function hasDuplicateEntry(cleaned, ownerUserId, ignoreId) {
    return products.some((row) => {
      if (row.deleted_at) return false;
      if (row.user_id !== ownerUserId) return false;
      if (ignoreId !== undefined && Number(row.id) === Number(ignoreId)) return false;
      return (
        String(row.nama_produk).toLowerCase() === cleaned.nama_produk.toLowerCase() &&
        String(row.pabrik_pt).toLowerCase() === cleaned.pabrik_pt.toLowerCase() &&
        row.waktu_produksi === cleaned.waktu_produksi &&
        row.waktu_expired === cleaned.waktu_expired
      );
    });
  }

  async function handleAddSubmit(event) {
    event.preventDefault();
    if (isSubmitting || !currentUser) return;

    clearFieldErrors("add");
    const result = CSV.validateProductInput({
      nama_produk: el.inputNama.value,
      jenis_produk: el.inputJenis.value,
      pabrik_pt: el.inputPabrik.value,
      suhu: el.inputSuhu.value,
      waktu_produksi: noProduksiAdd ? "0" : el.inputProduksi.value,
      waktu_expired: el.inputExpired.value,
      no_production_date: noProduksiAdd,
    });

    if (!noProduksiAdd && el.inputProduksi.validity && el.inputProduksi.validity.badInput) {
      result.valid = false;
      result.errors.waktu_produksi =
        "Tanggal Produksi tidak valid di kalender. Periksa kembali hari, bulan, dan tahunnya.";
    }
    if (el.inputExpired.validity && el.inputExpired.validity.badInput) {
      result.valid = false;
      result.errors.waktu_expired =
        "Tanggal Expired tidak valid di kalender. Periksa kembali hari, bulan, dan tahunnya.";
    }

    if (!result.valid) {
      applyFieldErrors(result.errors, "add");
      showToast("Periksa kembali isian yang ditandai merah.", "error");
      return;
    }

    const ownerId = isAdmin() ? el.inputOwnerUserId.value || currentUser.id : currentUser.id;
    if (hasDuplicateEntry(result.cleaned, ownerId)) {
      const ok = await askConfirm(
        "Data Serupa Sudah Ada",
        `Produk "${result.cleaned.nama_produk}" dari "${result.cleaned.pabrik_pt}" dengan tanggal yang sama sudah ada di daftar Anda. Tetap tambahkan?`,
        "Ya, Tetap Simpan",
        false
      );
      if (!ok) return;
    }

    isSubmitting = true;
    el.btnSubmitForm.disabled = true;
    el.btnSubmitForm.textContent = "Menyimpan...";

    try {
      const saved = await insertProduct(result.cleaned, ownerId);
      el.productForm.reset();
      clearFieldErrors("add");
      setNoProduksiMode("add", false);
      if (isAdmin()) {
        renderAdminPanel();
      } else {
        renderPetugasProgress();
      }
      updateSuggestions();
      renderTable();
      showToast(`Produk "${saved.nama_produk}" berhasil disimpan.`, "success");
      el.inputNama.focus();
    } catch (err) {
      console.error("Gagal menyimpan:", err);
      showToast("Gagal menyimpan data: " + (err.message || "Terjadi kesalahan."), "error");
    } finally {
      isSubmitting = false;
      el.btnSubmitForm.disabled = false;
      el.btnSubmitForm.textContent = "+ Simpan Data";
    }
  }

  /* =========================================================
     RENDER TABEL & EDIT SUHU CEPAT
     ========================================================= */

  function updateSuggestions() {
    const jenisSet = new Set();
    const pabrikSet = new Set();

    for (const row of products) {
      if (row.deleted_at) continue;
      if (row.jenis_produk) jenisSet.add(row.jenis_produk);
      if (row.pabrik_pt) pabrikSet.add(row.pabrik_pt);
    }

    el.jenisSuggestions.innerHTML = "";
    for (const val of jenisSet) {
      const opt = document.createElement("option");
      opt.value = val;
      el.jenisSuggestions.appendChild(opt);
    }

    el.pabrikSuggestions.innerHTML = "";
    for (const val of pabrikSet) {
      const opt = document.createElement("option");
      opt.value = val;
      el.pabrikSuggestions.appendChild(opt);
    }
  }

  function getVisibleProducts() {
    let base = products;

    if (isAdmin()) {
      base =
        adminViewMode === "trash"
          ? base.filter((r) => Boolean(r.deleted_at))
          : base.filter((r) => !r.deleted_at);

      if (selectedAdminUserId !== "all") {
        base = base.filter((r) => r.user_id === selectedAdminUserId);
      }
    } else {
      base = base.filter((r) => r.user_id === currentUser.id && !r.deleted_at);
    }

    const q = (el.searchInput.value || "").trim().toLowerCase();
    if (!q) return base;

    return base.filter((row) => {
      const wpCsv = CSV.formatDateToDDMMYYYY(row.waktu_produksi);
      const weCsv = CSV.formatDateToDDMMYYYY(row.waktu_expired);
      const ownerName = getProfileName(row.user_id).toLowerCase();
      return (
        String(row.id).includes(q) ||
        String(row.nama_produk || "").toLowerCase().includes(q) ||
        String(row.jenis_produk || "").toLowerCase().includes(q) ||
        String(row.pabrik_pt || "").toLowerCase().includes(q) ||
        String(row.suhu || "").toLowerCase().includes(q) ||
        (isAdmin() && ownerName.includes(q)) ||
        wpCsv.includes(q) ||
        weCsv.includes(q)
      );
    });
  }

  function renderTable() {
    const adminMode = isAdmin();
    const isTrashView = adminMode && adminViewMode === "trash";
    const visible = getVisibleProducts();

    // Update judul tabel sesuai konteks
    if (adminMode) {
      const scopeLabel =
        selectedAdminUserId === "all"
          ? "Semua User"
          : getProfileName(selectedAdminUserId);
      el.tableHeading.textContent = isTrashView
        ? `Data Terhapus — ${scopeLabel}`
        : `Daftar Produk — ${scopeLabel}`;
    } else {
      el.tableHeading.textContent = `Daftar Data Anda (${currentUser.nama})`;
    }

    el.totalCount.textContent = `${visible.length} data`;
    el.tableBody.innerHTML = "";

    if (visible.length === 0) {
      el.tableEmpty.classList.remove("hidden");
      if (isTrashView) {
        el.tableEmpty.textContent = "Tidak ada data terhapus.";
      } else if ((el.searchInput.value || "").trim()) {
        el.tableEmpty.textContent = "Tidak ada data yang cocok dengan pencarian.";
      } else if (adminMode && selectedAdminUserId !== "all") {
        el.tableEmpty.textContent = `${getProfileName(selectedAdminUserId)} belum menginput data produk.`;
      } else {
        el.tableEmpty.textContent =
          "Belum ada data produk. Silakan tambahkan data melalui form di atas.";
      }
      return;
    }

    el.tableEmpty.classList.add("hidden");

    const fragment = document.createDocumentFragment();
    visible.forEach((row, index) => {
      const tr = document.createElement("tr");
      if (isTrashView) tr.className = "row-trashed";

      // 1. Nomor urut / ID rapi (sesuai tampilan CSV)
      const tdId = document.createElement("td");
      tdId.className = "col-id";
      tdId.dataset.label = "ID";
      tdId.textContent = String(index + 1);
      tr.appendChild(tdId);

      // 2. Kolom User (khusus Admin)
      if (adminMode) {
        const tdOwner = document.createElement("td");
        tdOwner.dataset.label = "User";
        const tag = document.createElement("span");
        tag.className = "petugas-tag";
        tag.textContent = getProfileName(row.user_id);
        tdOwner.appendChild(tag);
        tr.appendChild(tdOwner);
      }

      // 3. Nama Produk
      const tdNama = document.createElement("td");
      tdNama.className = "col-nama";
      tdNama.dataset.label = "Nama Produk";
      tdNama.textContent = row.nama_produk;
      tr.appendChild(tdNama);

      // 4. Jenis Produk
      const tdJenis = document.createElement("td");
      tdJenis.dataset.label = "Jenis Produk";
      tdJenis.textContent = row.jenis_produk;
      tr.appendChild(tdJenis);

      // 5. Pabrik/PT
      const tdPabrik = document.createElement("td");
      tdPabrik.dataset.label = "Pabrik/PT";
      tdPabrik.textContent = row.pabrik_pt;
      tr.appendChild(tdPabrik);

      // 6. Suhu (bisa langsung diubah cepat jika bukan di tab Trash)
      const tdSuhu = document.createElement("td");
      tdSuhu.className = "col-suhu";
      tdSuhu.dataset.label = "Suhu";
      if (!isTrashView && editingSuhuId === Number(row.id)) {
        tdSuhu.appendChild(buildInlineSuhuEditor(row));
      } else {
        const wrap = document.createElement("div");
        wrap.className = "suhu-display";

        const chip = document.createElement("span");
        chip.className = "suhu-chip";
        chip.textContent = `${row.suhu} °C`;
        wrap.appendChild(chip);

        if (!isTrashView) {
          const btnQuickSuhu = document.createElement("button");
          btnQuickSuhu.type = "button";
          btnQuickSuhu.className = "suhu-edit-btn";
          btnQuickSuhu.textContent = "Ubah";
          btnQuickSuhu.title = "Ganti suhu produk ini";
          btnQuickSuhu.addEventListener("click", () => {
            editingSuhuId = Number(row.id);
            renderTable();
          });
          wrap.appendChild(btnQuickSuhu);
        }

        tdSuhu.appendChild(wrap);
      }
      tr.appendChild(tdSuhu);

      // 7. Waktu Produksi
      const noProdRow = CSV.isNoProductionDate(row.waktu_produksi);
      const tdProd = document.createElement("td");
      tdProd.className = "col-date";
      tdProd.dataset.label = "Waktu Produksi";
      const prodWrap = document.createElement("div");
      prodWrap.className = "date-stack";
      const prodMain = document.createElement("span");
      prodMain.className = "date-main";
      prodMain.textContent = noProdRow ? "0" : CSV.formatDateDisplay(row.waktu_produksi);
      const prodCsv = document.createElement("span");
      prodCsv.className = "date-csv";
      prodCsv.textContent = noProdRow
        ? "Tidak ada"
        : CSV.formatDateToDDMMYYYY(row.waktu_produksi);
      prodWrap.appendChild(prodMain);
      prodWrap.appendChild(prodCsv);
      tdProd.appendChild(prodWrap);
      tr.appendChild(tdProd);

      // 8. Waktu Expired
      const tdExp = document.createElement("td");
      tdExp.className = "col-date";
      tdExp.dataset.label = "Waktu Expired";
      const expWrap = document.createElement("div");
      expWrap.className = "date-stack";
      const expMain = document.createElement("span");
      expMain.className = "date-main";
      expMain.textContent = CSV.formatDateDisplay(row.waktu_expired);
      const expCsv = document.createElement("span");
      expCsv.className = "date-csv";
      expCsv.textContent = CSV.formatDateToDDMMYYYY(row.waktu_expired);
      expWrap.appendChild(expMain);
      expWrap.appendChild(expCsv);
      tdExp.appendChild(expWrap);
      tr.appendChild(tdExp);

      // 9. Masa Simpan
      const tdDays = document.createElement("td");
      tdDays.className = "col-days";
      tdDays.dataset.label = "Masa Simpan";
      if (noProdRow) {
        tdDays.textContent = "0";
      } else {
        const days =
          typeof row.masa_simpan_hari === "number"
            ? row.masa_simpan_hari
            : CSV.calculateShelfLifeDays(row.waktu_produksi, row.waktu_expired);
        tdDays.textContent = days !== null ? `${days} hari` : "-";
      }
      tr.appendChild(tdDays);

      // 10. Aksi
      const tdActions = document.createElement("td");
      tdActions.className = "col-actions";
      tdActions.dataset.label = "Aksi";
      const actionWrap = document.createElement("div");
      actionWrap.className = "row-actions";

      if (isTrashView) {
        const btnRestore = document.createElement("button");
        btnRestore.type = "button";
        btnRestore.className = "btn btn-primary btn-xs";
        btnRestore.textContent = "Pulihkan";
        btnRestore.addEventListener("click", () => handleRestore(row));

        const btnHardDelete = document.createElement("button");
        btnHardDelete.type = "button";
        btnHardDelete.className = "btn btn-danger-ghost btn-xs";
        btnHardDelete.textContent = "Hapus Permanen";
        btnHardDelete.addEventListener("click", () => handleHardDelete(row));

        actionWrap.appendChild(btnRestore);
        actionWrap.appendChild(btnHardDelete);
      } else {
        const btnEdit = document.createElement("button");
        btnEdit.type = "button";
        btnEdit.className = "btn btn-secondary btn-xs";
        btnEdit.textContent = "Edit";
        btnEdit.addEventListener("click", () => openEditModal(row));

        const btnDelete = document.createElement("button");
        btnDelete.type = "button";
        btnDelete.className = "btn btn-danger-ghost btn-xs";
        btnDelete.textContent = "Hapus";
        btnDelete.addEventListener("click", () => handleSoftDelete(row));

        actionWrap.appendChild(btnEdit);
        actionWrap.appendChild(btnDelete);
      }

      tdActions.appendChild(actionWrap);
      tr.appendChild(tdActions);
      fragment.appendChild(tr);
    });

    el.tableBody.appendChild(fragment);

    if (editingSuhuId !== null) {
      const activeInput = el.tableBody.querySelector(".suhu-inline-input");
      if (activeInput) {
        activeInput.focus();
        activeInput.select();
      }
    }
  }

  function toggleMinusOnInput(inputEl) {
    if (!inputEl) return;
    const raw = inputEl.value.trim().replace(/^[\u2212\u2012\u2013\u2014\uFE63\uFF0D]/, "-");
    if (!raw) {
      inputEl.value = "-";
    } else if (raw.startsWith("-")) {
      inputEl.value = raw.slice(1);
    } else {
      inputEl.value = "-" + raw.replace(/^\+/, "");
    }
    inputEl.focus();
    const len = inputEl.value.length;
    try {
      inputEl.setSelectionRange(len, len);
    } catch (_) {
      // Abaikan jika browser tidak mendukung setSelectionRange
    }
  }

  function buildInlineSuhuEditor(row) {
    const form = document.createElement("form");
    form.className = "suhu-inline-form";

    const btnMinus = document.createElement("button");
    btnMinus.type = "button";
    btnMinus.className = "btn btn-secondary btn-xs";
    btnMinus.textContent = "±";
    btnMinus.title = "Tambah atau hapus tanda minus (-)";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "suhu-inline-input";
    input.value = row.suhu;
    input.maxLength = 20;
    input.setAttribute("aria-label", `Suhu baru untuk ${row.nama_produk}`);

    btnMinus.addEventListener("click", () => toggleMinusOnInput(input));

    const btnSave = document.createElement("button");
    btnSave.type = "submit";
    btnSave.className = "btn btn-primary btn-xs";
    btnSave.textContent = "Simpan";

    const btnCancel = document.createElement("button");
    btnCancel.type = "button";
    btnCancel.className = "btn btn-secondary btn-xs";
    btnCancel.textContent = "Batal";
    btnCancel.addEventListener("click", () => {
      editingSuhuId = null;
      renderTable();
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        editingSuhuId = null;
        renderTable();
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const check = CSV.validateTemperature(input.value);
      if (!check.valid) {
        showToast(check.error, "error");
        input.focus();
        return;
      }

      btnSave.disabled = true;
      btnCancel.disabled = true;
      try {
        await updateProductRow(row.id, { suhu: check.normalized });
        editingSuhuId = null;
        renderTable();
        showToast(
          `Suhu "${row.nama_produk}" diubah menjadi ${check.normalized} °C.`,
          "success"
        );
      } catch (err) {
        console.error("Gagal ubah suhu:", err);
        showToast("Gagal mengubah suhu: " + (err.message || "Terjadi kesalahan."), "error");
        btnSave.disabled = false;
        btnCancel.disabled = false;
      }
    });

    form.appendChild(btnMinus);
    form.appendChild(input);
    form.appendChild(btnSave);
    form.appendChild(btnCancel);
    return form;
  }

  /* =========================================================
     MODAL EDIT LENGKAP, SOFT DELETE, PULIHKAN & HAPUS PERMANEN
     ========================================================= */

  function openEditModal(row) {
    editingSuhuId = null;
    clearFieldErrors("edit");
    el.editId.value = String(row.id);
    el.editModalIdLabel.textContent = isAdmin()
      ? `${getProfileName(row.user_id)}`
      : "Data Anda";
    el.editNama.value = row.nama_produk;
    el.editJenis.value = row.jenis_produk;
    el.editPabrik.value = row.pabrik_pt;
    el.editSuhu.value = row.suhu;
    el.editExpired.value = row.waktu_expired;
    if (CSV.isNoProductionDate(row.waktu_produksi)) {
      el.editProduksi.value = "";
      setNoProduksiMode("edit", true);
    } else {
      el.editProduksi.value = row.waktu_produksi;
      setNoProduksiMode("edit", false);
    }
    el.editModal.classList.remove("hidden");
    el.editSuhu.focus();
  }

  function closeEditModal() {
    el.editModal.classList.add("hidden");
  }

  async function handleEditSubmit(event) {
    event.preventDefault();
    clearFieldErrors("edit");

    const id = Number(el.editId.value);
    const result = CSV.validateProductInput({
      nama_produk: el.editNama.value,
      jenis_produk: el.editJenis.value,
      pabrik_pt: el.editPabrik.value,
      suhu: el.editSuhu.value,
      waktu_produksi: noProduksiEdit ? "0" : el.editProduksi.value,
      waktu_expired: el.editExpired.value,
      no_production_date: noProduksiEdit,
    });

    if (!noProduksiEdit && el.editProduksi.validity && el.editProduksi.validity.badInput) {
      result.valid = false;
      result.errors.waktu_produksi =
        "Tanggal Produksi tidak valid di kalender. Periksa kembali hari, bulan, dan tahunnya.";
    }
    if (el.editExpired.validity && el.editExpired.validity.badInput) {
      result.valid = false;
      result.errors.waktu_expired =
        "Tanggal Expired tidak valid di kalender. Periksa kembali hari, bulan, dan tahunnya.";
    }

    if (!result.valid) {
      applyFieldErrors(result.errors, "edit");
      showToast("Periksa kembali data yang diedit.", "error");
      return;
    }

    el.btnSaveEdit.disabled = true;
    el.btnSaveEdit.textContent = "Menyimpan...";

    try {
      await updateProductRow(id, result.cleaned);
      closeEditModal();
      updateSuggestions();
      renderTable();
      showToast("Perubahan data produk berhasil disimpan.", "success");
    } catch (err) {
      console.error("Gagal memperbarui data:", err);
      showToast("Gagal memperbarui data: " + (err.message || "Terjadi kesalahan."), "error");
    } finally {
      el.btnSaveEdit.disabled = false;
      el.btnSaveEdit.textContent = "Simpan Perubahan";
    }
  }

  async function handleSoftDelete(row) {
    const confirmed = await askConfirm(
      "Hapus Data Produk?",
      `Anda yakin ingin menghapus "${row.nama_produk}"?`,
      "Ya, Hapus",
      true
    );
    if (!confirmed) return;

    try {
      await softDeleteProductRow(row.id);
      if (editingSuhuId === Number(row.id)) editingSuhuId = null;
      if (isAdmin()) {
        renderAdminPanel();
      } else {
        renderPetugasProgress();
      }
      updateSuggestions();
      renderTable();
      showToast(`Produk "${row.nama_produk}" telah dihapus.`, "success");
    } catch (err) {
      console.error("Gagal menghapus:", err);
      showToast("Gagal menghapus data: " + (err.message || "Terjadi kesalahan."), "error");
    }
  }

  async function handleRestore(row) {
    if (!isAdmin()) return;
    try {
      await restoreProductRow(row.id);
      renderAdminPanel();
      updateSuggestions();
      renderTable();
      showToast(`Produk "${row.nama_produk}" berhasil dipulihkan.`, "success");
    } catch (err) {
      console.error("Gagal memulihkan:", err);
      showToast("Gagal memulihkan data: " + (err.message || "Terjadi kesalahan."), "error");
    }
  }

  async function handleHardDelete(row) {
    if (!isAdmin()) return;
    const confirmed = await askConfirm(
      "Hapus Permanen?",
      `Hapus "${row.nama_produk}" secara permanen dari database? Tindakan ini tidak bisa dibatalkan.`,
      "Hapus Permanen",
      true
    );
    if (!confirmed) return;

    try {
      await hardDeleteProductRow(row.id);
      renderAdminPanel();
      renderTable();
      showToast(`Produk "${row.nama_produk}" dihapus permanen.`, "success");
    } catch (err) {
      console.error("Gagal hapus permanen:", err);
      showToast("Gagal menghapus permanen: " + (err.message || "Terjadi kesalahan."), "error");
    }
  }

  /* =========================================================
     DOWNLOAD CSV GABUNGAN PER USER (KHUSUS ADMIN)
     ========================================================= */

  async function handleDownloadCsv() {
    if (!isAdmin()) {
      showToast("Hanya Admin yang dapat mengunduh rekap CSV.", "error");
      return;
    }

    el.btnDownloadCsv.disabled = true;
    try {
      if (isSupabaseMode && supabaseClient) {
        await loadAllData(true);
      }

      const activeRows = products.filter((r) => !r.deleted_at);
      if (activeRows.length === 0) {
        showToast("Belum ada data produk aktif untuk diunduh.", "warning");
        return;
      }

      CSV.downloadGroupedCsvFile(
        activeRows,
        allProfiles,
        CONFIG.CSV_FILENAME || "Data Produk.csv"
      );

      const userCount = new Set(activeRows.map((r) => String(r.user_id))).size;
      showToast(
        `Berhasil mengunduh ${CONFIG.CSV_FILENAME} (${activeRows.length} produk dari ${userCount} user).`,
        "success"
      );
    } catch (err) {
      console.error("Gagal ekspor CSV:", err);
      showToast("Gagal mengunduh CSV: " + (err.message || "Terjadi kesalahan."), "error");
    } finally {
      el.btnDownloadCsv.disabled = false;
    }
  }

  async function handleSaveTarget() {
    if (!isAdmin()) return;
    const val = Number(el.adminTargetInput.value);
    if (!Number.isInteger(val) || val < 1 || val > 100000) {
      showToast("Target harus berupa angka antara 1 sampai 100000.", "error");
      el.adminTargetInput.focus();
      return;
    }

    el.btnSaveTarget.disabled = true;
    try {
      await saveTargetForAllUsers(val);
      renderAdminPanel();
      showToast(`Target per user diubah menjadi ${val} produk.`, "success");
    } catch (err) {
      console.error("Gagal mengubah target:", err);
      showToast("Gagal menyimpan target: " + (err.message || "Terjadi kesalahan."), "error");
    } finally {
      el.btnSaveTarget.disabled = false;
    }
  }

  /* =========================================================
     EVENT LISTENERS & STARTUP
     ========================================================= */

  function bindEvents() {
    // Auth Events
    el.tabLoginBtn.addEventListener("click", () => switchAuthTab("login"));
    el.tabRegisterBtn.addEventListener("click", () => switchAuthTab("register"));
    el.loginForm.addEventListener("submit", handleLoginSubmit);
    el.registerForm.addEventListener("submit", handleRegisterSubmit);
    el.btnLogout.addEventListener("click", handleLogout);

    // CSV
    el.btnDownloadCsv.addEventListener("click", handleDownloadCsv);

    // Admin Controls
    el.btnSaveTarget.addEventListener("click", handleSaveTarget);
    el.btnViewActive.addEventListener("click", () => {
      adminViewMode = "active";
      el.btnViewActive.classList.add("active");
      el.btnViewTrash.classList.remove("active");
      renderTable();
    });
    el.btnViewTrash.addEventListener("click", () => {
      adminViewMode = "trash";
      el.btnViewTrash.classList.add("active");
      el.btnViewActive.classList.remove("active");
      editingSuhuId = null;
      renderTable();
    });

    // Form Tambah Produk
    el.btnToggleMinusAdd.addEventListener("click", () => toggleMinusOnInput(el.inputSuhu));
    el.btnToggleMinusEdit.addEventListener("click", () => toggleMinusOnInput(el.editSuhu));
    el.btnNoProduksiAdd.addEventListener("click", () =>
      setNoProduksiMode("add", !noProduksiAdd)
    );
    el.btnNoProduksiEdit.addEventListener("click", () =>
      setNoProduksiMode("edit", !noProduksiEdit)
    );
    el.productForm.addEventListener("submit", handleAddSubmit);
    el.btnResetForm.addEventListener("click", () => {
      el.productForm.reset();
      clearFieldErrors("add");
      setNoProduksiMode("add", false);
      el.inputNama.focus();
    });

    el.inputProduksi.addEventListener("input", updateMainPreview);
    el.inputProduksi.addEventListener("change", updateMainPreview);
    el.inputExpired.addEventListener("input", updateMainPreview);
    el.inputExpired.addEventListener("change", updateMainPreview);
    el.editProduksi.addEventListener("input", updateEditPreview);
    el.editProduksi.addEventListener("change", updateEditPreview);
    el.editExpired.addEventListener("input", updateEditPreview);
    el.editExpired.addEventListener("change", updateEditPreview);

    // Tabel & Pencarian
    el.searchInput.addEventListener("input", renderTable);
    el.btnRefresh.addEventListener("click", () => loadAllData(false));

    // Modal Edit
    el.editForm.addEventListener("submit", handleEditSubmit);
    el.btnCloseEdit.addEventListener("click", closeEditModal);
    el.btnCancelEdit.addEventListener("click", closeEditModal);
    el.editModal.addEventListener("click", (e) => {
      if (e.target === el.editModal) closeEditModal();
    });

    // Modal Konfirmasi
    el.btnCancelConfirm.addEventListener("click", () => closeConfirm(false));
    el.btnAcceptConfirm.addEventListener("click", () => closeConfirm(true));
    el.confirmModal.addEventListener("click", (e) => {
      if (e.target === el.confirmModal) closeConfirm(false);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!el.confirmModal.classList.contains("hidden")) {
          closeConfirm(false);
        } else if (!el.editModal.classList.contains("hidden")) {
          closeEditModal();
        }
      }
    });
  }

  function start() {
    bindEvents();
    initBackend();
    restoreSession();
  }

  start();
})();
