// Step metadata for the onboarding flow (#109).
//
// The Auth stack has no step info of its own — AuthStackParamList carries none,
// and deriving a position from nav state breaks the moment a screen is entered
// from somewhere else — so each screen passes its own literal to <StepDots>.
// This is the one place the numbers live, so adding or removing a step can't
// leave seven screens disagreeing about the total.
//
// Intro deliberately has no step: it's the pitch, not a form, and showing "step
// 0 of 7" before anything has been asked makes the flow look longer than it is.
// Everything from `purpose` on is reached only by a brand-new registration; a
// returning user stops at `otp` and the root navigator swaps the stack.
export const ONBOARDING_STEPS = {
  phone: 1,
  otp: 2,
  purpose: 3,
  profile: 4,
  friends: 5,
  notifications: 6,
  invite: 7,
  total: 7,
} as const;
