// Step metadata for the onboarding flow (#109).
//
// The Auth stack has no step info of its own — AuthStackParamList carries none,
// and deriving a position from nav state breaks the moment a screen is entered
// from somewhere else — so each screen passes its own literal to <StepDots>.
// This is the one place the numbers live, so adding or removing a step can't
// leave six screens disagreeing about the total.
//
// Intro deliberately has no step: it's the pitch, not a form, and showing "step
// 0 of 5" before anything has been asked makes the flow look longer than it is.
export const ONBOARDING_STEPS = {
  phone: 1,
  otp: 2,
  profile: 3,
  friends: 4,
  notifications: 5,
  total: 5,
} as const;
