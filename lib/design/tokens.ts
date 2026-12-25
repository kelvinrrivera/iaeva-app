/**
 * Design Tokens for Multi-Nicho System
 *
 * Centralized design tokens that adapt based on shop type.
 * Provides consistent styling across the application while
 * allowing niche-specific variations.
 *
 * Los colores base salen de la identidad de IAEVA (`tailwind.config.ts` de la landing,
 * que es la fuente canónica): azul #0369A1, teal #0D9488, cian #0EA5E9.
 *
 * Antes eran los de Domicita —azul marino y burdeos—, de la barbería de la que procede
 * este código. Los hex se sustituyeron; estos comentarios también, porque describían
 * colores que ya no están.
 *
 * Niches supported:
 * - DENTAL_CLINIC: Blue theme
 * - AESTHETIC_CENTER: Pink theme
 * - THERAPY_CENTER: Purple theme
 * - WELLNESS_CENTER: Emerald theme
 * - OTHER: Slate theme
 */

import type { ShopType } from '@prisma/client';

// ==========================================
// PALETA DE MARCA
// ==========================================

/**
 * Paleta de IAEVA.
 *
 * El nombre `luxuryPalette` se conserva porque lo importan `Button`, `Card` y `Badge`;
 * renombrarlo sería un cambio mecánico sin valor. Lo que describe ya no es «lujo», sino
 * la identidad de la marca.
 *
 * **El cian #0EA5E9 no se usa como color de texto ni de fondo de botón**: 2.77:1 sobre
 * blanco no pasa WCAG AA. Está aquí como `primary.lighter`, para superficies y acentos
 * grandes.
 */
export const luxuryPalette = {
  // Azul de marca. `base` es el que pasa contraste (5.93:1).
  primary: {
    base: '#0369A1' as const,
    light: '#0284C7' as const,
    lighter: '#0EA5E9' as const,
    dark: '#075985' as const,
  },

  // Teal del centro del logotipo. 3.74:1: vale para iconos, bordes y texto grande;
  // no para texto pequeño sobre blanco.
  accent: {
    base: '#0D9488' as const,
    hover: '#0F766E' as const,
    light: '#14B8A6' as const,
  },

  // Neutrals
  neutral: {
    white: '#FFFFFF' as const,
    charcoal: '#1C1F26' as const, // Primary text
    gray600: '#4B5563' as const, // Secondary text
    gray400: '#9CA3AF' as const, // Tertiary text
    gray200: '#E5E7EB' as const, // Borders
    ui: '#F0F9FF' as const, // Fondo de marca (iaeva bg-light)
  },

  // Semantic colors
  success: '#10B981' as const,
  warning: '#F59E0B' as const,
  error: '#EF4444' as const,
  info: '#3B82F6' as const,
} as const;

// ==========================================
// UPDATED SPACING SYSTEM (More generous)
// ==========================================

/**
 * Spacing scale with additional spacious increments
 * 40-60% more padding for premium feel
 */
export const luxurySpacing = {
  section: '120px', // Hero sections
  container: '80px', // Content areas
  card: '48px', // Card padding
  element: '32px', // Component spacing
} as const;

// ==========================================
// UPDATED SHADOW SYSTEM (Subtle, refined)
// ==========================================

/**
 * Shadow scale - More subtle than default
 * Uses primary color for depth
 */
export const luxuryShadows = {
  card: '0 2px 8px rgba(14, 42, 71, 0.08)',
  cardHover: '0 8px 24px rgba(14, 42, 71, 0.12)',
  floating: '0 12px 48px rgba(14, 42, 71, 0.15)',
  subtle: '0 1px 3px rgba(0, 0, 0, 0.06)',
} as const;

// ==========================================
// ANIMATION EASING (Smooth, professional)
// ==========================================

/**
 * Easing functions for premium animations
 * Inspired by Calendly's smooth transitions
 */
export const luxuryEasing = {
  smooth: 'cubic-bezier(0.4, 0, 0.2, 1)' as const,
  bounce: 'cubic-bezier(0.34, 1.56, 0.64, 1)' as const,
  swift: 'cubic-bezier(0.2, 0, 0, 1)' as const,
} as const;

// ==========================================
// CHECKUP PALETTE BY SHOP TYPE
// ==========================================

/**
 * Color palette by shop type (for niche differentiation)
 * Note: Using solid colors, not gradients
 */
