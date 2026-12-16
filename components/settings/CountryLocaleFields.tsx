'use client';

/**
 * País, zona horaria y moneda de la clínica. Lo usan el alta y Ajustes › Negocio.
 *
 * Al cambiar de país se proponen su primera zona horaria y su moneda; la clínica puede
 * cambiar después la moneda (p. ej. a USD) o la zona si el país tiene varias. El
 * servidor vuelve a comprobarlo todo con `resolveShopLocale`.
 */
import { COUNTRIES, SHOP_CURRENCIES, countryConfig } from '@/lib/localization/countries';

export interface LocaleValue {
  country: string;
  timezone: string;
  currency: string;
}

const CURRENCY_NAMES: Record<string, string> = {
  DOP: 'Peso dominicano (DOP)',
  MXN: 'Peso mexicano (MXN)',
  COP: 'Peso colombiano (COP)',
  ARS: 'Peso argentino (ARS)',
  CLP: 'Peso chileno (CLP)',
  GTQ: 'Quetzal (GTQ)',
  HNL: 'Lempira (HNL)',
  CRC: 'Colón costarricense (CRC)',
  PEN: 'Sol peruano (PEN)',
  PYG: 'Guaraní (PYG)',
  UYU: 'Peso uruguayo (UYU)',
  EUR: 'Euro (EUR)',
  USD: 'Dólar estadounidense (USD)',
};

interface Props {
  value: LocaleValue;
  onChange: (next: LocaleValue) => void;
  /** Clases del <select>, para encajar con el formulario que lo contiene. */
  selectClassName?: string;
  labelClassName?: string;
  /** Aviso si la clínica ya tiene precios: cambiar de moneda no los convierte. */
  hasPrices?: boolean;
}

export function CountryLocaleFields({ value, onChange, selectClassName = '', labelClassName = '', hasPrices }: Props) {
  const cfg = countryConfig(value.country);
  const currencies = [cfg.currency, ...SHOP_CURRENCIES.filter((c) => c !== cfg.currency && (c === 'USD' || c === value.currency))];

  const changeCountry = (code: string) => {
    const next = countryConfig(code);
    onChange({
      country: next.code,
      timezone: next.timezones[0].id,
      currency: value.currency === 'USD' ? 'USD' : next.currency,
    });
  };

  return (
    <div className="@container"><div className="grid gap-4 @xl:grid-cols-3">
      <div>
        <label htmlFor="locale-country" className={labelClassName}>País</label>
        <select
          id="locale-country"
          className={selectClassName}
          value={cfg.code}
          onChange={(e) => changeCountry(e.target.value)}
        >
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>{c.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="locale-timezone" className={labelClassName}>Zona horaria</label>
        <select
          id="locale-timezone"
          className={selectClassName}
          value={cfg.timezones.some((t) => t.id === value.timezone) ? value.timezone : cfg.timezones[0].id}
          onChange={(e) => onChange({ ...value, country: cfg.code, timezone: e.target.value })}
          disabled={cfg.timezones.length === 1}
        >
          {cfg.timezones.map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="locale-currency" className={labelClassName}>Moneda de tus precios</label>
        <select
          id="locale-currency"
          className={selectClassName}
          value={value.currency}
          onChange={(e) => onChange({ ...value, country: cfg.code, currency: e.target.value })}
        >
          {currencies.map((c) => (
            <option key={c} value={c}>{CURRENCY_NAMES[c] ?? c}</option>
          ))}
        </select>
        {hasPrices && (
          <p className="mt-1 text-xs text-gray-500">Cambiar la moneda no convierte los precios que ya tienes: revísalos después.</p>
        )}
      </div>
    </div></div>
  );
}
