import { config } from '../config.js';

export class EmailDeliveryError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.statusCode = statusCode;
  }
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendPasswordResetOtpEmail(params: {
  to: string;
  name: string;
  otp: string;
}): Promise<{ devLogged?: boolean }> {
  const { to, name, otp } = params;
  const formattedOtp = `${otp.slice(0, 3)} ${otp.slice(3)}`;

  // Local dev convenience when RESEND_API_KEY is not configured
  if (!config.resendApiKey) {
    if (!config.isProd) {
      console.log(
        `\n[Sumet Sound DEV EMAIL] Password Reset OTP -> ${to} (${name}): ${otp}\n`
      );
      return { devLogged: true };
    }
    throw new EmailDeliveryError(
      'Layanan email reset password belum dikonfigurasi di server. Hubungi Admin.',
      503
    );
  }

  const html = `
<!doctype html>
<html lang="id">
  <body style="margin:0;padding:24px;background-color:#F6F5F0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#161614;">
    <div style="max-width:460px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E3DC;border-radius:16px;padding:28px;">
      <div style="margin-bottom:20px;">
        <span style="display:inline-block;background:#E03A3E;color:#FFFFFF;font-weight:800;font-size:13px;padding:6px 10px;border-radius:8px;">Sumet Sound</span>
      </div>
      <h1 style="margin:0 0 8px;font-size:18px;font-weight:800;color:#161614;">Kode Reset Password</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.55;color:#6B6963;">
        Halo <strong style="color:#161614;">${escapeHtml(name)}</strong>, masukkan kode OTP berikut di halaman Sumet Sound untuk membuat password baru:
      </p>
      <div style="background:#F6F5F0;border:1px solid #E5E3DC;border-radius:12px;padding:18px;text-align:center;margin-bottom:20px;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:800;letter-spacing:6px;color:#161614;">${formattedOtp}</span>
      </div>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#6B6963;">
        Kode ini berlaku selama <strong>15 menit</strong> dan hanya bisa dipakai 1 kali. Abaikan email ini jika kamu tidak meminta reset password.
      </p>
    </div>
  </body>
</html>`.trim();

  const text = [
    `Halo ${name},`,
    '',
    `Kode OTP reset password Sumet Sound kamu: ${otp}`,
    '',
    'Kode berlaku selama 15 menit (hanya bisa dipakai 1 kali).',
    'Abaikan email ini jika kamu tidak meminta reset password.',
  ].join('\n');

  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.resendFrom,
        to: [to],
        subject: `${otp} — Kode Reset Password Sumet Sound`,
        html,
        text,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    console.error('[Email] Failed connecting to Resend:', err);
    throw new EmailDeliveryError(
      'Gagal menghubungi layanan email. Coba lagi beberapa saat lagi.',
      502
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error(`[Email] Resend API error (${res.status}):`, errText);
    throw new EmailDeliveryError(
      'Gagal mengirim email OTP. Pastikan domain pengirim sudah terverifikasi atau hubungi Admin.',
      502
    );
  }

  return {};
}