export const getColorPalette = (shopType: ShopType) => {
  const palettes = {
    DENTAL_CLINIC: {
      primary: {
        50: '#eff6ff',
        100: '#dbeafe',
        200: '#bfdbfe',
        300: '#93c5fd',
        400: '#60a5fa',
        500: '#3b82f6',
        600: '#2563eb',
        700: '#1d4ed8',
        800: '#1e40af',
        900: '#1e3a8a',
      },
      accent: 'blue',
    },
    AESTHETIC_CENTER: {
      primary: {
        50: '#fdf2f8',
        100: '#fce7f3',
        200: '#fbcfe8',
        300: '#f9a8d4',
        400: '#f472b6',
        500: '#ec4899',
        600: '#db2777',
        700: '#be185d',
        800: '#9d174d',
        900: '#831843',
      },
      accent: 'pink',
    },
    THERAPY_CENTER: {
      primary: {
        50: '#f5f3ff',
        100: '#ede9fe',
        200: '#ddd6fe',
        300: '#c4b5fd',
        400: '#a78bfa',
        500: '#8b5cf6',
        600: '#7c3aed',
        700: '#6d28d9',
        800: '#5b21b6',
        900: '#4c1d95',
      },
      accent: 'purple',
    },
    WELLNESS_CENTER: {
      primary: {
        50: '#ecfdf5',
        100: '#d1fae5',
        200: '#a7f3d0',
        300: '#6ee7b7',
        400: '#34d399',
        500: '#10b981',
        600: '#059669',
        700: '#047857',
        800: '#065f46',
        900: '#064e3b',
      },
      accent: 'emerald',
    },
    MEDICAL_CENTER: {
      primary: {
        50: '#f0fdfa',
        100: '#ccfbf1',
        200: '#99f6e4',
        300: '#5eead4',
        400: '#2dd4bf',
        500: '#14b8a6',
        600: '#0d9488',
        700: '#0f766e',
        800: '#115e59',
        900: '#134e4a',
      },
      accent: 'teal',
    },
    OPHTHALMOLOGY_CLINIC: {
      primary: {
        50: '#ecfeff',
        100: '#cffafe',
        200: '#a5f3fc',
        300: '#67e8f9',
        400: '#22d3ee',
        500: '#06b6d4',
        600: '#0891b2',
        700: '#0e7490',
        800: '#155e75',
        900: '#164e63',
      },
      accent: 'cyan',
    },
    PHYSIOTHERAPY_CLINIC: {
      primary: {
        50: '#fff7ed',
        100: '#ffedd5',
        200: '#fed7aa',
        300: '#fdba74',
        400: '#fb923c',
        500: '#f97316',
        600: '#ea580c',
        700: '#c2410c',
        800: '#9a3412',
        900: '#7c2d12',
      },
      accent: 'orange',
    },
    PSYCHOLOGY_CLINIC: {
      primary: {
        50: '#eef2ff',
        100: '#e0e7ff',
        200: '#c7d2fe',
        300: '#a5b4fc',
        400: '#818cf8',
        500: '#6366f1',
        600: '#4f46e5',
        700: '#4338ca',
        800: '#3730a3',
        900: '#312e81',
      },
      accent: 'indigo',
    },
    OTHER: {
      primary: {
        50: '#f8fafc',
        100: '#f1f5f9',
        200: '#e2e8f0',
        300: '#cbd5e1',
        400: '#94a3b8',
        500: '#64748b',
        600: '#475569',
        700: '#334155',
        800: '#1e293b',
        900: '#0f172a',
      },
      accent: 'slate',
    },
  };

  return palettes[shopType] || palettes.THERAPY_CENTER;
};

/**
 * Spacing scale (8px grid system)
 */
export const spacing = {
  0: '0',
  px: '1px',
  0.5: '2px',
  1: '4px',
  1.5: '6px',
  2: '8px',
  2.5: '10px',
  3: '12px',
  3.5: '14px',
  4: '16px',
  5: '20px',
  6: '24px',
  7: '28px',
  8: '32px',
  9: '36px',
  10: '40px',
  11: '44px',
  12: '48px',
  14: '56px',
  16: '64px',
  20: '80px',
  24: '96px',
  28: '112px',
  32: '128px',
  36: '144px',
  40: '160px',
  44: '176px',
  48: '192px',
  52: '208px',
  56: '224px',
  60: '240px',
  64: '256px',
  72: '288px',
  80: '320px',
  96: '384px',
} as const;

/**
 * Typography scale
 */
export const typography = {
  fontFamily: {
    sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
    mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
  },
  fontSize: {
    xs: ['12px', { lineHeight: '16px' }],
    sm: ['14px', { lineHeight: '20px' }],
    base: ['16px', { lineHeight: '24px' }],
    lg: ['18px', { lineHeight: '28px' }],
    xl: ['20px', { lineHeight: '28px' }],
    '2xl': ['24px', { lineHeight: '32px' }],
    '3xl': ['30px', { lineHeight: '36px' }],
    '4xl': ['36px', { lineHeight: '40px' }],
    '5xl': ['48px', { lineHeight: '1' }],
    '6xl': ['60px', { lineHeight: '1' }],
    '7xl': ['72px', { lineHeight: '1' }],
    '8xl': ['96px', { lineHeight: '1' }],
    '9xl': ['128px', { lineHeight: '1' }],
  },
  fontWeight: {
    light: '300',
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
    extrabold: '800',
    black: '900',
  },
} as const;

