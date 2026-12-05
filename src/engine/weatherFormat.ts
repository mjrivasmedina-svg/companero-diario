export interface WeatherDaySummary {
  date: string;
  weatherCode: number;
  condition: string;
  tempMaxC: number;
  tempMinC: number;
  precipProbMax: number;
}

export interface WeatherForecastPayload {
  locationName: string;
  latitude: number;
  longitude: number;
  timezone: string;
  currentTempC: number;
  currentWeatherCode: number;
  currentCondition: string;
  windKmh: number;
  today: WeatherDaySummary;
  tomorrow: WeatherDaySummary;
  spokenSummaryToday: string;
  spokenSummaryTomorrow: string;
}

export function describeWmoCode(code: number): string {
  const c = Math.round(Number(code));
  if (c === 0) return 'cielo despejado';
  if (c === 1) return 'mayormente despejado';
  if (c === 2) return 'parcialmente nublado';
  if (c === 3) return 'nublado';
  if (c === 45 || c === 48) return 'neblina';
  if (c === 51) return 'llovizna ligera';
  if (c === 53) return 'llovizna moderada';
  if (c === 55) return 'llovizna intensa';
  if (c === 56 || c === 57) return 'llovizna helada';
  if (c === 61) return 'lluvia ligera';
  if (c === 63) return 'lluvia moderada';
  if (c === 65) return 'lluvia fuerte';
  if (c === 66 || c === 67) return 'lluvia helada';
  if (c === 71 || c === 73 || c === 75 || c === 77) return 'nieve';
  if (c === 80 || c === 81 || c === 82) return 'chubascos';
  if (c === 85 || c === 86) return 'chubascos de nieve';
  if (c === 95 || c === 96 || c === 99) return 'tormenta eléctrica';
  return 'clima variable';
}

export function buildWeatherSummary(
  data: {
    locationName: string;
    currentTempC: number;
    currentCondition: string;
    today: Pick<WeatherDaySummary, 'condition' | 'tempMaxC' | 'tempMinC' | 'precipProbMax'>;
    tomorrow: Pick<WeatherDaySummary, 'condition' | 'tempMaxC' | 'tempMinC' | 'precipProbMax'>;
  },
  day: 'HOY' | 'MANANA'
): string {
  const place = data.locationName.trim() || 'tu zona';

  if (day === 'MANANA') {
    const maxT = Math.round(data.tomorrow.tempMaxC);
    const minT = Math.round(data.tomorrow.tempMinC);
    const prob = Math.round(data.tomorrow.precipProbMax);
    const rainNote =
      prob >= 60
        ? ` Hay ${prob} por ciento de probabilidad de lluvia, así que conviene llevar paraguas.`
        : prob >= 30
          ? ` Hay un ${prob} por ciento de probabilidad de lluvia.`
          : '';
    return `Para mañana en ${place} se espera ${data.tomorrow.condition}, con máxima de ${maxT} y mínima de ${minT} grados.${rainNote}`;
  }

  const nowT = Math.round(data.currentTempC);
  const maxT = Math.round(data.today.tempMaxC);
  const minT = Math.round(data.today.tempMinC);
  const prob = Math.round(data.today.precipProbMax);
  const rainNote =
    prob >= 30 ? `, con ${prob} por ciento de probabilidad de lluvia` : '';

  return `En ${place} hay ${nowT} grados ahora y ${data.currentCondition}. Hoy la máxima será de ${maxT} y la mínima de ${minT} grados${rainNote}.`;
}

export function parseOpenMeteoResponse(
  locationName: string,
  latitude: number,
  longitude: number,
  raw: Record<string, unknown>
): WeatherForecastPayload {
  const current = (raw.current || {}) as Record<string, unknown>;
  const daily = (raw.daily || {}) as Record<string, unknown>;

  const dates = Array.isArray(daily.time) ? (daily.time as string[]) : [];
  const codes = Array.isArray(daily.weather_code) ? (daily.weather_code as number[]) : [];
  const maxTemps = Array.isArray(daily.temperature_2m_max)
    ? (daily.temperature_2m_max as number[])
    : [];
  const minTemps = Array.isArray(daily.temperature_2m_min)
    ? (daily.temperature_2m_min as number[])
    : [];
  const precipProbs = Array.isArray(daily.precipitation_probability_max)
    ? (daily.precipitation_probability_max as number[])
    : [];

  const currentCode = Number(current.weather_code ?? codes[0] ?? 0);
  const currentTempC = Number(current.temperature_2m ?? maxTemps[0] ?? 20);
  const windKmh = Number(current.wind_speed_10m ?? 0);

  const buildDay = (idx: number): WeatherDaySummary => {
    const code = Number(codes[idx] ?? currentCode ?? 0);
    return {
      date: String(dates[idx] ?? ''),
      weatherCode: code,
      condition: describeWmoCode(code),
      tempMaxC: Number(maxTemps[idx] ?? currentTempC),
      tempMinC: Number(minTemps[idx] ?? currentTempC),
      precipProbMax: Number(precipProbs[idx] ?? 0),
    };
  };

  const today = buildDay(0);
  const tomorrow = buildDay(dates.length > 1 ? 1 : 0);
  const currentCondition = describeWmoCode(currentCode);

  const base = {
    locationName,
    latitude,
    longitude,
    timezone: String(raw.timezone ?? 'auto'),
    currentTempC,
    currentWeatherCode: currentCode,
    currentCondition,
    windKmh,
    today,
    tomorrow,
  };

  return {
    ...base,
    spokenSummaryToday: buildWeatherSummary(base, 'HOY'),
    spokenSummaryTomorrow: buildWeatherSummary(base, 'MANANA'),
  };
}

