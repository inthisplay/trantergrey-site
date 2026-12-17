# Video sizing and ratio-group rules

Every branded/unbranded watch page, collection preview and modal uses the shared
`SoloVideoPlayer`. Public branded and unbranded watch presentations share a
1600px maximum width
and `min(50rem,80dvh)` canvas height, including pages with client logos. This
intentionally replaces the former unbranded-only 1180px/60svh limits to match the
public layout. Compact and modal caps remain specific to their available canvas.
Solo views fit the source aspect ratio to BOTH measured canvas dimensions. Never let page copy, buttons,
logos, or theme changes narrow that measurement or stretch/crop the video.

## Page layout contract

The branded public watch page is the layout reference for unbranded watch pages.
These rules apply to solo videos, all ratio groups, and collection pages/previews:

- **Actions:** Copy URL and Download (Download all for collections) belong at the
  top-right of the page, in the shared `WatchHeaderLayout` through
  `WatchHeaderActions`. They are independent of the visible player width and
  must not move when switching ratios. On unbranded pages the action header is
  positioned outside normal flow: it must add no header row or shift the
  centered client logo. Pages with no usable client logo reserve clearance below
  the floating buttons: 90px shell top padding on desktop and 84px on phones,
  preserving a gap before the player/ratio selector. This requested exception
  moves the logo-less composition down without changing media dimensions.
  Keep the
  header background transparent and its unused area click-through. The earlier request to constrain buttons
  to the video edges was superseded by this header placement.
- **Unbranded theme:** Always white, including when the browser/system prefers
  dark mode. Use dark page text, buttons and menus, and a centered client logo
  when available. Hide TranterGrey branding, homepage navigation and the branded
  footer. Do not apply the white theme to branded pages. Player overlays retain
  the contrast needed over video.
- **Ratio selector:** Center the label and controls above the media using the
  public page's shared spacing and click targets. Do not restore the smaller,
  left-aligned unbranded selector.
- **Titles:** Unbranded titles, descriptions and collection links align with the
  measured visible video/composition edges. This alignment changes surrounding
  copy only; never use that narrower width to measure the player canvas.
  All branded/unbranded video watch pages show a small muted date directly
  below the title, within the same title block. Use the client eyebrow's DM Mono
  face, 11px size, .08em letter spacing and uppercase, without an “Uploaded” label.
  Dates prefer the original Vimeo creation time from an exact saved import or
  embedded Vimeo ID, falling back to Mux asset creation time. Display in
  America/New_York; groups use the earliest valid public original date, or the
  earliest public Mux upload when no original date is available. Missing dates
  are omitted. This adds copy below the title only, without
  shifting the title, logo, selector or player or changing fitted media dimensions.
  A completed replacement instead shows its recorded replacement date with an
  asterisk. Hover, focus or tap reveals the first retained public version's
  original date (Vimeo, otherwise Mux). The tooltip is positioned outside normal
  flow, stays within the phone viewport and does not change player geometry.
- **Canvas parity:** Branding and client logos must not introduce different
  player width/height caps. Match the public canvas on the same viewport, while
  retaining the independent compact/modal limits.
- **Shadows:** Use soft video shadows on unbranded pages. All video shadows must
  paint without rectangular clipping in solo views, every ratio group and modal
  previews, on both themes. The shared media region, preview wrapper and modal
  body allow visible overflow; the inner video surface contains video content.
  Do not solve shadow clipping by stretching media or changing fitted geometry.

## Validation before release

Marketing gallery modals frame only the video. Their title and square, unframed
Close control sit above it directly on the backdrop; the outer shell has no
border, fill or padding. Fit the media frame to the source's intrinsic ratio
once metadata loads, using 16:9 while it is unknown. Preserve the 1400px width
and 900px/viewport-height modal caps, accounting for the measured toolbar height
and its 12px gap. The player fills the frame with no added padding. Collection
and admin ratio-preview dialogs retain their separate layout. Check desktop,
phone and short landscape sizes, metadata load and resize, and dismissal by
Close, Escape and the backdrop. This is a presentation-only change.

All shared single-video players, including marketing/case-study pages,
branded/unbranded watch pages, collection previews, showcases and admin
previews, use the split initial play control: pixel Play
and Scale icons above “Play video” and “Fullscreen,” separated by a vertical
line. Desktop uses a centered 272×112px control; at viewport widths ≤620px,
the two buttons each cover half the thumbnail. Fullscreen starts playback
and requests fullscreen in the same user gesture, retaining the native iOS
video fallback. If fullscreen is unavailable, playback can continue inline.
Initial controls have square corners and disappear after playback starts;
the existing playback controls then take over, with a square transport button.
The Mux library quick-action preview uses the same controls. Modal chrome styles
must target the direct Close button (`.mux-player-modal-panel > .mux-player-modal-close`),
never every nested button: the former blanket grid placement stacked Play video
and Fullscreen in the same cell. `scripts/test-video-start-controls.mjs` exercises
the real admin/PWA quick-action path in both themes at desktop, phone and short
landscape sizes, checking separate hit areas and unchanged video dimensions.
The PWA solo-preview panel permits visible overflow so its Close button above
the frame and the video shadow remain visible; clipping stays on the inner player.
Single-video players wait for the viewer's choice instead of autoplaying. This overlay must never alter fitted video dimensions or page
coordinates. Ratio-group projects retain their existing controls even when
one ratio is selected or previewed. This is presentation-only; no API/MCP changes.

