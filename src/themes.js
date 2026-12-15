// Sheet themes. The look lives in styles.css under :root[data-theme=<id>]; this file mirrors the
// colors the contrast math needs and lists each theme's web fonts. A spec picks a theme by id.

export const THEMES = {
  default: {
    label: "Sci-fi",
    surfaces: {
      light: { bg: "#efe6d2", panel: "#fffaf0", ink: "#1b1915" },
      dark: { bg: "#16191b", panel: "#1f2427", ink: "#1b1915" },
    },
    lead: { light: "#0e6a80", dark: "#47b3cc" },
    fonts: null, // Chakra Petch and Inter are always loaded by index.html
  },
  frontier: {
    label: "Frontier",
    surfaces: {
      light: { bg: "#e6d8b8", panel: "#f5ecd6", ink: "#2b1d12" },
      dark: { bg: "#17120d", panel: "#231b13", ink: "#2b1d12" },
    },
    lead: { light: "#8a2b1d", dark: "#e0946f" },
    fill: { light: "#8a2b1d", dark: "#5e1d13" }, // header band; darker than the text accent in dark mode
    fonts: "https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400;700&family=Old+Standard+TT:ital,wght@0,400;0,700;1,400&family=Rye&display=swap",
  },
  fantasy: {
    label: "Fantasy",
    surfaces: {
      light: { bg: "#e9dfc4", panel: "#f7f0dc", ink: "#231d14" },
      dark: { bg: "#121512", panel: "#1b201b", ink: "#231d14" },
    },
    lead: { light: "#1d5c45", dark: "#79c9a4" },
    fill: { light: "#1d5c45", dark: "#163d2e" }, // header band; darker than the text accent in dark mode
    fonts: "https://fonts.googleapis.com/css2?family=Cinzel:wght@400;700&family=Cinzel+Decorative:wght@700&family=EB+Garamond:ital,wght@0,400;0,600;1,400&display=swap",
  },
  neon: {
    label: "Neon",
    surfaces: {
      light: { bg: "#ecebef", panel: "#faf9fc", ink: "#16131a" },
      dark: { bg: "#0c0b0f", panel: "#16141b", ink: "#16131a" },
    },
    lead: { light: "#a3166f", dark: "#ff6ad0" },
    fill: { light: "#a3166f", dark: "#6e0f4c" }, // header band; darker than the text accent in dark mode
    fonts: "https://fonts.googleapis.com/css2?family=Oxanium:wght@500;700&family=Share+Tech+Mono&family=IBM+Plex+Sans:ital,wght@0,400;0,600;1,400&display=swap",
  },
  monitor: {
    label: "Monitor",
    surfaces: {
      light: { bg: "#dcdccb", panel: "#e9e9da", ink: "#132217" },
      dark: { bg: "#030805", panel: "#08120b", ink: "#132217" },
    },
    lead: { light: "#18602d", dark: "#41ff7a" },
    fill: { light: "#1d4a2a", dark: "#0f3a1c" }, // header band; darker than the text accent in dark mode
    fonts: "https://fonts.googleapis.com/css2?family=VT323&family=IBM+Plex+Mono:ital,wght@0,400;0,600;1,400&display=swap",
  },
  castle: {
    label: "Castle",
    surfaces: {
      light: { bg: "#d9d7d1", panel: "#ebe9e4", ink: "#1d1c1a" },
      dark: { bg: "#141518", panel: "#1d1f23", ink: "#1d1c1a" },
    },
    lead: { light: "#284a7e", dark: "#93b3e6" },
    fill: { light: "#284a7e", dark: "#1e3456" }, // header band; darker than the text accent in dark mode
    fonts: "https://fonts.googleapis.com/css2?family=Pirata+One&family=Alegreya+SC:wght@500;700&family=Alegreya:ital,wght@0,400;0,600;1,400&display=swap",
  },
  dusk: {
    label: "Dusk & Dawn",
    surfaces: {
      light: { bg: "#dcdfe6", panel: "#f1f2f6", ink: "#1d2030" },
      dark: { bg: "#161927", panel: "#1f2334", ink: "#1d2030" },
    },
    lead: { light: "#9a3f52", dark: "#e6a0ad" },
    fill: { light: "#3a4160", dark: "#2c3352" }, // header band: slate blue, with the rose accent elsewhere
    fonts: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&family=Josefin+Sans:wght@500;600;700&family=Source+Serif+4:ital,wght@0,400;0,600;1,400&display=swap",
  },
  plain: {
    label: "Plain",
    surfaces: {
      light: { bg: "#ffffff", panel: "#ffffff", ink: "#000000" },
      dark: { bg: "#000000", panel: "#0d0d0d", ink: "#000000" },
    },
    lead: { light: "#000000", dark: "#ffffff" },
    fill: { light: "#000000", dark: "#ffffff" }, // header band: black on light, white (with black text) on dark
    fonts: null, // Inter is always loaded by index.html
  },
};

/** The theme for a spec: its `theme` if known, else the default. */
export const themeFor = (spec) => THEMES[spec?.theme] ?? THEMES.default;
export const themeId = (spec) => (spec?.theme in THEMES ? spec.theme : "default");
