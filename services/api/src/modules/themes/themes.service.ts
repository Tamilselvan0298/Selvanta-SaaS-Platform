import type { PrismaClient, StoreTheme, Theme } from "@prisma/client";
import type { StoreThemeConfig, ThemeDefaultConfig, ThemeSummary } from "@selvanta/shared-types";

export const DEFAULT_THEME_CODE = "minimal-luxe";

function parseThemeConfig(raw: unknown): ThemeDefaultConfig {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    surface: typeof obj.surface === "string" ? obj.surface : "#FFFFFF",
    text: typeof obj.text === "string" ? obj.text : "#0F172A",
    primary: typeof obj.primary === "string" ? obj.primary : "#7C3AED",
    accent: typeof obj.accent === "string" ? obj.accent : "#A855F7",
    heroStyle: typeof obj.heroStyle === "string" ? obj.heroStyle : "editorial",
  };
}

export function serializeTheme(theme: Theme): ThemeSummary {
  return {
    id: theme.id,
    code: theme.code,
    name: theme.name,
    description: theme.description,
    previewImageUrl: theme.previewImageUrl,
    defaultConfig: parseThemeConfig(theme.defaultConfig),
  };
}

export function serializeStoreTheme(storeTheme: StoreTheme & { theme: Theme }): StoreThemeConfig {
  return {
    id: storeTheme.id,
    storeId: storeTheme.storeId,
    themeId: storeTheme.themeId,
    theme: serializeTheme(storeTheme.theme),
    heroTitle: storeTheme.heroTitle,
    heroSubtitle: storeTheme.heroSubtitle,
    heroCtaText: storeTheme.heroCtaText,
    heroBannerUrl: storeTheme.heroBannerUrl,
    announcementText: storeTheme.announcementText,
    updatedAt: storeTheme.updatedAt.toISOString(),
  };
}

export async function listActiveThemes(db: PrismaClient): Promise<ThemeSummary[]> {
  const themes = await db.theme.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
  });
  return themes.map(serializeTheme);
}
