import type { ThemeConfig } from '../types.js';

export interface RenderTheme {
  background: string;
  boxBackground: string;
  boxBorder: string;
  boxText: string;
  buttonBackground: string;
  buttonBorder: string;
  buttonText: string;
  buttonActiveBackground: string;
  resourceBackground: string;
  resourceBorder: string;
  resourceText: string;
  font: string;
  borderRadius: number;
  focusRing?: string;
  selectionBackground?: string;
  dangerBackground?: string;
  dangerText?: string;
  successText?: string;
  /** Semantic region treatments. Optional so existing custom themes keep their fallback paint. */
  sectionPrimaryBackground?: string;
  sectionPrimaryBorder?: string;
  sectionSupportingBackground?: string;
  sectionSecondaryBackground?: string;
  /** Cards and boxes use only a fill, with no outline. */
  cardBorderless?: boolean;
}

export const DARK_THEME: RenderTheme = {
  background: '#0d1117',
  boxBackground: '#161b22',
  boxBorder: '#30363d',
  boxText: '#f0f6fc',
  buttonBackground: '#238636',
  buttonBorder: '#2ea043',
  buttonText: '#ffffff',
  buttonActiveBackground: '#2ea043',
  resourceBackground: '#21262d',
  resourceBorder: '#30363d',
  resourceText: '#8b949e',
  font: '14px Inter, system-ui, sans-serif',
  borderRadius: 8
};

export const LIGHT_THEME: RenderTheme = {
  background: '#ffffff',
  boxBackground: '#f6f8fa',
  boxBorder: '#d0d7de',
  boxText: '#1f2328',
  buttonBackground: '#0969da',
  buttonBorder: '#0969da',
  buttonText: '#ffffff',
  buttonActiveBackground: '#085bc4',
  resourceBackground: '#f3f4f6',
  resourceBorder: '#e5e7eb',
  resourceText: '#4b5563',
  font: '14px Inter, system-ui, sans-serif',
  borderRadius: 8
};

