# Web Pendataan Data Produk (Multi-User + Admin + Supabase)

Aplikasi web pendataan produk untuk tim (misal ~5 petugas + 1 Admin):
- **Petugas daftar sendiri** langsung di web (cukup **Nama** & **Password**).
- **Tidak saling melihat data:** petugas hanya bisa melihat, menambah, mengubah suhu/edit, dan menghapus data **miliknya sendiri**, serta **tidak bisa download CSV**.
- **Admin Full Feature:**
  - Langsung melihat daftar semua petugas yang mendaftar beserta jumlah input & progress target (default `100` produk/orang, bisa diubah).
  - Klik nama petugas untuk melihat produk apa saja yang sudah dia input.
  - Bisa edit/ubah suhu data siapa saja dan memulihkan data yang terhapus (*Soft Delete*).
  - **Download 1 file `Data Produk.csv`** berisi seluruh data semua petugas, dipisahkan per nama petugas:
    ```csv
    Andi
    ID,Nama Produk dan Merek,Jenis Produk,Pabrik/PT,Suhu,Waktu Produksi,Waktu Expired,Masa Simpan (Hari)
    1,Beng beng,Makanan,PT asdw,27,12022025,12122026,668
    2,Chitato Sapi Panggang,Makanan,PT Indofood,25,01032025,01032026,365

    Budi
    ID,Nama Produk dan Merek,Jenis Produk,Pabrik/PT,Suhu,Waktu Produksi,Waktu Expired,Masa Simpan (Hari)
    1,Teh Botol Sosro,Minuman,PT Sinar Sosro,4,10042025,10102025,183
    ```
    (UTF-8 tanpa BOM, koma `,`, tanggal `DDMMYYYY`, baris akhir `CRLF \r\n`).

---

## Cara Coba Lokal Sekarang (Tanpa Database)
Buka `index.html` atau `http://localhost:8080`:
- **Login Admin:** nama `admin` · password `admin`
- **Contoh Petugas:** nama `Andi` atau `Budi` · password `123456`
- Atau langsung klik tab **Daftar Petugas Baru**, buat nama baru, input produk, lalu keluar dan masuk sebagai `admin` untuk melihat namanya otomatis muncul di rekap Admin & mencoba tombol **Download CSV (Semua User)**.

---

## Langkah Menghubungkan ke Supabase (Online Multi-User)
1. Buat project gratis di [https://supabase.com](https://supabase.com).
2. Buka **SQL Editor** -> **New query** -> copy-paste seluruh isi `supabase/schema.sql` -> klik **Run**.
3. Buka **Authentication** -> **Providers** -> **Email** -> **MATIKAN `Confirm email`** -> klik **Save** (agar petugas bisa langsung masuk setelah daftar tanpa verifikasi email).
4. Buka **Project Settings** -> **API**, salin **Project URL** dan **anon / publishable key** ke `config.js`:
   ```js
   window.APP_CONFIG = {
     SUPABASE_URL: "https://xxxxxx.supabase.co",
     SUPABASE_ANON_KEY: "eyJhbGciOi...",
     TABLE_NAME: "data_produk",
     PROFILES_TABLE: "profiles",
     CSV_FILENAME: "Data Produk.csv",
     DEFAULT_TARGET_PER_USER: 100,
     AUTH_EMAIL_DOMAIN: "pendataanproduk.com",
   };
   ```
5. Buka website yang sudah terhubung ke Supabase, lalu **daftarkan akun Admin pertama kali** di tab **Daftar Petugas Baru** dengan:
   - **Nama:** `admin`
   - **Password:** minimal 6 karakter (aturan Supabase Auth, misal `admin123` atau password kuat pilihan Anda).
   - Trigger database di `schema.sql` otomatis menjadikan akun `admin` pertama ini sebagai **Admin**!
6. Setelah akun `admin` dibuat, bagikan link website ke 5 petugas untuk mendaftar pakai nama & password masing-masing.

---

## Cara Hosting Website (Gratis)
Drag & drop folder `web-data-produk` (yang `config.js`-nya sudah diisi) ke:
- **Netlify Drop** (`https://app.netlify.com/drop`), atau
- **Cloudflare Pages** (Direct Upload), atau
- **Vercel / GitHub Pages** (tanpa perlu `npm install` atau build command).
