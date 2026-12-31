# Sumet Sound — Office Jukebox

Web jukebox kantor untuk request lagu YouTube dan mendengarkan/menonton bersama secara tersinkronisasi real-time.

## Fitur Utama
- **Sinkronisasi Real-Time (Socket.IO + YouTube IFrame API)**: Saat Host/DJ klik Play, Pause, Skip, atau Seek, semua browser karyawan & layar TV kantor langsung sinkron di detik yang sama.
- **Kuota 2 Lagu per Sesi (Manual oleh Host)**: Host membuka sesi baru → setiap karyawan bisa input maksimal 2 lagu (bisa diubah per sesi) → cegah lagu duplikat → buka sesi baru untuk reset kuota.
- **Onboarding Praktis MS Teams / Outlook (Zero SMTP & Zero Izin IT)**:
  - Admin import daftar email karyawan (paste daftar email, upload CSV, atau copy-paste langsung format Outlook `Nama <email@kantor.com>; ...`).
  - Admin klik **Copy Link Teams** dan bagikan di grup MS Teams.
  - Karyawan buka link → tab **Aktivasi** → masukkan email kantor + Nickname + buat password sendiri.
- **Role Berjenjang**: `ADMIN` (kelola whitelist, Kode Kantor, & role), `HOST` (kontrol sesi, trigger pemutaran, kelola antrean), `MEMBER` (request lagu, chat, emoji reaction).
- **3 Mode Tampilan**: Normal View, **Mini Player** (compact floating player sambil kerja), dan **TV / Big Screen Mode (`/tv`)** lengkap dengan QR Code.

---

## Menjalankan Secara Lokal

1. Pastikan `.env` sudah ada (salin dari `.env.example` jika belum):
   ```bash
   cp .env.example .env
   ```
2. Install dependencies & jalankan mode development:
   ```bash
   npm install
   npm run dev
   ```
3. Buka browser di `http://localhost:3001` (untuk `npm start`) atau `http://localhost:5173` (untuk `npm run dev`).
   - Login Admin default (dari `.env`): `admin@sumetsound.local` / `ChangeMe123!`

---

## Deploy ke VPS dengan Domain Sendiri (Auto HTTPS)

1. Arahkan DNS **A Record** domain/subdomain kamu (misal `sumetsound.kantor.com`) ke IP publik VPS.
2. Upload/clone repository ini ke VPS, lalu buat file `.env`:
   ```bash
   cp .env.example .env
   nano .env
   ```
   Ubah bagian penting berikut:
   ```env
   NODE_ENV=production
   DOMAIN=sumetsound.kantor.com
   APP_URL=https://sumetsound.kantor.com
   JWT_SECRET=ganti-dengan-string-acak-minimal-32-karakter
   ADMIN_EMAIL=email-kamu@kantor.com
   ADMIN_NAME=Nama Kamu
   ADMIN_PASSWORD=PasswordAdminYangKuat!
   RESEND_API_KEY=re_xxxxxxxxx
   RESEND_FROM=Sumet Sound <noreply@domainkamu.com>
   GIPHY_API_KEY=isi_api_key_giphy_kamu
   ```
3. Jalankan dengan Docker Compose (pastikan port `80` dan `443` terbuka di firewall VPS):
   ```bash
   docker compose up -d --build
   ```
4. Caddy akan otomatis menerbitkan sertifikat SSL HTTPS Let's Encrypt. Buka `https://sumetsound.kantor.com`!

### Backup Database
Seluruh data tersimpan dalam 1 file SQLite di Docker volume `sumet_data` (`/app/data/sumetsound.db`). Untuk backup cepat:
```bash
docker cp sumet-sound-app:/app/data/sumetsound.db ./backup-sumetsound.db
```
