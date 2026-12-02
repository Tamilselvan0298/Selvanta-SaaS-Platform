import type { PublicStoreSummary } from "@selvanta/shared-types";

export interface ResolvedStoreTheme {
  code: string;
  isDark: boolean;
  surface: string;
  cardBg: string;
  borderColor: string;
  text: string;
  mutedText: string;
  primary: string;
  accent: string;
}

export function resolveStoreTheme(store: PublicStoreSummary): ResolvedStoreTheme {
  const code = store.theme?.theme.code ?? "minimal-luxe";
  const defaults = store.theme?.theme.defaultConfig ?? {
    surface: "#FFFFFF",
    text: "#0F172A",
    primary: "#7C3AED",
    accent: "#A855F7",
    heroStyle: "editorial",
  };

  const primary = store.settings?.primaryColor ?? defaults.primary;
  const accent = store.settings?.accentColor ?? defaults.accent;

  if (code === "modern-commerce") {
    return {
      code,
      isDark: true,
      surface: "#0B051D",
      cardBg: "#150933",
      borderColor: "rgba(167, 139, 250, 0.22)",
      text: "#F8FAFC",
      mutedText: "#94A3B8",
      primary,
      accent,
    };
  }

  if (code === "tamil-heritage") {
    return {
      code,
      isDark: false,
      surface: "#FFFBF5",
      cardBg: "#FFFFFF",
      borderColor: "rgba(180, 83, 9, 0.18)",
      text: "#291509",
      mutedText: "#78350F",
      primary,
      accent,
    };
  }

  return {
    code,
    isDark: false,
    surface: "#FFFFFF",
    cardBg: "#F8FAFC",
    borderColor: "#E2E8F0",
    text: "#0F172A",
    mutedText: "#475569",
    primary,
    accent,
  };
}
