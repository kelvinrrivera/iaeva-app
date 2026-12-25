'use client';

/**
 * Multi-Nicho Onboarding Flow
 *
 * 6-step wizard for new shop setup:
 * 1. Shop Type Selection (las especialidades de `SELECTABLE_SHOP_TYPES`)
 * 2. Shop Information (name, phone, address, logo)
 * 3. Services Setup (pre-configured by niche)
 * 4. Team Setup (add staff members)
 * 5. WhatsApp Setup (connect WhatsApp Business API)
 * 6. Plan Selection (FREE, PROFESSIONAL, ENTERPRISE)
 *
 * Features:
 * - Progress indicator with visual progress bar
 * - State persistence (localStorage) for resume capability
 * - Step validation before proceeding
 * - Skip capability for optional steps
 * - Dynamic terminology based on shop type
 */

import React, { useState, useEffect, Suspense } from 'react';
import { CountryLocaleFields } from '@/components/settings/CountryLocaleFields';
import { guessLocaleFromBrowser } from '@/lib/localization/countries';
import { phoneExample } from '@/lib/phone';
import { formatMoney } from "@/lib/localization/money";
import { isSelectableShopType } from "@/lib/constants/shop-types";


import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Loader2, Check, Settings2 } from 'lucide-react';
import { NicheSelector } from '@/components/onboarding/NicheSelector';
import { AddressAutocomplete } from '@/components/ui/AddressAutocomplete';
import { TRIAL_DAYS } from '@/lib/billing/plans';
import PricingPlans from '@/components/ui/PricingPlans';
import type { ShopType } from '@prisma/client';
import FacebookSDKScript from '@/components/whatsapp/FacebookSDKScript';
import { EmbeddedSignupLauncher } from '@/components/whatsapp/EmbeddedSignupLauncher';
import { ConnectGuide } from '@/components/whatsapp/ConnectGuide';
import {
  getCatalogForShopType,
  getCategoriesForShopType,
  catalogPrice,
  defaultServicesFor,
  repriceForCurrency,
  servicesForShopTypeChange,
  DURATION_OPTIONS,
  type CatalogService,
} from '@/lib/constants/service-catalog';

interface OnboardingData {
  shopType?: ShopType;
  shopName?: string;
  shopAddress?: string;
  shopLatitude?: number;
  shopLongitude?: number;
  shopPlaceId?: string;
  services?: Service[];
  whatsappPhone?: string;
  whatsappVerified?: boolean;
  whatsappAccessToken?: string;
  whatsappWabaId?: string;
  whatsappPhoneNumberId?: string;
  plan?: 'SOLO' | 'TEAM' | 'BUSINESS';
  billingCycle?: 'monthly' | 'annual';
  country?: string;
  timezone?: string;
  currency?: string;
}

interface Service {
  name: string;
  type?: string;
  /** Unidades mayores: es lo que se escribe en el formulario. El servidor lo convierte a menores. */
  price: number;
  duration: number;
}

const STEPS = [
  { id: 1, title: 'Tipo de Negocio', description: 'Elige tu especialidad' },
  { id: 2, title: 'Información del Negocio', description: 'Cuéntanos sobre tu negocio' },
  { id: 3, title: 'Servicios', description: 'Elige tus servicios' },
  { id: 4, title: 'WhatsApp', description: 'Conecta tu WhatsApp (opcional)' },
  { id: 5, title: 'Plan', description: 'Elige tu plan' },
];

/**
 * Convierte un elemento del catálogo en un servicio.
 *
 * El catálogo, el formulario y la API de alta trabajan en unidades mayores; la conversión a
 * menores la hace el servidor con la moneda de la clínica. Antes se enviaba `priceMinor` y
 * la API exigía `price`: el alta fallaba si no se editaba cada precio a mano.
 */
function catalogToService(item: CatalogService, currency: string): Service {
  return { name: item.name, type: item.serviceType, price: catalogPrice(item, currency), duration: item.duration };
}

/** La moneda elegida o, si aún no se ha tocado el selector, la que se propone y se enviará. */
function currencyOf(data: OnboardingData): string {
  return data.currency ?? guessLocaleFromBrowser().currency;
}

/**
 * Wrapper with Suspense boundary — required by Next.js for any component
 * that uses useSearchParams() and is statically rendered.
 */
export default function OnboardingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-sm text-gray-500">Cargando...</div>}>
      <OnboardingInner />
    </Suspense>
  );
}

function OnboardingInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [currentStep, setCurrentStep] = useState(1);
  const [data, setData] = useState<OnboardingData>({});
  const [isLoading, setIsLoading] = useState(false);
  // Hasta leer el borrador no se guarda nada, o se pisaría con datos vacíos.
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Load saved data from localStorage, or pre-select from URL ?type=
  useEffect(() => {
    const savedData = localStorage.getItem('onboarding_data');
    const savedStep = localStorage.getItem('onboarding_step');

    if (savedData) {
      const parsedData = JSON.parse(savedData);
      // Borradores guardados antes del arreglo llevan `priceMinor` en vez de `price`.
      if (Array.isArray(parsedData.services)) {
        parsedData.services = parsedData.services.map((sv: Service & { priceMinor?: number }) =>
          typeof sv.price === 'number' ? sv : { ...sv, price: (sv.priceMinor ?? 0) / 100 });
      }
      setData(parsedData);

      // If we have shopType but no services, initialize defaults from catalog
      if (parsedData.shopType && !parsedData.services) {
        const defaults = defaultServicesFor(parsedData.shopType, currencyOf(parsedData));
        setData((prev) => ({ ...prev, services: defaults }));
      }
    } else {
      // Fresh start: check ?type= in URL to pre-select shop type and skip step 1
      const urlType = searchParams.get('type');
      if (isSelectableShopType(urlType)) {
        const defaults = defaultServicesFor(urlType, currencyOf({}));
        setData({ shopType: urlType, services: defaults });
        setCurrentStep(2); // jump straight to "Shop Info"
      }
    }
    if (savedStep) {
      setCurrentStep(parseInt(savedStep, 10));
    }
    setLoaded(true);
  }, [searchParams]);

  // Save data to localStorage whenever it changes
  useEffect(() => {
    if (!loaded) return;
    localStorage.setItem('onboarding_data', JSON.stringify(data));
    localStorage.setItem('onboarding_step', currentStep.toString());
  }, [data, currentStep, loaded]);

  const updateData = (updates: Partial<OnboardingData>) => {
    setData((prev) => {
      const newData = { ...prev, ...updates };

      if (updates.shopType) {
        newData.services = servicesForShopTypeChange(prev.services, prev.shopType, updates.shopType, currencyOf(prev));
      }
      // La moneda se elige después que los servicios: hay que rehacer los precios sugeridos.
      if (updates.currency && newData.services && newData.shopType) {
        newData.services = repriceForCurrency(newData.services, newData.shopType, currencyOf(prev), updates.currency);
      }

      return newData;
    });

    // Clear errors for updated fields
    const updatedErrors = { ...errors };
    Object.keys(updates).forEach((key) => {
      delete updatedErrors[key];
    });
    setErrors(updatedErrors);
  };

  const validateCurrentStep = (): boolean => {
    const newErrors: Record<string, string> = {};

    switch (currentStep) {
      case 1:
        if (!data.shopType) {
          newErrors.shopType = 'Selecciona un tipo de negocio';
        }
        break;

      case 2:
        if (!data.shopName || data.shopName.trim().length < 2) {
          newErrors.shopName = 'El nombre debe tener al menos 2 caracteres';
        }
        if (!data.shopAddress || data.shopAddress.trim().length < 5) {
          newErrors.shopAddress = 'La dirección es requerida';
        }
        break;

      case 3:
        if (!data.services || data.services.length === 0) {
          newErrors.services = 'Añade al menos un servicio';
        }
        break;

      case 4:
        if (data.whatsappPhone && !data.whatsappVerified) {
          newErrors.whatsapp = 'Verifica tu número de WhatsApp';
        }
        break;

      case 5:
        if (!data.plan) {
          newErrors.plan = 'Selecciona un plan';
        }
        break;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleNext = () => {
    if (!validateCurrentStep()) {
      return;
    }

    if (currentStep < STEPS.length) {
      setCurrentStep((prev) => prev + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep((prev) => prev - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleComplete = async () => {
    if (!validateCurrentStep()) {
      return;
    }

    setIsLoading(true);

    try {
      // Create shop via API
      const response = await fetch('/api/onboarding/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        // Si no se tocó el selector de país, se envía la propuesta que se mostró.
        body: JSON.stringify({ ...(data.country ? {} : guessLocaleFromBrowser()), ...data }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        const msg = errorData.detail ? `${errorData.error}: ${errorData.detail}` : errorData.error;
        throw new Error(msg || 'Error al completar el onboarding');
      }

      // Clear localStorage
      localStorage.removeItem('onboarding_data');
      localStorage.removeItem('onboarding_step');

      // Último paso del alta: Stripe Checkout pide la tarjeta y arranca la prueba. Sin
      // completarlo la clínica queda en `pending_payment` y el asistente no responde.
      if (data.plan) {
        const checkoutRes = await fetch('/api/stripe/create-checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ plan: data.plan, billingCycle: data.billingCycle ?? 'monthly' }),
        });
        const checkoutData = await checkoutRes.json();
        if (checkoutRes.ok && checkoutData.checkoutUrl) {
          window.location.href = checkoutData.checkoutUrl;
          return;
        }
        // Checkout failed — show error instead of silently redirecting to dashboard
        console.error('Stripe checkout failed:', checkoutRes.status, checkoutData);
        throw new Error(checkoutData.error || 'Error al crear la sesión de pago. Puedes actualizar tu plan desde Ajustes.');
      }

      // Free plan or Stripe fallback → go to dashboard
      router.push('/dashboard?onboarding=complete');
    } catch (error: any) {
      console.error('Error completing onboarding:', error);
      setErrors({
        submit: error.message || 'Error al completar el onboarding. Por favor intenta de nuevo.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const canGoBack = currentStep > 1;
  const canGoNext = currentStep < STEPS.length;
  const isLastStep = currentStep === STEPS.length;
  const progress = (currentStep / STEPS.length) * 100;

  return (
    <div className="min-h-screen bg-gray-50 py-10 px-4" style={{ backgroundImage: 'linear-gradient(to bottom, #f0f4ff 0%, #f9fafb 40%)' }}>
      <FacebookSDKScript />
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="mb-8 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Image src="/logo-icon.svg" alt="IAEVA" width={32} height={32} />
            <span className="font-black text-charcoal text-base tracking-tight">IAEVA</span>
          </div>
          <span className="text-xs font-medium text-gray-400">
            Paso {currentStep} de {STEPS.length}
          </span>
        </div>

        {/* Progress Indicator */}
        <div className="mb-8">
          {/* Step dots */}
          <div className="flex items-center gap-2 mb-4">
            {STEPS.map((step, index) => (
              <React.Fragment key={step.id}>
                <div className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold transition-all duration-300 shrink-0 ${index + 1 < currentStep
                  ? 'bg-primary text-white'
                  : index + 1 === currentStep
                    ? 'bg-primary text-white shadow-md shadow-primary/30'
                    : 'bg-gray-100 text-gray-400'
                  }`}>
                  {index + 1 < currentStep ? '✓' : step.id}
                </div>
                {index < STEPS.length - 1 && (
                  <div className={`flex-1 h-0.5 rounded transition-all duration-500 ${index + 1 < currentStep ? 'bg-primary' : 'bg-gray-200'}`} />
                )}
              </React.Fragment>
            ))}
          </div>

          {/* Progress bar */}
          <div className="h-1 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {/* Step Content */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="p-8">
            {/* Step Header */}
            <div className="mb-7 pb-6 border-b border-gray-100">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-primary/5 border border-primary/10 mb-3">
                <span className="text-[10px] font-bold text-primary uppercase tracking-widest">
                  Paso {currentStep} de {STEPS.length} — {STEPS[currentStep - 1].description}
                </span>
              </div>
              <h2 className="text-xl font-black text-charcoal">
                {STEPS[currentStep - 1].title}
              </h2>
            </div>

            {errors.submit && (
              <div className="mb-6 p-4 bg-red-50 border-2 border-red-200 rounded-xl">
                <p className="text-sm font-bold text-red-600">{errors.submit}</p>
              </div>
            )}

            {/* Step 1: Shop Type Selection */}
            {currentStep === 1 && (
              <Step1ShopType
                selected={data.shopType}
                onSelect={(shopType: ShopType) => updateData({ shopType })}
                error={errors.shopType}
              />
            )}

            {/* Step 2: Shop Information */}
            {currentStep === 2 && (
              <Step2ShopInfo
                data={data}
                onUpdate={updateData}
                errors={errors}
              />
            )}

            {/* Step 3: Services Setup */}
            {currentStep === 3 && (
              <Step3Services
                currency={currencyOf(data)}
                shopType={data.shopType}
                services={data.services || []}
                onUpdate={(services: Service[]) => updateData({ services })}
                error={errors.services}
              />
            )}

            {/* Step 4: WhatsApp Setup */}
            {currentStep === 4 && (
              <Step5WhatsApp
                data={data}
                onUpdate={updateData}
                error={errors.whatsapp}
              />
            )}

            {/* Step 5: Plan Selection */}
            {currentStep === 5 && (
              <Step6Plan
                selectedPlan={data.plan}
                onSelect={(plan: 'SOLO' | 'TEAM' | 'BUSINESS') => updateData({ plan })}
                billingCycle={data.billingCycle}
                onBillingCycleChange={(billingCycle: 'monthly' | 'annual') => updateData({ billingCycle })}
                error={errors.plan}
              />
            )}
          </div>

          {/* Navigation Footer */}
          <div className="bg-gray-50 px-8 py-4 border-t border-gray-200 flex items-center justify-between">
            <button
              onClick={handleBack}
              disabled={!canGoBack || isLoading}
              className={`
                px-5 py-2.5 rounded-lg font-semibold transition-all
                ${canGoBack && !isLoading
                  ? 'bg-white border-2 border-gray-200 text-gray-700 hover:border-gray-300'
                  : 'bg-transparent text-gray-400 cursor-not-allowed'
                }
                flex items-center gap-2
              `}
            >
              <ChevronLeft className="h-4 w-4" />
              Atrás
            </button>

            {isLastStep ? (
              <button
                onClick={handleComplete}
                disabled={isLoading}
                className={`
                  px-6 py-2.5 rounded-lg font-semibold text-white
                  bg-gradient-to-r from-primary to-primary hover:from-primary-dark hover:to-primary
                  disabled:from-slate-400 disabled:to-slate-400 disabled:cursor-not-allowed
                  transition-all shadow-lg shadow-primary/20
                  flex items-center gap-2
                `}
              >
                {isLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Procesando...
                  </>
                ) : (
                  'Completar Configuración'
                )}
              </button>
            ) : (
              <div className="flex items-center gap-3">
                {currentStep === 4 && (
                  <button
                    onClick={handleNext}
                    className="px-4 py-2.5 text-sm text-gray-400 hover:text-gray-600 font-medium transition-colors"
                  >
                    Saltar
                  </button>
                )}
                <button
                  onClick={handleNext}
                  disabled={isLoading}
                  className={`
                    px-6 py-2.5 rounded-lg font-semibold text-white
                    bg-gradient-to-r from-primary to-primary hover:from-primary-dark hover:to-primary
                    disabled:from-slate-400 disabled:to-slate-400 disabled:cursor-not-allowed
                    transition-all shadow-lg shadow-primary/20
                    flex items-center gap-2
                  `}
                >
                  Siguiente
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Skip onboarding link */}
        <div className="mt-6 text-center">
          <button
            onClick={() => router.push('/dashboard')}
            className="text-sm text-gray-600 hover:text-charcoal font-medium transition-colors"
          >
            Completar más tarde →
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== STEP COMPONENTS ==================== */

function Step1ShopType({ selected, onSelect, error }: any) {
  return (
    <div>
      <div className="mb-6 p-4 bg-primary/5 border border-primary/20 rounded-xl">
        <p className="text-sm text-charcoal">
          Selecciona el tipo de negocio que mejor describe lo que haces. Esto nos ayuda a personalizar tu experiencia.
        </p>
      </div>

      <NicheSelector
        selectedValue={selected}
        onSelect={onSelect}
        size="lg"
        layout="grid"
      />

      {error && (
        <p className="mt-6 p-3 bg-red-50 border border-red-200 rounded-lg text-sm font-bold text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

function Step2ShopInfo({ data, onUpdate, errors }: any) {
  return (
    <div className="space-y-6">
      <div>
        <label className="flex items-center gap-2 text-sm font-bold text-charcoal mb-2">
          <span className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs">1</span>
          Nombre del Negocio *
        </label>
        <input
          type="text"
          value={data.shopName || ''}
          onChange={(e) => onUpdate({ shopName: e.target.value })}
          placeholder="Ej: Clínica Santa Elena"
          className={`
            w-full px-4 py-3 rounded-xl border-2 text-charcoal font-semibold
            ${errors.shopName ? 'border-red-300 focus:border-red-500' : 'border-gray-200 focus:border-primary'}
            focus:ring-0 transition-all
          `}
        />
        {errors.shopName && (
          <p className="mt-1 text-sm font-semibold text-red-600">{errors.shopName}</p>
        )}
      </div>

      <div>
        <label className="flex items-center gap-2 text-sm font-bold text-charcoal mb-2">
          <span className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs">2</span>
          Dirección *
        </label>
        <AddressAutocomplete
          value={data.shopAddress || ''}
          onChange={(address) => onUpdate({ shopAddress: address })}
          onPlaceSelect={(place) => onUpdate({
            shopAddress: place.address,
            shopLatitude: place.latitude,
            shopLongitude: place.longitude,
            shopPlaceId: place.placeId,
          })}
          placeholder="Calle, número y ciudad"
          error={errors.shopAddress}
        />
      </div>

      <div>
        <p className="flex items-center gap-2 text-sm font-bold text-charcoal mb-2">
          <span className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs">3</span>
          País y moneda
        </p>
        <CountryLocaleFields
          value={{
            country: data.country ?? guessLocaleFromBrowser().country,
            timezone: data.timezone ?? guessLocaleFromBrowser().timezone,
            currency: data.currency ?? guessLocaleFromBrowser().currency,
          }}
          onChange={(v) => onUpdate(v)}
          labelClassName="block text-xs font-semibold text-gray-600 mb-1"
          selectClassName="w-full px-3 py-3 rounded-xl border-2 border-gray-200 focus:border-primary focus:ring-0 text-charcoal font-semibold bg-white disabled:bg-gray-50 disabled:text-gray-500"
        />
        <p className="mt-2 text-xs text-gray-500">
          Con esto ajustamos el horario de los recordatorios, la moneda de tus precios y el formato de los teléfonos (por ejemplo {phoneExample(data.country ?? guessLocaleFromBrowser().country)}).
        </p>
      </div>

    </div>
  );
}

function Step3Services({ currency, shopType, services, onUpdate, error }: any) {
  // T24: moneda elegida en el paso anterior (o la de la clínica si ya existía).
  const missingPrice = (services as Service[]).filter((s) => !s.price).length;
  // Con servicios sin precio, los campos se enseñan ya abiertos.
  const [showAdjust, setShowAdjust] = React.useState(missingPrice > 0);
  const [showCustom, setShowCustom] = React.useState(false);
  const [customName, setCustomName] = React.useState('');
  const [customPrice, setCustomPrice] = React.useState(0);
  const [customDuration, setCustomDuration] = React.useState(30);

  const catalog = getCatalogForShopType(shopType);
  const categories = getCategoriesForShopType(shopType);
  const selectedNames = new Set((services as Service[]).map((s: Service) => s.name));

  const toggleService = (item: CatalogService) => {
    if (selectedNames.has(item.name)) {
      onUpdate((services as Service[]).filter((s: Service) => s.name !== item.name));
    } else {
      onUpdate([...services, catalogToService(item, currency)]);
    }
  };

  const handleUpdateService = (index: number, field: string, value: any) => {
    const updated = [...services];
    updated[index] = { ...updated[index], [field]: value };
    onUpdate(updated);
  };

  // Custom services = those not in the catalog
  const catalogNames = new Set(catalog.map((c: CatalogService) => c.name));
  const customServices = (services as Service[]).filter((s: Service) => !catalogNames.has(s.name));

  const handleAddCustom = () => {
    if (!customName.trim()) return;
    onUpdate([...services, { name: customName.trim(), type: 'CONSULTATION', price: customPrice, duration: customDuration }]);
    setCustomName('');
    setCustomPrice(0);
    setCustomDuration(30);
    setShowCustom(false);
  };

  const handleRemoveCustom = (name: string) => {
    onUpdate((services as Service[]).filter((s: Service) => s.name !== name));
  };

  const [siteUrl, setSiteUrl] = React.useState('');
  const [importing, setImporting] = React.useState(false);
  const [importMsg, setImportMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  // Importar desde la web de la clínica: añade lo que encuentra a la lista, sin quitar nada.
  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteUrl.trim()) return;
    setImporting(true);
    setImportMsg(null);
    try {
      const res = await fetch('/api/onboarding/import-site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: siteUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setImportMsg({ ok: false, text: data.error ?? 'No he podido leer esa web.' });
        return;
      }
      const existing = new Set((services as Service[]).map((x: Service) => x.name.trim().toLowerCase()));
      const fresh: Service[] = (data.services ?? [])
        .filter((x: { name: string }) => !existing.has(x.name.trim().toLowerCase()))
        .map((x: { name: string; price: number | null; durationMinutes: number | null }) => ({
          name: x.name.trim(), type: 'CONSULTATION', price: x.price ?? 0, duration: x.durationMinutes ?? 30,
        }));
      onUpdate([...services, ...fresh]);
      const noPrice = fresh.filter((x) => !x.price).length;
      setImportMsg({
        ok: fresh.length > 0,
        text: fresh.length === 0
          ? 'No he encontrado servicios nuevos en esa página. Prueba con la página de servicios o tarifas.'
          : `He añadido ${fresh.length} ${fresh.length === 1 ? 'servicio' : 'servicios'} de tu web.${noPrice ? ` ${noPrice} sin precio en la web: revísalos abajo.` : ' Revisa precios y duraciones abajo.'}`,
      });
    } catch {
      setImportMsg({ ok: false, text: 'Sin conexión. Vuelve a intentarlo.' });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div>
      <form onSubmit={handleImport} className="mb-5 p-4 bg-white border-2 border-primary/20 rounded-xl">
        <label htmlFor="site-url" className="block text-sm font-bold text-charcoal">¿Tienes web? IAEVA lee tus servicios por ti</label>
        <p className="text-xs text-gray-500 mt-0.5 mb-3">Pega la dirección de tu web (mejor la página de servicios o tarifas). Revisarás la lista antes de guardar.</p>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="site-url"
            type="text"
            inputMode="url"
            value={siteUrl}
            onChange={(e) => setSiteUrl(e.target.value)}
            placeholder="clinicasol.com/servicios"
            className="flex-1 px-3 py-2.5 rounded-lg border-2 border-gray-200 focus:border-primary focus:ring-0 text-sm"
          />
          <button type="submit" disabled={importing || !siteUrl.trim()} className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-white text-sm font-bold disabled:opacity-60">
            {importing ? <><Loader2 className="w-4 h-4 animate-spin" />Leyendo tu web…</> : 'Importar servicios'}
          </button>
        </div>
        {importMsg && (
          <p role="status" className={`text-sm mt-2 ${importMsg.ok ? 'text-emerald-700' : 'text-amber-700'}`}>{importMsg.text}</p>
        )}
      </form>

      <div className="mb-5 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
        <p className="text-sm text-emerald-900 font-medium">
          O selecciona los servicios que ofreces. Puedes ajustar precios y duraciones después.
        </p>
      </div>

      {/* Catalog by category */}
      <div className="space-y-5 mb-5">
        {categories.map((cat) => (
          <div key={cat}>
            <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2 ml-1">{cat}</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {catalog.filter(s => s.category === cat).map((item) => {
                const isSelected = selectedNames.has(item.name);
                return (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => toggleService(item)}
                    className={`flex items-center gap-3 p-3 rounded-xl border-2 transition-all text-left w-full ${
                      isSelected
                        ? 'border-primary bg-primary/5'
                        : 'border-gray-200 bg-gray-50 hover:border-gray-300'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${
                      isSelected ? 'bg-primary border-primary' : 'border-gray-300'
                    }`}>
                      {isSelected && <Check className="w-3 h-3 text-white" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-charcoal text-sm leading-tight">{item.name}</p>
                      <p className="text-xs text-gray-500">{catalogPrice(item, currency) > 0 && `${formatMoney(catalogPrice(item, currency), currency)} · `}{item.duration} min</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Custom service */}
      {showCustom ? (
        <div className="mb-4 p-4 bg-primary/5 rounded-xl border-2 border-primary/20 space-y-3">
          <input
            type="text"
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder="Nombre del servicio"
            className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 focus:border-primary focus:ring-0 text-sm"
          />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 mb-1 block">Precio ({currency})</label>
              <input
                type="number"
                min={0}
                step="any"
                placeholder="Sin precio"
                value={customPrice || ''}
                onChange={(e) => setCustomPrice(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 focus:border-primary focus:ring-0 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-600 mb-1 block">Duracion</label>
              <select
                value={customDuration}
                onChange={(e) => setCustomDuration(parseInt(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 focus:border-primary focus:ring-0 text-sm"
              >
                {DURATION_OPTIONS.map(d => <option key={d} value={d}>{d} min</option>)}
              </select>
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={handleAddCustom} disabled={!customName.trim()} className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary-dark disabled:opacity-50">Anadir</button>
            <button onClick={() => setShowCustom(false)} className="px-4 py-2 bg-white text-gray-600 border border-gray-200 rounded-lg text-sm font-semibold">Cancelar</button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setShowCustom(true)}
          className="w-full mb-4 px-4 py-3 border-2 border-dashed border-gray-200 rounded-xl text-gray-500 hover:border-primary/40 hover:text-primary text-sm font-semibold transition-all"
        >
          + Servicio personalizado
        </button>
      )}

      {/* Custom services list */}
      {customServices.length > 0 && (
        <div className="mb-4">
          <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2 ml-1">Personalizados</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {customServices.map((s: Service) => (
              <div
                key={s.name}
                className="flex items-center gap-3 p-3 rounded-xl border-2 border-primary bg-primary/5"
              >
                <div className="w-5 h-5 rounded border-2 bg-primary border-primary flex items-center justify-center shrink-0">
                  <Check className="w-3 h-3 text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-charcoal text-sm leading-tight">{s.name}</p>
                  <p className="text-xs text-gray-500">{s.price > 0 ? formatMoney(s.price, currency) : 'Sin precio'} · {s.duration} min</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveCustom(s.name)}
                  className="text-gray-400 hover:text-red-500 transition-colors shrink-0"
                  title="Eliminar"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Adjust prices section */}
      {services.length > 0 && (
        <div className="border-t border-gray-100 pt-4">
          <button
            onClick={() => setShowAdjust(!showAdjust)}
            className="flex items-center gap-2 text-xs font-bold text-gray-500 hover:text-primary transition-colors mb-3"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Ajustar precios y duraciones ({services.length} seleccionados)
          </button>

          {missingPrice > 0 && (
            <p className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
              {missingPrice === 1 ? 'Un servicio no tiene precio.' : `${missingPrice} servicios no tienen precio.`} Ponlo si quieres que el asistente lo diga; si lo dejas vacío, responderá que lo confirma la clínica.
            </p>
          )}

          {showAdjust && (
            <div className="space-y-2">
              {(services as Service[]).map((service: Service, index: number) => (
                <div key={service.name + index} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 p-3 bg-gray-50 rounded-xl border border-gray-100">
                  <p className="sm:flex-1 text-sm font-semibold text-charcoal sm:truncate min-w-0">{service.name}</p>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-gray-400">{currency}</span>
                      <input
                        type="number"
                        min={0}
                step="any"
                        placeholder="—"
                        aria-label={`Precio de ${service.name} en ${currency}`}
                        value={service.price || ''}
                        onChange={(e) => handleUpdateService(index, 'price', parseFloat(e.target.value) || 0)}
                        className="w-20 px-2 py-1.5 rounded-lg border border-gray-200 focus:border-primary focus:ring-0 text-sm text-center font-semibold"
                      />
                    </div>
                    <select
                      value={service.duration}
                      onChange={(e) => handleUpdateService(index, 'duration', parseInt(e.target.value))}
                      className="w-24 px-2 py-1.5 rounded-lg border border-gray-200 focus:border-primary focus:ring-0 text-sm font-semibold"
                    >
                      {DURATION_OPTIONS.map(d => <option key={d} value={d}>{d} min</option>)}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <p className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm font-bold text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

function Step5WhatsApp({ data, onUpdate, error }: any) {
  const [mode, setMode] = React.useState<'coexistence' | 'cloud_api' | null>(null);
  const [connectError, setConnectError] = React.useState('');
  const [connecting, setConnecting] = React.useState(false);

  const handleSuccess = async (result: { code: string; wabaId: string; phoneNumberId: string; featureType: 'coexistence' | 'cloud_api' }) => {
    setConnecting(true);
    setConnectError('');
    try {
      const res = await fetch('/api/whatsapp/embedded-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(result),
      });
      const json = await res.json();
      if (!res.ok) {
        setConnectError(json.error || 'Error al conectar');
        setConnecting(false);
        return;
      }
      onUpdate({
        whatsappVerified: true,
        whatsappPhone: json.phoneNumber,
        whatsappAccessToken: result.code,
        whatsappWabaId: result.wabaId,
        whatsappPhoneNumberId: result.phoneNumberId,
        whatsappReady: json.ready,
        whatsappSyncing: json.syncing,
      });
    } catch (e: any) {
      setConnectError(e.message || 'Error de conexión');
    } finally {
      setConnecting(false);
    }
  };

  const handleReset = () => {
    setConnectError('');
    setMode(null);
    onUpdate({
      whatsappPhone: '',
      whatsappVerified: false,
      whatsappReady: false,
      whatsappSyncing: false,
      whatsappAccessToken: undefined,
      whatsappWabaId: undefined,
      whatsappPhoneNumberId: undefined,
    });
  };

  const isConnected = data.whatsappVerified;

  return (
    <div className="space-y-5">
      <FacebookSDKScript />

      <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
        <p className="text-sm text-emerald-900 font-semibold mb-0.5">Conecta tu WhatsApp Business</p>
        <p className="text-sm text-emerald-800">
          Activa el chatbot y las citas automáticas conectando el número de WhatsApp de tu negocio.
        </p>
      </div>

      {isConnected ? (
        <div className="p-5 bg-green-50 border-2 border-green-300 rounded-xl space-y-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-green-500 rounded-full flex items-center justify-center shrink-0">
              <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <div className="flex-1">
              <p className="font-bold text-green-800 text-sm">WhatsApp conectado</p>
              <p className="text-xs text-green-700">{data.whatsappPhone}</p>
            </div>
            <button
              onClick={handleReset}
              className="text-xs text-green-600 hover:text-green-800 font-semibold"
            >
              Cambiar
            </button>
          </div>
          {data.whatsappSyncing && (
            <p className="text-xs text-emerald-700 bg-emerald-100/60 rounded-lg px-3 py-2">
              ⏳ Tu WhatsApp se está sincronizando con Meta. Tarda 4-6 horas la primera vez. Te avisaremos cuando esté listo — mientras tanto puedes seguir configurando todo lo demás.
            </p>
          )}
          {data.whatsappReady && (
            <p className="text-xs text-emerald-700 bg-emerald-100/60 rounded-lg px-3 py-2">
              ✅ ¡Listo! Tu bot ya puede responder mensajes.
            </p>
          )}
        </div>
      ) : (
        <>
          {(error || connectError) && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl">
              <p className="text-sm font-semibold text-red-600">{error || connectError}</p>
            </div>
          )}

          {mode === null && (
            <div className="space-y-3">
              <p className="text-sm font-semibold text-charcoal">¿Cómo quieres usar WhatsApp con IAEVA?</p>

              <button
                type="button"
                onClick={() => setMode('coexistence')}
                className="w-full p-4 border-2 border-emerald-200 rounded-xl text-left hover:border-emerald-400 hover:bg-emerald-50/50 transition"
              >
                <p className="text-sm font-bold text-charcoal mb-1">Mantener WhatsApp Business en mi teléfono</p>
                <p className="text-xs text-gray-600">
                  Sigues recibiendo mensajes en tu teléfono Y el bot responde automáticamente. Cuando contestes desde tu teléfono, el bot se calla. Recomendado.
                </p>
                <p className="text-xs text-amber-700 mt-1.5">⏱️ Tarda 4-6 horas en activarse la primera vez.</p>
              </button>

              <button
                type="button"
                onClick={() => setMode('cloud_api')}
                className="w-full p-4 border-2 border-gray-200 rounded-xl text-left hover:border-gray-400 hover:bg-gray-50 transition"
              >
                <p className="text-sm font-bold text-charcoal mb-1">Solo con IAEVA</p>
                <p className="text-xs text-gray-600">
                  El bot maneja TODO. Pierdes el acceso al WhatsApp Business app del teléfono para este número.
                </p>
                <p className="text-xs text-emerald-700 mt-1.5">⚡ Activación inmediata.</p>
              </button>
            </div>
          )}

          {mode !== null && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setMode(null)}
                className="text-xs text-gray-500 hover:text-gray-700"
              >
                ← Cambiar opción
              </button>
              <ConnectGuide mode={mode} />
              <EmbeddedSignupLauncher
                featureType={mode}
                onSuccess={handleSuccess}
                onError={(msg) => setConnectError(msg)}
                disabled={connecting}
                buttonClassName="w-full inline-flex items-center justify-center px-5 py-3 bg-emerald-600 text-white rounded-xl font-semibold hover:bg-emerald-700 transition disabled:opacity-50"
              />
            </div>
          )}

          <p className="text-xs text-gray-400 text-center">
            Este paso es opcional — puedes configurarlo después desde Ajustes.
          </p>
        </>
      )}
    </div>
  );
}

function Step6Plan({ selectedPlan, onSelect, billingCycle, onBillingCycleChange, error }: any) {
  return (
    <div>
      <div className="mb-5 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
        <p className="text-sm text-emerald-800 font-semibold">
          {TRIAL_DAYS} días gratis con todas las funciones. Sin permanencia.
        </p>
        <p className="text-xs text-emerald-700 mt-1">
          Elige tu plan y añade tu tarjeta en el siguiente paso. No te cobramos nada hasta que
          termine la prueba; después el cobro es automático. Si cancelas antes, no pagas nada.
        </p>
      </div>
      <PricingPlans
        mode="select"
        selectedPlan={selectedPlan}
        onSelect={onSelect}
        initialBillingCycle={billingCycle ?? 'monthly'}
        onBillingCycleChange={onBillingCycleChange}
        showDop={true}
        error={error}
      />
    </div>
  );
}