/**
 * Border radius scale
 * STANDARDIZED TO 16px (xl) for consistency
 */
export const borderRadius = {
  none: '0',
  sm: '4px',
  DEFAULT: '16px', // Changed from 4px to 16px for premium feel
  md: '12px',
  lg: '16px', // Standard rounded card
  xl: '16px', // All rounded elements use this
  '2xl': '20px', // Extra rounded
  '3xl': '24px', // Very rounded
  full: '9999px',
} as const;

/**
 * Shadow scale
 */
export const shadows = {
  sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  DEFAULT: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
  '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
  inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
  none: '0 0 #0000',
} as const;

/**
 * Animation durations
 */
export const transitionDuration = {
  75: '75ms',
  100: '100ms',
  150: '150ms',
  200: '200ms',
  300: '300ms',
  500: '500ms',
  700: '700ms',
  1000: '1000ms',
} as const;

/**
 * Animation timing functions
 */
export const transitionTimingFunction = {
  linear: 'linear',
  ease: 'ease',
  easeIn: 'ease-in',
  easeOut: 'ease-out',
  easeInOut: 'ease-in-out',
} as const;

/**
 * Z-index scale
 */
export const zIndex = {
  hide: -1,
  auto: 'auto',
  base: 0,
  docked: 10,
  dropdown: 1000,
  sticky: 1100,
  banner: 1200,
  overlay: 1300,
  modal: 1400,
  popover: 1500,
  skipLink: 1600,
  toast: 1700,
  tooltip: 1800,
} as const;

/**
 * Breakpoints (for reference, Tailwind handles these)
 */
export const breakpoints = {
  sm: '640px',
  md: '768px',
  lg: '1024px',
  xl: '1280px',
  '2xl': '1536px',
} as const;

/**
 * Get CSS class name for shop type color
 */
export const getShopColorClass = (shopType: ShopType, type: 'bg' | 'text' | 'border' = 'bg') => {
  const colorMap = {
    DENTAL_CLINIC: { bg: 'bg-blue-600', text: 'text-blue-600', border: 'border-blue-600' },
    AESTHETIC_CENTER: { bg: 'bg-pink-500', text: 'text-pink-500', border: 'border-pink-500' },
    THERAPY_CENTER: { bg: 'bg-purple-600', text: 'text-purple-600', border: 'border-purple-600' },
    WELLNESS_CENTER: { bg: 'bg-emerald-600', text: 'text-emerald-600', border: 'border-emerald-600' },
    MEDICAL_CENTER: { bg: 'bg-teal-600', text: 'text-teal-600', border: 'border-teal-600' },
    OPHTHALMOLOGY_CLINIC: { bg: 'bg-cyan-600', text: 'text-cyan-600', border: 'border-cyan-600' },
    PHYSIOTHERAPY_CLINIC: { bg: 'bg-orange-600', text: 'text-orange-600', border: 'border-orange-600' },
    PSYCHOLOGY_CLINIC: { bg: 'bg-indigo-600', text: 'text-indigo-600', border: 'border-indigo-600' },
    OTHER: { bg: 'bg-slate-600', text: 'text-slate-600', border: 'border-slate-600' },
  };

  return colorMap[shopType]?.[type] || colorMap.THERAPY_CENTER[type];
};

/**
 * Get gradient class for shop type
 */
export const getShopGradient = (shopType: ShopType) => {
  const gradientMap = {
    DENTAL_CLINIC: 'from-blue-600 to-blue-500',
    AESTHETIC_CENTER: 'from-pink-500 to-pink-400',
    THERAPY_CENTER: 'from-purple-600 to-purple-500',
    WELLNESS_CENTER: 'from-emerald-600 to-emerald-500',
    MEDICAL_CENTER: 'from-teal-600 to-teal-500',
    OPHTHALMOLOGY_CLINIC: 'from-cyan-600 to-cyan-500',
    PHYSIOTHERAPY_CLINIC: 'from-orange-600 to-orange-500',
    PSYCHOLOGY_CLINIC: 'from-indigo-600 to-indigo-500',
    OTHER: 'from-slate-600 to-slate-500',
  };

  return gradientMap[shopType] || gradientMap.THERAPY_CENTER;
};

/**
 * Complete design token object
 */
export const designTokens = {
  // Luxury Tech palette
  luxuryPalette,
  luxurySpacing,
  luxuryShadows,
  luxuryEasing,

  // Standard tokens
  spacing,
  typography,
  borderRadius,
  shadows,
  transitionDuration,
  transitionTimingFunction,
  zIndex,
  breakpoints,

  // Helper functions
  getColorPalette,
  getShopColorClass,
  getShopGradient,
} as const;
