import type { PublicStoreSummary } from "@selvanta/shared-types";

export interface ResolvedStoreTheme {
  code: string;
  isDark: boolean;
  surface: string;
  subtleBg: string;
  cardBg: string;
  headerBg: string;
  footerBg: string;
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
      surface: "#090418",
      subtleBg: "#12082A",
      cardBg: "#160B33",
      headerBg: "rgba(9, 4, 24, 0.86)",
      footerBg: "#060211",
      borderColor: "rgba(167, 139, 250, 0.2)",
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
      surface: "#FDF9F3",
      subtleBg: "#F7EFE4",
      cardBg: "#FFFFFF",
      headerBg: "rgba(253, 249, 243, 0.9)",
      footerBg: "#1E0D18",
      borderColor: "rgba(146, 64, 14, 0.16)",
      text: "#24111A",
      mutedText: "#6E4B42",
      primary,
      accent,
    };
  }

  return {
    code,
    isDark: false,
    surface: "#FAF9F7",
    subtleBg: "#F2EFEA",
    cardBg: "#FFFFFF",
    headerBg: "rgba(250, 249, 247, 0.9)",
    footerBg: "#111827",
    borderColor: "rgba(15, 23, 42, 0.1)",
    text: "#111827",
    mutedText: "#52525B",
    primary,
    accent,
  };
}