export interface WeatherResolveInput {
  city?: string;
  lat?: number;
  lon?: number;
  geoCity?: string;
  geoCountry?: string;
  geoLat?: number;
  geoLon?: number;
}

const DEFAULT_FALLBACK_LOCATION = {
  locationName: 'Santiago, Chile',
  latitude: -33.4489,
  longitude: -70.6693,
};

async function geocodeCityName(
  cityName: string
): Promise<{ locationName: string; latitude: number; longitude: number } | null> {
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    cityName
  )}&count=1&language=es&format=json`;
  const resp = await fetch(geoUrl, {
    headers: { 'User-Agent': 'CompaneroDiario/1.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    throw new Error(`Geocoding devolvió HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as {
    results?: Array<{
      name?: string;
      country?: string;
      latitude?: number;
      longitude?: number;
    }>;
  };
  const first = data.results?.[0];
  if (
    !first ||
    typeof first.latitude !== 'number' ||
    typeof first.longitude !== 'number'
  ) {
    return null;
  }
  const label = first.name
    ? first.country
      ? `${first.name}, ${first.country}`
      : first.name
    : cityName;
  return {
    locationName: label,
    latitude: first.latitude,
    longitude: first.longitude,
  };
}

export async function resolveWeatherForecast(
  input: WeatherResolveInput
): Promise<WeatherForecastPayload> {
  const cleanCity = (input.city || '').trim();
  let resolved: { locationName: string; latitude: number; longitude: number } | null = null;

  if (cleanCity) {
    resolved = await geocodeCityName(cleanCity);
    if (!resolved) {
      throw new Error(`No pude encontrar el clima para "${cleanCity}".`);
    }
  } else if (
    typeof input.lat === 'number' &&
    typeof input.lon === 'number' &&
    Number.isFinite(input.lat) &&
    Number.isFinite(input.lon) &&
    Math.abs(input.lat) <= 90 &&
    Math.abs(input.lon) <= 180
  ) {
    const nearGeo =
      typeof input.geoLat === 'number' &&
      typeof input.geoLon === 'number' &&
      Math.abs(input.geoLat - input.lat) < 0.4 &&
      Math.abs(input.geoLon - input.lon) < 0.4;
    const label = nearGeo
      ? input.geoCity || 'tu ubicación actual'
      : 'tu ubicación actual';
    resolved = {
      locationName: label,
      latitude: input.lat,
      longitude: input.lon,
    };
  } else if (
    typeof input.geoLat === 'number' &&
    typeof input.geoLon === 'number' &&
    Number.isFinite(input.geoLat) &&
    Number.isFinite(input.geoLon)
  ) {
    resolved = {
      locationName: input.geoCity || input.geoCountry || 'tu ubicación actual',
      latitude: input.geoLat,
      longitude: input.geoLon,
    };
  } else if (input.geoCity) {
    resolved = await geocodeCityName(input.geoCity).catch(() => null);
  }

  const target = resolved ?? DEFAULT_FALLBACK_LOCATION;

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${target.latitude}&longitude=${target.longitude}` +
    `&current=temperature_2m,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&forecast_days=2&timezone=auto`;

  const forecastResp = await fetch(forecastUrl, {
    headers: { 'User-Agent': 'CompaneroDiario/1.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (!forecastResp.ok) {
    throw new Error(`Open-Meteo devolvió HTTP ${forecastResp.status}`);
  }
  const rawForecast = (await forecastResp.json()) as Record<string, unknown>;
  return parseOpenMeteoResponse(
    target.locationName,
    target.latitude,
    target.longitude,
    rawForecast
  );
}