/** Canonical app-level appearance contract; screens inherit these trusted tokens. */
export const APP_THEME_PRESETS = {
  midnight: {
    label: 'Midnight', description: 'Focused dark workspaces with cool surfaces and green actions.',
    renderTheme: {
      ...DARK_THEME, boxBorder: '#607083', resourceBorder: '#607083', resourceText: '#abb8c7',
      buttonActiveBackground: '#257f37', focusRing: '#79b8ff', selectionBackground: '#24405e',
      dangerBackground: '#a52226', dangerText: '#ffb4ab', successText: '#75d995',
      sectionPrimaryBackground: '#172b26', sectionPrimaryBorder: '#75d995',
      sectionSupportingBackground: '#161b22', sectionSecondaryBackground: '#0d1117',
    },
  },
  mango: {
    label: 'Mango', description: 'Comfortable personal spaces with warm charcoal and gold actions.',
    renderTheme: {
      ...DARK_THEME, background: '#141311', boxBackground: '#201e1a', boxBorder: '#897b67', boxText: '#f6f0e5',
      buttonBackground: '#e7bb70', buttonBorder: '#e7bb70', buttonText: '#261c0e', buttonActiveBackground: '#f2ce94',
      resourceBackground: '#2c2821', resourceBorder: '#897b67', resourceText: '#c9beac', borderRadius: 12,
      focusRing: '#f2ce94', selectionBackground: '#55462f', dangerBackground: '#a52226', dangerText: '#ffb4ab', successText: '#a9d28b',
      sectionPrimaryBackground: '#31291e', sectionPrimaryBorder: '#e7bb70',
      sectionSupportingBackground: '#201e1a', sectionSecondaryBackground: '#141311',
    },
  },
  paper: {
    label: 'Paper', description: 'Orderly ivory workspaces with ink-green actions and clear boundaries.',
    renderTheme: {
      ...LIGHT_THEME, background: '#f7f5ee', boxBackground: '#fffef9', boxBorder: '#847e6f', boxText: '#282821',
      buttonBackground: '#345347', buttonBorder: '#345347', buttonText: '#fffef9', buttonActiveBackground: '#294438',
      resourceBackground: '#ebe8de', resourceBorder: '#847e6f', resourceText: '#55564b', borderRadius: 6,
      focusRing: '#345347', selectionBackground: '#d5e2d6', dangerBackground: '#a52226', dangerText: '#a52226', successText: '#25603d',
      sectionPrimaryBackground: '#e6eee4', sectionPrimaryBorder: '#345347',
      sectionSupportingBackground: '#fffef9', sectionSecondaryBackground: '#f7f5ee',
    },
  },
  forest: {
    label: 'Forest', description: 'Unhurried green spaces with generous reading rhythm and leaf actions.',
    renderTheme: {
      ...DARK_THEME, background: '#101a16', boxBackground: '#192820', boxBorder: '#799781', boxText: '#eaf1e8',
      buttonBackground: '#b4ce91', buttonBorder: '#b4ce91', buttonText: '#162313', buttonActiveBackground: '#c9dfa9',
      resourceBackground: '#25382b', resourceBorder: '#799781', resourceText: '#b8c9b8', borderRadius: 12,
      focusRing: '#c9dfa9', selectionBackground: '#3b573e', dangerBackground: '#a52226', dangerText: '#ffb4ab', successText: '#b4ce91',
      sectionPrimaryBackground: '#263c2b', sectionPrimaryBorder: '#b4ce91',
      sectionSupportingBackground: '#192820', sectionSecondaryBackground: '#101a16',
    },
  },
  linen: {
    label: 'Linen', description: 'Warm editorial spaces with serif reading and terracotta actions.',
    renderTheme: {
      ...LIGHT_THEME, background: '#fffdf9', boxBackground: '#fffdf9', boxBorder: '#907b6b', boxText: '#332a24',
      buttonBackground: '#a94f36', buttonBorder: '#a94f36', buttonText: '#ffffff', buttonActiveBackground: '#8f402b',
      borderRadius: 5, resourceBackground: '#f6f0e9', resourceBorder: '#907b6b', resourceText: '#65564c',
      focusRing: '#a94f36', selectionBackground: '#f2dfd5', dangerBackground: '#a52226', dangerText: '#a52226', successText: '#35634a', cardBorderless: true,
      sectionPrimaryBackground: '#f7e9df', sectionPrimaryBorder: '#a94f36',
      sectionSupportingBackground: '#fffdf9', sectionSecondaryBackground: '#fffdf9',
    },
  },
  studio: {
    label: 'Studio', description: 'Airy creative spaces with rounded surfaces and plum actions.',
    renderTheme: {
      ...LIGHT_THEME, background: '#ffffff', boxBackground: '#ffffff', boxBorder: '#927f97', boxText: '#29232d',
      buttonBackground: '#70426f', buttonBorder: '#70426f', buttonText: '#ffffff', buttonActiveBackground: '#5e355d',
      borderRadius: 16, cardBorderless: true, resourceBackground: '#f8f5f9', resourceBorder: '#927f97', resourceText: '#665b69',
      focusRing: '#70426f', selectionBackground: '#eee4f0', dangerBackground: '#a52226', dangerText: '#a52226', successText: '#276747',
      sectionPrimaryBackground: '#f2ebf5', sectionPrimaryBorder: '#70426f',
      sectionSupportingBackground: '#ffffff', sectionSecondaryBackground: '#ffffff',
    },
  },
  mono: {
    label: 'Mono', description: 'Compact utility spaces with crisp ink controls and a neutral rhythm.',
    renderTheme: {
      ...LIGHT_THEME, background: '#ffffff', boxBackground: '#ffffff', boxBorder: '#858b90', boxText: '#181a1b',
      buttonBackground: '#242729', buttonBorder: '#242729', buttonText: '#ffffff', buttonActiveBackground: '#080a0b',
      borderRadius: 2, cardBorderless: true, resourceBackground: '#f3f4f5', resourceBorder: '#858b90', resourceText: '#41464a',
      focusRing: '#242729', selectionBackground: '#e3e6e8', dangerBackground: '#a52226', dangerText: '#a52226', successText: '#25603d',
      sectionPrimaryBackground: '#e9edef', sectionPrimaryBorder: '#242729',
      sectionSupportingBackground: '#ffffff', sectionSecondaryBackground: '#ffffff',
    },
  },
} as const;

