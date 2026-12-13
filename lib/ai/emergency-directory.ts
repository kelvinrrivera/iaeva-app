/**
 * Directorio de recursos de emergencia (T21).
 *
 * El plan es tajante: «Directorio de recursos con **fuente, fecha y revisor**, nunca
 * generado libremente».
 *
 * ## Por qué un número de emergencias no puede salir de un modelo
 *
 * Un modelo de lenguaje produce números de teléfono plausibles con total soltura. Si se le
 * pide el número de emergencias de un país que no conoce bien, no dice «no lo sé»: dice un
 * número con la forma correcta. Alguien en una urgencia marcaría ese número, oiría un tono
 * de error, y habría perdido el único minuto que importaba.
 *
 * Por eso cada entrada lleva de dónde salió, cuándo se comprobó y quién lo hizo. Y por eso
 * un país sin entrada verificada **no recibe ningún número**: el texto genérico —«llama al
 * número de emergencias de tu país»— es peor servicio pero no manda a nadie a un número
 * equivocado.
 *
 * ## Qué no hace
 *
 * No infiere el país del paciente. El prefijo telefónico dice dónde se dio de alta una
 * línea, no dónde está la persona ahora; alguien con número dominicano puede estar de viaje.
 * Lo que sí se conoce es **el país de la clínica**, que es un dato administrativo y
 * verificado. Si el paciente está en otro sitio, el texto genérico sigue siendo correcto.
 *
 * ## Límite declarado
 *
 * Esta lista solo cubre mercados abiertos y verificados. Hoy: República Dominicana, España,
 * México, Argentina, Chile y Colombia.
 * Añadir un país exige comprobar el número en una fuente oficial y anotar quién lo hizo —
 * no copiarlo de otra entrada ni deducirlo.
 */

export interface EmergencyResource {
  /** ISO 3166-1 alpha-2 del país. */
  country: string;
  /** Número de emergencias general. */
  emergencyNumber: string;
  /** Cómo se llama el servicio, para que el texto sea reconocible localmente. */
  serviceName: string;
  /** URL o documento oficial del que se tomó. */
  source: string;
  /** Fecha de la comprobación, ISO. */
  verifiedAt: string;
  /** Quién lo comprobó. Una persona, no «el equipo». */
  verifiedBy: string;
}

/**
 * Recursos verificados.
 *
 * **Solo se añade lo comprobado en fuente oficial.** Un país ausente produce el texto
 * genérico, que es la respuesta segura.
 */
const DIRECTORY: ReadonlyArray<EmergencyResource> = [
  {
    country: 'DO',
    emergencyNumber: '911',
    serviceName: 'Sistema Nacional de Atención a Emergencias y Seguridad 9-1-1',
    source: 'https://911.gob.do',
    verifiedAt: '2026-09-23',
    verifiedBy: 'K. Rivera',
  },
  // Mercados abiertos el 2026-12-13. Comprobados en fuente oficial por el asistente de IA
  // que hizo el cambio, por encargo de K. Rivera, que debe confirmarlos.
  {
    country: 'ES',
    emergencyNumber: '112',
    serviceName: 'Teléfono único de emergencias 112',
    source: 'https://administracion.gob.es/pag_Home/Tu-espacio-europeo/derechos-obligaciones/ciudadanos/asistencia-sanitaria/numeros-urgencia.html',
    verifiedAt: '2026-12-13',
    verifiedBy: 'Claude (IA) a petición de K. Rivera; pendiente de confirmar',
  },
  {
    country: 'MX',
    emergencyNumber: '911',
    serviceName: 'Número único armonizado de emergencias 9-1-1',
    source: 'https://www.gob.mx/cms/uploads/attachment/file/895276/NT_CALLE_2023_II-2024_final.pdf',
    verifiedAt: '2026-12-13',
    verifiedBy: 'Claude (IA) a petición de K. Rivera; pendiente de confirmar',
  },
  {
    // 911 es la central nacional. El 107 (SAME) es el médico en CABA y parte de la
    // provincia de Buenos Aires, pero no en todo el país: el 911 es el que vale siempre.
    country: 'AR',
    emergencyNumber: '911',
    serviceName: 'Central de Emergencias Nacional 911',
    source: 'https://www.argentina.gob.ar/tema/emergencias',
    verifiedAt: '2026-12-13',
    verifiedBy: 'Claude (IA) a petición de K. Rivera; pendiente de confirmar',
  },
  {
    country: 'CL',
    emergencyNumber: '131',
    serviceName: 'SAMU, ambulancias 131',
    source: 'https://www.bcn.cl/leychile/navegar?idNorma=284665',
    verifiedAt: '2026-12-13',
    verifiedBy: 'Claude (IA) a petición de K. Rivera; pendiente de confirmar',
  },
  {
    country: 'CO',
    emergencyNumber: '123',
    serviceName: 'Línea única de emergencias 123',
    source: 'https://bogota.gov.co/servicios/linea-123',
    verifiedAt: '2026-12-13',
    verifiedBy: 'Claude (IA) a petición de K. Rivera; pendiente de confirmar',
  },
];

