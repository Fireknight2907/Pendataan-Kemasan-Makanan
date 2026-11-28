/**
 * Konfigurasi koneksi Supabase & pengaturan dasar Web Pendataan Produk.
 *
 * Cara menghubungkan ke Supabase:
 * 1. Jalankan isi file supabase/schema.sql di Supabase SQL Editor.
 * 2. Di Supabase Dashboard -> Authentication -> Providers -> Email:
 *    MATIKAN "Confirm email" supaya petugas bisa langsung login setelah daftar.
 * 3. Ambil Project URL dan anon/publishable key dari Project Settings -> API,
 *    lalu tempelkan di bawah ini.
 *
 * Jika SUPABASE_URL dan SUPABASE_ANON_KEY dibiarkan kosong (""),
 * aplikasi berjalan dalam Mode Preview Lokal (bisa langsung coba login
 * admin / admin atau daftar akun petugas baru di browser ini).
 */
window.APP_CONFIG = {
  SUPABASE_URL: "https://iecwxzzvclngzrsljwsq.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_96TivY56_qQ82JVyKMbs3A_zJoXx_Qw",
  TABLE_NAME: "data_produk",
  PROFILES_TABLE: "profiles",
  CSV_FILENAME: "Data Produk.csv",
  DEFAULT_TARGET_PER_USER: 100,
  AUTH_EMAIL_DOMAIN: "pendataanproduk.com",
};
