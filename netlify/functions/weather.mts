import type { Config, Context } from '@netlify/functions';
import { resolveWeatherForecast } from '../../src/engine/weatherFormat.ts';

function parseFiniteCoord(value: string | null): number | undefined {
  if (!value) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    const url = new URL(req.url);
    const city = url.searchParams.get('city') || undefined;
    const lat = parseFiniteCoord(url.searchParams.get('lat'));
    const lon = parseFiniteCoord(url.searchParams.get('lon'));

    const payload = await resolveWeatherForecast({
      city,
      lat,
      lon,
      geoCity: context.geo?.city,
      geoCountry: context.geo?.country?.name,
      geoLat: context.geo?.latitude,
      geoLon: context.geo?.longitude,
    });

    return Response.json(payload, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'No pude consultar el pronóstico del tiempo.';
    const status = message.includes('No pude encontrar el clima') ? 404 : 502;
    return Response.json(
      { error: message },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  }
};

export const config: Config = {
  path: '/api/weather',
  method: ['GET'],
};
