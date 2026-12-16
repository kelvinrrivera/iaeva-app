/** Ciudades de salida por país (las más pobladas), con su centro para buscar en un radio de 15 km. */
export type City = { country: string; city: string; lat: number; lng: number };

export const CITIES: readonly City[] = [
  { country: 'MX', city: 'Ciudad de México', lat: 19.4326, lng: -99.1332 },
  { country: 'MX', city: 'Guadalajara', lat: 20.6597, lng: -103.3496 },
  { country: 'MX', city: 'Monterrey', lat: 25.6866, lng: -100.3161 },
  { country: 'MX', city: 'Puebla', lat: 19.0414, lng: -98.2063 },
  { country: 'MX', city: 'Querétaro', lat: 20.5888, lng: -100.3899 },
  { country: 'CO', city: 'Bogotá', lat: 4.711, lng: -74.0721 },
  { country: 'CO', city: 'Medellín', lat: 6.2442, lng: -75.5812 },
  { country: 'CO', city: 'Cali', lat: 3.4516, lng: -76.532 },
  { country: 'CO', city: 'Barranquilla', lat: 10.9685, lng: -74.7813 },
  { country: 'CO', city: 'Bucaramanga', lat: 7.1193, lng: -73.1227 },
  { country: 'CL', city: 'Santiago', lat: -33.4489, lng: -70.6693 },
  { country: 'CL', city: 'Valparaíso', lat: -33.0472, lng: -71.6127 },
  { country: 'CL', city: 'Concepción', lat: -36.827, lng: -73.0503 },
  { country: 'CL', city: 'Antofagasta', lat: -23.6509, lng: -70.3975 },
  { country: 'CL', city: 'La Serena', lat: -29.9027, lng: -71.2519 },
  { country: 'AR', city: 'Buenos Aires', lat: -34.6037, lng: -58.3816 },
  { country: 'AR', city: 'Córdoba', lat: -31.4201, lng: -64.1888 },
  { country: 'AR', city: 'Rosario', lat: -32.9442, lng: -60.6505 },
  { country: 'AR', city: 'Mendoza', lat: -32.8895, lng: -68.8458 },
  { country: 'AR', city: 'La Plata', lat: -34.9214, lng: -57.9545 },
  { country: 'PE', city: 'Lima', lat: -12.0464, lng: -77.0428 },
  { country: 'PE', city: 'Arequipa', lat: -16.409, lng: -71.5375 },
  { country: 'PE', city: 'Trujillo', lat: -8.1091, lng: -79.0215 },
  { country: 'PE', city: 'Chiclayo', lat: -6.7714, lng: -79.8409 },
  { country: 'PE', city: 'Piura', lat: -5.1945, lng: -80.6328 },
];

/** Categorías de Google Maps (ids de DataForSEO) de las especialidades del spec. */
export const CATEGORIES = [
  'dentist', 'dental_clinic', 'physiotherapist', 'eye_care_center', 'dermatologist', 'medical_clinic',
  'psychologist', 'nutritionist',
] as const;
