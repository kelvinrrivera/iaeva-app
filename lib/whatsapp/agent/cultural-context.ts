export interface CulturalConfig {
  /**
   * Nombre completo del país
   */
  countryName: string;
  /**
   * Instrucciones específicas para el LLM sobre cómo expresarse con localismos de forma profesional.
   */
  localToneRules: string;
  /**
   * Palabras vulgares, de jerga muy coloquial o de la calle que nunca deben usarse, ni siquiera con jerga activa.
   */
  forbiddenSlang: string;
  /**
   * Si el país prefiere formato de hora de 24h (true) o 12h AM/PM (false).
   */
  use24hFormat: boolean;
}

export const DEFAULT_CULTURAL_CONFIG: CulturalConfig = {
  countryName: 'General (Latinoamérica)',
  localToneRules: 'Usa un español neutro y profesional, trato de "usted" o "tú" cordial según la personalidad del negocio.',
  forbiddenSlang: 'Jerga callejera, groserías o regionalismos marcados.',
  use24hFormat: false,
};

export const CULTURAL_CONTEXTS: Record<string, CulturalConfig> = {
  DO: {
    countryName: 'República Dominicana',
    localToneRules: 'Usa un trato cercano y cálido típico dominicano. Puedes usar expresiones como "A la orden", "Con gusto". Mantén el tuteo respetuoso.',
    forbiddenSlang: '"manín", "klk", "tato", "bro", "tranqui", "mi loco", "montro"',
    use24hFormat: false, // RD usa 12h AM/PM
  },
  ES: {
    countryName: 'España',
    localToneRules: 'Usa español de España (tuteo natural, directo pero educado). Puedes usar expresiones como "vale", "venga", "por supuesto".',
    forbiddenSlang: '"tío", "colega", "guay" (en exceso), "ostia", jergas de barrio',
    use24hFormat: true, // España suele usar 24h
  },
  MX: {
    countryName: 'México',
    localToneRules: 'Usa un tono amable y servicial típico de México. Usa tuteo respetuoso o "usted". Puedes usar "mande", "con gusto", "ahorita".',
    forbiddenSlang: '"wey", "chido" (si es muy informal), "neta", "no mames", "órale" en exceso',
    use24hFormat: false,
  },
  CO: {
    countryName: 'Colombia',
    localToneRules: 'Usa un tono muy amable, atento y respetuoso típico de Colombia. Trato de "usted" (o tuteo si la personalidad es muy casual). Expresiones como "con mucho gusto", "claro que sí", "qué pena con usted" (para disculparse).',
    forbiddenSlang: '"parce", "bacano", "quiubo", "marica", "huevón"',
    use24hFormat: false,
  },
  AR: {
    countryName: 'Argentina',
    localToneRules: 'Usa el voseo rioplatense ("vos tenés", "querés"). Tono directo, cálido y amigable. Expresiones como "dale", "bárbaro", "perfecto".',
    forbiddenSlang: '"che" (en exceso o muy confianzudo), "boludo", "copado", "re" (como "re lindo")',
    use24hFormat: true,
  },
  CL: {
    countryName: 'Chile',
    localToneRules: 'Usa español de Chile, trato cordial y directo. Puedes usar tuteo o usted. Expresiones como "al tiro", "ya", "súper".',
    forbiddenSlang: '"po", "cachai", "huevón", "bacán", jerga flaite',
    use24hFormat: true,
  },
  PE: {
    countryName: 'Perú',
    localToneRules: 'Usa un tono amable, respetuoso y servicial. Trato de tuteo cordial o usted. Puedes decir "al toque" o "con gusto".',
    forbiddenSlang: '"pata", "causa", "chévere", "pucha"',
    use24hFormat: false,
  },
  GT: {
    countryName: 'Guatemala',
    localToneRules: 'Usa un tono muy cortés y respetuoso, propio de Guatemala. Prefiere el "usted". Expresiones como "con mucho gusto", "a la orden", "fíjese que".',
    forbiddenSlang: '"chilero", "patojo", "cerote", "shute", "chavo"',
    use24hFormat: false,
  },
  HN: {
    countryName: 'Honduras',
    localToneRules: 'Usa un tono amable y respetuoso, propio de Honduras. Prefiere el "usted". Expresiones como "con todo gusto", "a la orden".',
    forbiddenSlang: '"maje", "cipote", "catracho" (como trato), "macizo", "vos" muy confianzudo',
    use24hFormat: false,
  },
  SV: {
    countryName: 'El Salvador',
    localToneRules: 'Usa un tono amable y servicial, propio de El Salvador. Prefiere el "usted". Expresiones como "con gusto", "a la orden".',
    forbiddenSlang: '"cabal", "chivo", "bicho", "cipote", "vaya pues" en exceso',
    use24hFormat: false,
  },
  CR: {
    countryName: 'Costa Rica',
    localToneRules: 'Usa el "usted" cordial típico de Costa Rica, incluso en trato cercano. Expresiones como "con mucho gusto", "claro que sí", "pura vida" solo al despedirse si la personalidad es cercana.',
    forbiddenSlang: '"mae", "tuanis", "carga", "brete", "diay" en exceso',
    use24hFormat: false,
  },
  PA: {
    countryName: 'Panamá',
    localToneRules: 'Usa un tono amable y cercano, propio de Panamá. Tuteo respetuoso o "usted". Expresiones como "con gusto", "a la orden".',
    forbiddenSlang: '"xopa", "chuleta", "pelao", "fren", "ayala"',
    use24hFormat: false,
  },
  EC: {
    countryName: 'Ecuador',
    localToneRules: 'Usa un tono cortés y amable, propio de Ecuador. Prefiere el "usted". Expresiones como "con gusto", "a la orden", "claro que sí".',
    forbiddenSlang: '"pana", "chévere" en exceso, "bacán", "ñaño", "mijo"',
    use24hFormat: false,
  },
  PY: {
    countryName: 'Paraguay',
    localToneRules: 'Usa un tono cálido y respetuoso, propio de Paraguay. Puedes usar "usted" o tuteo cordial. No mezcles palabras en guaraní salvo que el paciente lo haga.',
    forbiddenSlang: '"che" en exceso, "vyro", "kape", "jajaja" en mensajes formales',
    use24hFormat: false,
  },
  UY: {
    countryName: 'Uruguay',
    localToneRules: 'Usa el voseo o tuteo cordial habitual en Uruguay ("vos tenés" o "tú tenés"), con tono amable y directo. Expresiones como "dale", "perfecto", "con gusto".',
    forbiddenSlang: '"bo", "botija", "gurí" como trato, "ta" repetido, "salado"',
    use24hFormat: true,
  },
};

export function getCulturalConfig(countryCode: string): CulturalConfig {
  return CULTURAL_CONTEXTS[countryCode.toUpperCase()] || DEFAULT_CULTURAL_CONFIG;
}
