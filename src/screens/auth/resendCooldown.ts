import { useCallback, useEffect, useState } from 'react';

// Resend cooldown (#92 item 9). Every "Send code" tap is an SMS: free today only
// because prod still uses Supabase test OTPs, and a real per-message cost the
// moment Twilio is wired. The button used to be disabled only while the request
// was in flight, so holding it down sent a message per tap — and PhoneAuth stays
// mounted behind VerifyOtp, so going back and tapping again hits the same path.
//
// This is a UX guard, not a security control: it lives in the client and a script
// never loads it. The server-side half is Supabase Auth's own SMS rate limits
// plus CAPTCHA (hCaptcha/Turnstile), which are dashboard settings and must be on
// before Twilio goes live.
export const RESEND_COOLDOWN_MS = 45_000;

// Live countdown for a resend button. Shared by PhoneAuth and VerifyOtp, which
// both offer one — VerifyOtp seeds it from the send that navigated it there
// (`codeSentAt`), so arriving on the screen doesn't hand out a free extra SMS.
//
// The tick is a self-rescheduling setTimeout rather than a setInterval: it stops
// once the cooldown lapses, so there's no timer running for the whole life of the
// screen. `start()` moves the deadline and the clock together, because setting
// only the deadline would render one frame of the countdown against a stale
// `now` — a resend after a long idle would flash a minutes-long number.
export function useResendCooldown(seededUntil = 0): { secondsLeft: number; start: () => void } {
  const [until, setUntil] = useState(seededUntil);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (until <= now) return;
    const t = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(t);
  }, [until, now]);

  const start = useCallback(() => {
    const at = Date.now();
    setNow(at);
    setUntil(at + RESEND_COOLDOWN_MS);
  }, []);

  return { secondsLeft: Math.max(0, Math.ceil((until - now) / 1000)), start };
}