Check desktop, phone and short landscape viewports, with/without a client logo,
on initial load, resize and All/individual-ratio switching. Compare branded and
unbranded media dimensions at the same viewport for solo and all four groups.
Check header buttons and download menus stay accessible, titles remain aligned,
shadows have no hard clipping boundary, and there is no horizontal page overflow.
Compare logo, selector, player and title page coordinates before/after toolbar
changes; moving page actions must not shift those elements. Include collection
downloads and modal previews when shared wrappers change.

Run `node scripts/test-ratio-group-layout.mjs` and
`npm run check:cloudflare-release`. The geometry tests protect ratios and fit;
browser checks are still required for headers, copy alignment and shadow paint.
Presentation-only changes do not require API/MCP endpoints or a Worker deployment.

## Mobile PWA archive preview

The Vimeo archive lookup is a separate, authenticated Drive-file preview, using
its existing native video controls and buffering indicator rather than a Mux
playback ID. Only the PWA library opts into its compact mobile dock, at widths
of 760px or less, or short landscape viewports up to 980px wide and 500px
high. The selected title, Close control, contained video and details
toggle stay sticky at the top of the archive dialog while results scroll.
The video canvas is capped at `min(20dvh,128px)` high and uses `object-fit:contain`
so landscape, square and portrait sources are never cropped or stretched.
Details/import controls expand separately, and changing layout never mounts a
second player. Desktop archive and website/admin archive layouts keep their
existing preview sizing; public watch and ratio-group layouts are unaffected.
Check narrow phones, short landscape, selection after scrolling, changing clips,
details expansion, closing, and resizing across 760px before release. This is a
presentation-only change; the archive API and MCP capabilities are unchanged.

## Original local test pages

The originals are in `/Users/tsjackson/Documents/ChatGPT/General Chat/`.
Unmodified reference copies are kept here for future work:

| Group | Ratios | Original file | Reference copy |
| --- | --- | --- | --- |
| A | 16:9 + 1:1 + 9:16 | `index.html` | [Three ratios](video-layout-references/three-ratios.html) |
| B | 16:9 + 1:1 | `two-blocks.html` | [Landscape/square](video-layout-references/16x9-1x1.html) |
| C | 16:9 + 9:16 | `16x9-9x16.html` | [Landscape/portrait](video-layout-references/16x9-9x16.html) |
| D | 1:1 + 9:16 | `1x1-9x16.html` | [Square/portrait](video-layout-references/1x1-9x16.html) |

## Shared composition contract

`lib/ratio-group-layout.ts` owns the geometry. The HTML prototypes have no page
header, logo, selector or toolbar; their viewport fit is adapted to the measured
media canvas so production pages retain their height caps. Groups A/B/D use that
canvas aspect ratio for their shape-dependent transitions. Group C keeps the
prototype's stable **1100px viewport-width breakpoint**: resizing height alone
must never switch it between a row and a stack.

- **A:** Wide layout gives 48% width to landscape, 27% to square and 25% to
  portrait (excluding gaps), centering landscape/square beside portrait. At canvas
  ratio ≤1.405, landscape spans the top; square/portrait occupy the lower row at
  27:25 widths.
- **B:** Landscape/square sit side by side at equal height and 16:9 widths. At
  canvas ratio ≤4:3 they stack at equal width, landscape first.
- **C:** Above 1100px viewport width, landscape/portrait sit side by side at 2:1
  widths, vertically centered. At or below 1100px, landscape sits above centered
  portrait. Reserve 60% of usable canvas height for portrait and up to 40% for
  landscape, then scale the whole composition to fit width. Never give portrait
  only the leftover height after maximizing landscape.
- **D:** Square/portrait sit side by side at equal width, vertically centered.
  At canvas ratio ≤18:25 they stack at equal width, square first.

All source aspect ratios remain intact. Every tile must have positive dimensions,
fit inside the composition, and avoid overlap; the entire composition must fit
inside the measured media region. Only `.ratio-group-layout` receives group CSS.
Selecting one ratio returns to the solo containment rules.

Unbranded page titles and collection links align to the measured visible
video/composition width, without changing the canvas used to size media. Page
actions use the top-right header placement shared with the public page.
Narrow toolbars can show accessible icon controls and wrap outside the media
allocation, never consume extra video height.

Verify all four combinations, both sides of each breakpoint, both variant orders,
wide desktops, phones and short landscape windows, with/without logos, on resize
and after switching between All and individual ratios. Run
`node scripts/test-ratio-group-layout.mjs` plus the website release check.

The shared media region must allow shadows to paint outside its bounds in solo
and group views. Keep clipping on the inner video surface, not the parent canvas;
shadow fixes must not change measured media dimensions or ratio-group geometry.