export type AppThemePreset = keyof typeof APP_THEME_PRESETS;
export const APP_THEME_SCHEMA = { type: 'string', enum: Object.keys(APP_THEME_PRESETS), description: 'App appearance inherited by all screens: coordinated color, typography, spacing and semantic region hierarchy. Choose once for the use scene; no CSS or per-screen styling.' };
export function isAppThemePreset(value: unknown): value is AppThemePreset {
  return typeof value === 'string' && Object.hasOwn(APP_THEME_PRESETS, value);
}
export function appRenderTheme(preset: AppThemePreset = 'midnight'): RenderTheme {
  if (!isAppThemePreset(preset)) throw new Error('Unknown app theme preset.');
  return { ...APP_THEME_PRESETS[preset].renderTheme };
}

/** Layout rhythm paired with each canonical app appearance. */
const APP_LAYOUT_THEMES: Record<AppThemePreset, Partial<ThemeConfig>> = {
  midnight: { fontSize: 15, fontFamily: 'Inter, system-ui, sans-serif', lineHeight: 22, boxPaddingX: 14, boxPaddingY: 10, buttonPaddingX: 16, buttonPaddingY: 11, resourceHeight: 48, resourceWidth: 48, gap: 12, borderRadius: 8 },
  mango: { fontSize: 16, fontFamily: 'Inter, system-ui, sans-serif', lineHeight: 24, boxPaddingX: 18, boxPaddingY: 14, buttonPaddingX: 18, buttonPaddingY: 11, resourceHeight: 48, resourceWidth: 48, gap: 16, borderRadius: 12 },
  paper: { fontSize: 15, fontFamily: 'Arial, Helvetica, sans-serif', lineHeight: 23, boxPaddingX: 16, boxPaddingY: 12, buttonPaddingX: 16, buttonPaddingY: 11, resourceHeight: 48, resourceWidth: 48, gap: 14, borderRadius: 6 },
  forest: { fontSize: 16, fontFamily: 'Inter, system-ui, sans-serif', lineHeight: 26, boxPaddingX: 20, boxPaddingY: 16, buttonPaddingX: 20, buttonPaddingY: 11, resourceHeight: 48, resourceWidth: 48, gap: 18, borderRadius: 12 },
  linen: { fontSize: 16, fontFamily: 'Georgia, "Times New Roman", serif', lineHeight: 25, boxPaddingX: 18, boxPaddingY: 16, buttonPaddingX: 18, buttonPaddingY: 11, resourceHeight: 36, resourceWidth: 240, gap: 16, borderRadius: 5 },
  studio: { fontSize: 15, fontFamily: 'Inter, system-ui, sans-serif', lineHeight: 24, boxPaddingX: 20, boxPaddingY: 18, buttonPaddingX: 18, buttonPaddingY: 12, resourceHeight: 38, resourceWidth: 256, gap: 20, borderRadius: 16 },
  mono: { fontSize: 14, fontFamily: 'Arial, Helvetica, sans-serif', lineHeight: 21, boxPaddingX: 12, boxPaddingY: 10, buttonPaddingX: 12, buttonPaddingY: 12, resourceHeight: 32, resourceWidth: 224, gap: 10, borderRadius: 2 },
};

export function appLayoutTheme(preset: AppThemePreset = 'midnight'): Partial<ThemeConfig> {
  if (!isAppThemePreset(preset)) throw new Error('Unknown app theme preset.');
  return { ...APP_LAYOUT_THEMES[preset] };
}
