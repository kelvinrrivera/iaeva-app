'use client';

/**
 * NicheSelector Component
 *
 * Reusable component for selecting shop type (las especialidades de `SELECTABLE_SHOP_TYPES`)
 * Used in both landing page and onboarding flow.
 *
 * Features:
 * - Visual cards with niche-specific icons and colors
 * - Hover effects with color transitions
 * - Accessible keyboard navigation
 * - Responsive design
 */

import React, { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { SELECTABLE_SHOP_TYPES, SHOP_TYPE_LABELS, type SelectableShopType } from '@/lib/constants/shop-types';
import { getShopIcons } from '@/lib/shop-icons';
import type { ShopType } from '@prisma/client';

interface NicheOption {
  value: ShopType;
  label: string;
  description: string;
  icon: LucideIcon;
  color: string;
  bgColor: string;
  borderColor: string;
}

// `Record` completo: añadir una especialidad al alta sin su tarjeta no compila.
const NICHE_STYLE: Record<SelectableShopType, Pick<NicheOption, 'description' | 'color' | 'bgColor' | 'borderColor'>> = {
  DENTAL_CLINIC: {
    description: 'Consultas, limpiezas, ortodoncia y estética dental',
    color: 'text-blue-700',
    bgColor: 'bg-blue-50 hover:bg-blue-100',
    borderColor: 'border-blue-200 hover:border-blue-400',
  },
  MEDICAL_CENTER: {
    description: 'Medicina general, especialistas, pruebas y enfermería',
    color: 'text-teal-700',
    bgColor: 'bg-teal-50 hover:bg-teal-100',
    borderColor: 'border-teal-200 hover:border-teal-400',
  },
  AESTHETIC_CENTER: {
    description: 'Tratamientos faciales, corporales y depilación',
    color: 'text-pink-700',
    bgColor: 'bg-pink-50 hover:bg-pink-100',
    borderColor: 'border-pink-200 hover:border-pink-400',
  },
  PHYSIOTHERAPY_CLINIC: {
    description: 'Rehabilitación, terapia manual y suelo pélvico',
    color: 'text-orange-700',
    bgColor: 'bg-orange-50 hover:bg-orange-100',
    borderColor: 'border-orange-200 hover:border-orange-400',
  },
  PSYCHOLOGY_CLINIC: {
    description: 'Sesiones individuales, de pareja, familiares y online',
    color: 'text-indigo-700',
    bgColor: 'bg-indigo-50 hover:bg-indigo-100',
    borderColor: 'border-indigo-200 hover:border-indigo-400',
  },
  OPHTHALMOLOGY_CLINIC: {
    description: 'Revisiones de la vista, pruebas y cirugía',
    color: 'text-cyan-700',
    bgColor: 'bg-cyan-50 hover:bg-cyan-100',
    borderColor: 'border-cyan-200 hover:border-cyan-400',
  },
  THERAPY_CENTER: {
    description: 'Varias terapias juntas: ocupacional, del habla, física',
    color: 'text-purple-700',
    bgColor: 'bg-purple-50 hover:bg-purple-100',
    borderColor: 'border-purple-200 hover:border-purple-400',
  },
};

const NICHE_OPTIONS: NicheOption[] = SELECTABLE_SHOP_TYPES.map((value) => ({
  value,
  label: SHOP_TYPE_LABELS[value],
  icon: getShopIcons(value).business,
  ...NICHE_STYLE[value],
}));

interface NicheSelectorProps {
  onSelect?: (shopType: ShopType) => void;
  selectedValue?: ShopType;
  size?: 'sm' | 'md' | 'lg';
  layout?: 'grid' | 'row';
  className?: string;
}

export function NicheSelector({
  onSelect,
  selectedValue,
  size = 'md',
  layout = 'grid',
  className = '',
}: NicheSelectorProps) {
  const [selected, setSelected] = useState<ShopType | undefined>(selectedValue);

  const handleSelect = (option: NicheOption) => {
    setSelected(option.value);
    onSelect?.(option.value);
  };

  const sizeClasses = {
    sm: 'p-3 gap-3',
    md: 'p-4 gap-3',
    lg: 'p-4 gap-4',
  };

  const iconSizeClasses = {
    sm: 'h-5 w-5',
    md: 'h-6 w-6',
    lg: 'h-6 w-6',
  };

  const textSizeClasses = {
    sm: 'text-sm font-semibold',
    md: 'text-base font-bold',
    lg: 'text-lg font-bold',
  };

  const descriptionSizeClasses = {
    sm: 'text-xs',
    md: 'text-sm',
    lg: 'text-sm',
  };

  const gridClasses = layout === 'grid'
    ? 'grid grid-cols-1 sm:grid-cols-2 gap-3'
    : 'flex flex-col md:flex-row gap-4';

  return (
    <div className={`${gridClasses} ${className}`}>
      {NICHE_OPTIONS.map((option) => {
        const Icon = option.icon;
        const isSelected = (selectedValue ?? selected) === option.value;

        return (
          <button
            key={option.value}
            onClick={() => handleSelect(option)}
            className={`
              ${sizeClasses[size]}
              rounded-xl border-2 transition-all duration-200
              ${option.bgColor} ${option.borderColor}
              ${isSelected ? 'border-current ring-2 ring-offset-2' : ''}
              flex items-center text-left sm:last:odd:col-span-2
              focus:outline-none focus:ring-2 focus:ring-offset-2
              disabled:opacity-50 disabled:cursor-not-allowed
              relative
            `}
            aria-pressed={isSelected}
            aria-label={`Seleccionar ${option.label}`}
          >
            {/* Checkmark badge */}
            {isSelected && (
              <div className={`
                absolute top-2 right-2
                w-5 h-5 rounded-full
                ${option.color} bg-white
                flex items-center justify-center shadow-sm
              `}>
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              </div>
            )}

            {/* Icon */}
            <div className={`
              rounded-xl p-3 shrink-0
              ${option.color} bg-white/60
            `}>
              <Icon className={iconSizeClasses[size]} />
            </div>

            {/* Content */}
            <span className="flex min-w-0 flex-col pr-5">
            <span className={`
              ${textSizeClasses[size]}
              ${option.color}
              mb-1
            `}>
              {option.label}
            </span>
            <span className={`
              ${descriptionSizeClasses[size]}
              text-slate-500 leading-snug
            `}>
              {option.description}
            </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Compact version of NicheSelector for inline use
 */
interface NicheSelectorCompactProps {
  value: ShopType;
  onChange?: (shopType: ShopType) => void;
  className?: string;
}

export function NicheSelectorCompact({
  value,
  onChange,
  className = '',
}: NicheSelectorCompactProps) {
  const option = NICHE_OPTIONS.find(opt => opt.value === value);
  if (!option) return null;

  const Icon = option.icon;

  return (
    <button
      onClick={() => onChange?.(value)}
      className={`
        inline-flex items-center gap-2 px-3 py-1.5
        rounded-lg border-2
        ${option.bgColor} ${option.borderColor}
        ${option.color}
        font-semibold text-sm
        transition-all duration-200
        hover:shadow-sm
        focus:outline-none focus:ring-2 focus:ring-offset-2
      `}
    >
      <Icon className="h-4 w-4" />
      <span>{option.label}</span>
    </button>
  );
}

/**
 * Get niche configuration by shop type
 */
export function getNicheConfig(shopType: ShopType): NicheOption | undefined {
  return NICHE_OPTIONS.find(opt => opt.value === shopType);
}

/**
 * Get all niche options
 */
export function getAllNicheOptions(): NicheOption[] {
  return NICHE_OPTIONS;
}