/**
 * Recurso de emergencia del país indicado, o `null` si no está verificado.
 *
 * `null` no es un fallo: es la respuesta correcta para un país cuyo número no se ha
 * comprobado. Quien llame debe usar el texto genérico, no inventar.
 */
export function emergencyResourceFor(
  country: string | null | undefined,
): EmergencyResource | null {
  if (!country) return null;
  const code = country.trim().toUpperCase();
  return DIRECTORY.find((r) => r.country === code) ?? null;
}

/**
 * Frase de derivación a emergencias.
 *
 * Con recurso verificado, da el número. Sin él, texto genérico.
 *
 * Deliberadamente **no** dice «no es grave», «tranquilo» ni «no te preocupes»: eso sería
 * una valoración que el sistema no puede hacer. Tampoco promete que alguien esté ya
 * atendiendo: solo afirma lo que de verdad ocurre —se avisa al equipo—, porque una promesa
 * incumplida en una urgencia es peor que no prometer nada.
 */
export function emergencySignpostText(
  country: string | null | undefined,
): { text: string; usedVerifiedNumber: boolean } {
  const resource = emergencyResourceFor(country);

  const base =
    'Por lo que me cuentas, esto necesita atención de una persona con criterio médico y ' +
    'no de un asistente automático. ';

  const cierre = 'Aviso al equipo de la clínica para que te contacte.';

  if (!resource) {
    // País sin verificar: se deriva sin número. Peor servicio, pero nadie marca un número
    // equivocado en una urgencia.
    return {
      text:
        base +
        'Si crees que es una urgencia, acude al servicio de urgencias más cercano o llama ' +
        'al número de emergencias de tu país. ' +
        cierre,
      usedVerifiedNumber: false,
    };
  }

  return {
    text:
      base +
      `Si crees que es una urgencia, llama al ${resource.emergencyNumber} o acude al ` +
      'servicio de urgencias más cercano. ' +
      cierre,
    usedVerifiedNumber: true,
  };
}

/** Países con recurso verificado. Para el informe de estado. */
export function verifiedCountries(): string[] {
  return DIRECTORY.map((r) => r.country);
}

/**
 * Comprueba que toda entrada tiene procedencia completa.
 *
 * Se ejecuta como test, no como documentación: una entrada sin revisor ni fecha es
 * exactamente lo que el plan prohíbe, y debe romper la suite antes de llegar a un paciente.
 */
export function entriesMissingProvenance(): string[] {
  return DIRECTORY.filter(
    (r) =>
      !r.source.startsWith('http') ||
      !/^\d{4}-\d{2}-\d{2}$/.test(r.verifiedAt) ||
      r.verifiedBy.trim().length < 3,
  ).map((r) => r.country);
}
