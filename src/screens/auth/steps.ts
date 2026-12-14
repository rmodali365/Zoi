// Step metadata for the REGISTRATION sequence (#109).
//
// PhoneAuth and VerifyOtp are deliberately absent, and show no dots at all.
// They're the entry point for everyone, and at that point the app genuinely
// does not know whether a registration is happening — only verifying the OTP
// reveals whether a profile row exists. Putting a five-step progress bar in
// front of a returning user who is two taps from the Feed told them the wrong
// thing; the count starts once there is a signup to count.
//
// Each screen passes its own literal to <StepDots> rather than deriving a
// position from nav state, which breaks the moment a screen is entered from
// somewhere else. This is the one place the numbers live, so adding or removing
// a step can't leave four screens disagreeing about the total.
export const ONBOARDING_STEPS = {
  intro: 1,
  profile: 2,
  friends: 3,
  notifications: 4,
  total: 4,
} as const;
