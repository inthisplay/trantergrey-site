export type PitchTemplate = {
  id: 'microsite' | 'slides' | 'timeline' | 'wiki';
  name: string;
  description: string;
  structure: string;
};

export const pitchTemplates: readonly PitchTemplate[] = [
  {
    id: 'microsite', name: 'Standard microsite',
    description: 'One flowing page with bold imagery and a clear story from introduction to next steps.',
    structure: `Use a single vertically scrolling page with a clear beginning, middle, and next step. Include an opening hero, a compact anchor navigation, image-led sections, and flexible text or concept grids. Keep the complete proposal visible in the reading flow; use optional expansions only for supporting detail. Vary section composition and spacing to create a deliberate narrative. Adapt headings and the number of sections to the new brief. Animate anchor jumps gently and keep the page usable on mobile.`,
  },
  {
    id: 'slides', name: 'Slide deck',
    description: 'An editorial presentation with varied slide layouts, directional transitions, and a slide chooser.',
    structure: `Use a browser-based slide deck, showing one focused slide at a time rather than a long scrolling page. Include a dedicated cover, an appropriate narrative sequence, previous/next buttons, a current-slide count, a slide overview chooser, and an optional full-screen presentation control with a graceful fallback. Support arrow keys, Home/End, and touch navigation without intercepting text entry or dialog interaction. Give each slide a direct hash link. Add a simple directional horizontal transition of about 300 milliseconds: forward navigation brings the next slide in from the right as the old slide exits left; backward navigation reverses that movement. Apply the same direction to overview jumps. Keep navigation controls stationary, clip motion inside the slide stage, make rapid repeated navigation settle correctly, and keep outgoing slides inaccessible during transitions. Honor prefers-reduced-motion with instant transitions; the first slide should appear without an entrance animation. Use a varied editorial slide system with oversized bold headlines, outlined display accents, strong image crops, and generous negative space. Mix purpose-built layouts: a typographic cover, visual agenda, full-bleed image feature, statement with a panoramic strip, reversed editorial split, multi-concept grid, asymmetric image collage, portrait/image gallery, modular mosaic, framed-image spread, process triptych, roadmap, outcomes statement, and closing. Choose compositions to suit the new content rather than rotating through text-left/image-right slides. Use the client’s supplied colors; the blue/black/white reference palette is only a preview. Keep body text readable and reserve very large or condensed display type for headlines. Do not copy the reference’s placeholder labels as real proposal content. Use actual supplied photography/illustration when available, with appropriate alt text. Split dense content across additional slides without silently condensing or omitting approved copy. Keep controls visible and text readable on smaller screens. Unload any embedded video when its dialog closes.`,
  },
  {
    id: 'timeline', name: 'Continuous timeline',
    description: 'An interactive horizontal landscape with neighboring ideas visible along a shared path.',
    structure: `Use one continuous horizontal landscape that the reader passes through. Keep neighboring text and images visible along a shared timeline path. Vary the main flow: at a few selected stops, show two to four smaller images together as a thumbnail strip, asymmetric gallery, or compact mosaic before the reader expands anything. Between image-led areas, include occasional oversized title-only moments with an eyebrow or subtitle and no image. Keep their approved copy available inline; use real section headings rather than add filler headings. Do not put all image variety inside expanded details. Do not make this a slide deck with a timeline underneath, and do not replace the whole viewport at each stop. Support free horizontal scrolling, mouse dragging, touch panning, arrow-key movement, and a compact clickable overview map. Clicking an image or point expands its full content inline and moves neighboring content aside; closing returns it to the landscape. Use generous gutters, a seamless background, and softly shaded inset groups instead of solid content-divider lines that compete with the timeline. Vertical overflow must stay inside an expanded text area, even when scrolling beyond its top or bottom; scrolling outside that area can move the landscape. Once an expanded point is fully offscreen, collapse it without moving the visible content: compensate for any width removed before the viewport. Preserve the full approved wording in expansions, keep close controls accessible, and provide a readable mobile layout.`,
  },
  {
    id: 'wiki', name: 'Continuous wiki',
    description: 'A complete reading page with persistent navigation that follows the section in view.',
    structure: `Use a polished wiki-style proposal with a persistent left sidebar and a spacious reading area. Put ALL proposal sections into one continuous vertical document, so readers discover the complete content simply by scrolling. Sidebar links must animate a smooth scroll to sections, not hide or replace content. Automatically highlight the section currently in view, update the breadcrumb, and show the current section's contents list on wide screens. Allow expandable sidebar groups for related topics. Include full-text search over actual proposal content rather than repeated navigation/footer text, direct hash links to sections and subsections, and a Copy section link action. Keep the sidebar accessible as a collapsible mobile menu. Use calm typography, comfortable line lengths, image-led moments, and subtle background groupings. At a few selected sections, put two to four images into the main reading flow as thumbnail galleries, asymmetric mosaics, or a small image strip, with accessible image enlargement when useful. Add occasional oversized title-only sections with an eyebrow or subtitle and no image to punctuate the flow, while keeping all approved body copy visible. Alternate these deliberately with regular sections rather than repeat an image under every heading. Do not require readers to click into separate pages to discover substantive content.`,
  },
];

