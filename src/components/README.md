# Components & design system

Three layers. Build down the stack; never reach past a layer.

## 1. Tokens — `src/constants/theme.ts`
The single source of truth. Never hardcode a color or font size in a screen.
- `COLORS` — incl. `brand` (ocean blue `#0E7C9D`) + `brandLight` for standout elements.
- `SPACING`, `RADIUS`, `FONT` (weights), `FONT_SIZE` (the type scale).

## 2. Primitives — `src/components/ui/`
Consume **only** tokens. No domain knowledge.
- `AppText` — typographic text. Use `<AppText variant="title|headline|body|subhead|caption|footnote|display">` instead of raw `fontSize`/`fontWeight`. Override with `color` / `weight` props (still pass tokens).
- `Avatar` — image + neutral placeholder, `size` prop.
- `Chip` — selectable pill (brand tint when selected).
- `Card` — bordered surface container.
- `ErrorState` — "couldn't load this" block with an optional retry. Render it instead of a
  screen's normal content when a read fails. It exists so a failure can't be mistaken for an
  empty state: falling back to placeholder content makes a backend error look like a UI bug.
- `SegmentedControl` — brand-accented segmented toggle.
- `Typewriter` — `useTypewriter(text, revealMs?)` + `<TypewriterText>`, the letter-by-letter
  reveal shared by onboarding's two pitch screens (`Intro`, `Purpose`). The hook owns the
  timing, the haptic-tick throttle (deliberately slower than the reveal — one impact per
  character coalesces into a buzz), reduced-motion/screen-reader handling, tap-to-skip and
  the CTA fade; the component owns the zero-opacity ghost layer that stops the paragraph
  reflowing as it types. Don't reimplement either half.
- `StepDots` — progress indicator for a multi-step flow (onboarding). `step` (1-based) and
  `total` are passed per screen; the onboarding flow's numbers live in
  `src/screens/auth/steps.ts` so adding a step can't leave six screens disagreeing.
- `ZoiMark` — the brand mark (SVG). `size`, plus `color` and `centerColor`, because the
  mark sits on three grounds: the cream background, a white card, and the dark Log
  button. `centerColor` should match whatever is behind it, so the hole at the centre
  reads as negative space instead of a dot.
- `TabIcon` — the custom bottom-tab icon set, one per route. Takes `focused` as well as
  `color`: in this icon language selection is marked by a small brand-coloured spark
  fading in, not only by tint. Don't reach for these outside the tab bar — they're drawn
  against a 28-unit box at a fixed stroke weight and won't scale gracefully.
- `SheetBackdrop` — scrim + edge anchor for anything inside a `<Modal transparent>`.
  `anchor="bottom"` (default) is a bottom sheet and avoids the keyboard; `anchor="right"`
  is a full-height side drawer. Pass `onPressScrim` for tap-to-dismiss and `tintOpacity`
  to fade the scrim in step with a panel's own animation.

## 3. Domain components — `src/components/`
Composed from primitives; know about app entities.
- `ExperienceCard` — feed card.
- `ExperienceRow` — compact ranked/list row (My List / Profile / Trip detail).
- `TripCard` — trips-strip card.
- `UserRow` — user list row with optional follow toggle (Find People / follow lists).
- `AccountDrawer` — the profile's right-edge account menu (edit / share / privacy /
  support / sign out). A `<Modal transparent>` over `SheetBackdrop anchor="right"` with an
  animated `translateX` panel — **not** `@react-navigation/drawer` (that needs
  react-native-reanimated, which isn't a dependency).
- `PhotoStrip` — a post's photos as a paged, swipeable strip. **Use this for any photo
  surface where the photo is the content** (feed card, detail carousel). It sizes its box
  to the photos' own aspect ratios — measured via `lib/imageSize` and clamped to 4:5…16:9 —
  and fits them with `contain`, so nothing is cropped. The fixed-height + default `cover`
  it replaced was quietly cutting a third off a 4:3 photo and most of a tall portrait.
  Thumbnails and cover art (`Avatar`, `TripCard`, `TripFeedCard`) deliberately still crop:
  filling a square is correct there.
- `PhotoTray` — the photos attached to a post while composing it (`AddExperienceScreen`).
  Tap a thumbnail to preview it in `PhotoViewer`, ✕ to remove, ↻ to rotate it a quarter
  turn (`lib/photoEdit`). Each action is its own target: the thumbnail used to be one
  Pressable wired to remove, with the ✕ painted on as decoration, so tapping a photo to
  look at it deleted it.
- `PhotoViewer` — full-screen photo viewer (swipe between a post's photos, pinch to zoom,
  pan while zoomed, tap or ✕ to close). Pass `onPressPhoto` on a `PhotoStrip` to open it.
  Like `AccountDrawer` it carries its own `GestureHandlerRootView` inside the `<Modal>` —
  a Modal is a separate native view hierarchy and the app-root one does not reach in, so
  without it the gestures are silently dead. Gestures are plain `Animated` +
  gesture-handler callbacks for the same reason the drawer is: no reanimated.

## Dark surfaces
`COLORS.photoBackdrop` / `photoControl` / `photoControlText` exist for `PhotoViewer` and
nothing else. A photo opened full-screen is the content rather than chrome, so it gets a
near-black ground; everywhere else stays cream.

## Brand color
`COLORS.brand` is used **selectively** — primary CTAs, active toggles, follow buttons,
bookmarks, key highlights. Keep warm neutrals everywhere else. `COLORS.brandLight`
tints selected chips / badges / active backgrounds.

## Adding a component
1. If it's text, use `AppText` — don't add `fontSize`.
2. Reach for an existing primitive before writing new style.
3. Colors come from `COLORS`. `npm run lint` enforces this (`react-native/no-color-literals`).
4. Keep `npm run typecheck` and `npm run lint` clean.
