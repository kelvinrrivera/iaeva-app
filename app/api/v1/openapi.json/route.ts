import { NextResponse } from 'next/server';
import { buildOpenApi } from '@/lib/public-api/spec';

/** Especificación OpenAPI 3.1. Pública: no lleva datos de ninguna clínica. */
export const dynamic = 'force-static';

export function GET() {
  return NextResponse.json(buildOpenApi(), {
    headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' },
  });
}
