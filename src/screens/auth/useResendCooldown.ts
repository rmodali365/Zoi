import { useEffect, useState } from 'react';

// Resend cooldown (#92 item 9), shared by PhoneAuth and VerifyOtp. Every "Send
// code" tap is an SMS: free today only because prod still uses Supabase test
// OTPs, and a real per-message cost the moment Twilio is wired. The button used
// to be disabled only while the request was in flight, so holding it down sent a
// message per tap.
//
// This is a UX guard, not a security control: it lives in the client and a script
// never loads it. The server-side half is Supabase Auth's own SMS rate limits
// plus CAPTCHA (hCaptcha/Turnstile), which are dashboard settings and must be on
// before Twilio goes live.
export const RESEND_COOLDOWN_MS = 45_000;

type Cooldown = {
  // Whole seconds left, 0 once it has lapsed.
  secondsLeft: number;
  cooling: boolean;
  // The wall-clock instant it ends — passed to VerifyOtp so the countdown
  // continues on the next screen instead of restarting there.
  until: number;
  start: () => number;
};

// `initialUntil` lets a screen inherit a cooldown that started on a previous one.
export function useResendCooldown(initialUntil = 0): Cooldown {
  const [until, setUntil] = useState(initialUntil);
  const [now, setNow] = useState(() => Date.now());

  // Self-rescheduling tick that stops once the cooldown lapses, so there's no
  // interval running for the whole life of the screen.
  useEffect(() => {
    if (until <= now) return;
    const t = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(t);
  }, [until, now]);

  function start(): number {
    const next = Date.now() + RESEND_COOLDOWN_MS;
    setUntil(next);
    setNow(Date.now());
    return next;
  }

  const secondsLeft = Math.max(0, Math.ceil((until - now) / 1000));
  return { secondsLeft, cooling: secondsLeft > 0, until, start };
}
