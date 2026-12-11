// Single source of truth for every tweak. Loaded by the content scripts and the popup.
globalThis.GITHUB_TWEAKS = [
  {
    id: "imageLightbox",
    name: "Image lightbox",
    description:
      "Open images in issues and pull requests in an in-page viewer instead of a new tab. Browse every image on the page without leaving it.",
    default: true,
  },
  {
    id: "mermaidRenderer",
    name: "Mermaid renderer",
    description:
      "Draw Mermaid diagrams in the page at a readable size, with zoom, pan, a light/dark switch and a full-screen view, instead of GitHub's small embedded frame.",
    default: true,
    // Extra choices shown under the tweak in the popup.
    options: [
      {
        id: "mermaidStyle",
        name: "Style",
        default: "github",
        choices: [
          { value: "github", label: "GitHub" },
          { value: "mermaid", label: "Mermaid default" },
        ],
      },
    ],
  },
];

globalThis.GITHUB_TWEAKS_DEFAULTS = Object.fromEntries(
  globalThis.GITHUB_TWEAKS.flatMap((tweak) => [
    [tweak.id, tweak.default],
    ...(tweak.options ?? []).map((option) => [option.id, option.default]),
  ])
);