export function pitchTemplatePrompt(template: PitchTemplate): string {
  return `Help me create a NEW proposal as a TG Pitch Page using the ${template.name} template.

TEMPLATE SCOPE — DESIGN AND STRUCTURE ONLY
This is a design, layout, navigation, and presentation-structure template. ALL project data and content will be NEW and supplied in my answers to your following questions. The preview uses fake filler content solely to demonstrate the format. Do not reuse its sample wording or treat it as a brief. Do not carry over any previous proposal's client names, copy, claims, metrics, imagery, videos, logos, brand colors, dates, URLs, record IDs, pricing, or calls to action. Never infer that a sample claim applies to my client. This template choice is my selected presentation format; retain it unless I ask to change it.

DESIGN REFERENCE
https://trantergrey.com/pitch-templates/${template.id}/
Open the reference to understand its layout and interactions. If it cannot be opened, use the complete structure specification below and disclose that limitation. The reference is not a page to edit or overwrite.

STRUCTURE AND BEHAVIOR
${template.structure}

START BY COLLECTING THE NEW BRIEF
First ask for the new proposal/page name. When using the TG plugin, check a short descriptive /p/ path and obtain my URL approval before preparing a publishable page. Then ask concise questions about:
1. The client, audience, purpose, desired outcome, and call to action.
2. The new copy, facts, scope, concepts, deliverables, schedule, pricing (if any), and other source material. Ask which wording must remain exact and which parts may be drafted.
3. The new client's branding, logo, colors, and tone. Do not inherit the preview's branding by default.
4. Images, files, links, and video to include, plus any constraints or missing information.
I will provide the actual content/data in my following answers. Ask useful follow-ups where essential facts are missing. Do not invent testimonials, statistics, budgets, dates, services, or commitments; flag gaps for review. Adapt the section count and hierarchy to the new material while preserving this template's format and interaction model.

BUILD AND REVIEW
Use only the new brief and assets I supply or explicitly approve. Preserve all approved content, including full detail where a preview is shortened. If using TG library videos, confirm my selection of exact public, ready assets; never change playback visibility. Build a responsive, accessible version with keyboard support, readable type, and reduced-motion support. Bundle local dependencies/assets needed by the private Pitch Pages preview. Use the TG plugin's existing draft workflow when available, checking access first; otherwise explain what is needed and provide a local preview. Save as a SEPARATE private draft and show the editable preview. Do not modify existing proposals. A starter prompt, template selection, or URL approval does not authorize publication: ask for explicit approval of the finished draft before publishing.

Begin by asking me for the new proposal/page name.`;
}
