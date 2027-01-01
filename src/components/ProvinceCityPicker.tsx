import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/apiClient';

// Worker A — live parity (index-MERGED.js, dC picker + Lr geo client).
// Dataset SOURCE (proven, never invented): GET /geo/provinces (auth) ->
// {available, provinces: [{code, name}]}, GET /geo/cities?province=<JSON
// code> (auth) -> {available, cities: [{code, name}]}. Live public probe:
// GET /api/v1/geo/provinces without a token returns 401, matching the
// bundle's auth:true. When the dataset is unavailable the picker degrades
// to free-text inputs, exactly like live — no list is hard-coded here.

export const toLatinDigits = (value: string): string =>
  (value || '')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));

// Live eo(): Arabic Yeh/Kaf -> Persian, tabs stripped, trimmed.
export const normalizeGeoName = (value: string): string =>
  (value || '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\t/g, '')
    .trim();

const geoKey = (value: string) => normalizeGeoName(value).replace(/[\s\u200c]/g, '');

function matchedLocation(items: GeoItem[] | null, value: string, legacy = false) {
  const key = geoKey(value);
  if (!items || !key) return;
  const exact = items.filter(item => geoKey(item.name) === key);
  if (exact.length || !legacy) return exact.length === 1 ? exact[0] : undefined;
  // Older addresses saved only the part before the first hyphen.
  const short = items.filter(item => geoKey(item.name).split('-')[0] === key);
  return short.length === 1 ? short[0] : undefined;
}

export interface GeoItem {
  code: unknown;
  name: string;
}

export const geoApi = {
  provinces: async (): Promise<{ available: boolean; items: GeoItem[] }> => {
    const data = await apiRequest<{ available?: boolean; provinces?: GeoItem[] }>('/geo/provinces', {
      method: 'GET',
      auth: true,
    });
    return {
      available: !!(data as any)?.available,
      items: Array.isArray((data as any)?.provinces) ? (data as any).provinces : [],
    };
  },
  cities: async (provinceCode: unknown, signal?: AbortSignal): Promise<{ available: boolean; items: GeoItem[] }> => {
    const params = new URLSearchParams({ province: JSON.stringify(provinceCode) });
    const data = await apiRequest<{ available?: boolean; cities?: GeoItem[] }>(`/geo/cities?${params}`, {
      method: 'GET',
      auth: true,
      signal,
    });
    return {
      available: !!(data as any)?.available,
      items: Array.isArray((data as any)?.cities) ? (data as any).cities : [],
    };
  },
};

interface ProvinceCityPickerProps {
  required?: boolean;
  province: string;
  city: string;
  onProvinceChange: (value: string, fromList: boolean) => void;
  onCityChange: (value: string) => void;
  inputClassName: string;
  inputStyle?: React.CSSProperties;
  provinceId?: string;
  cityId?: string;
  labelClassName?: string;
  onProvinceNodeChange?: (node: GeoItem | null) => void;
  onCityNodeChange?: (node: GeoItem | null) => void;
}

export const ProvinceCityPicker: React.FC<ProvinceCityPickerProps> = ({
  province,
  city,
  onProvinceChange,
  onCityChange,
  inputClassName,
  inputStyle,
  provinceId,
  cityId,
  labelClassName,
  onProvinceNodeChange,
  onCityNodeChange,
  required,
}) => {
  const [provinces, setProvinces] = useState<GeoItem[] | null>(null);
  const [cityList, setCityList] = useState<{ province: GeoItem; cities: GeoItem[] } | null>(null);
  const hasProvinces = !!provinces?.length;
  const matchedProvince = matchedLocation(provinces, province);
  const cities = matchedProvince && cityList?.province === matchedProvince ? cityList.cities : null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await geoApi.provinces();
        if (!cancelled) setProvinces(res.available ? res.items : []);
      } catch {
        if (!cancelled) setProvinces([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!matchedProvince) return;
    const request = new AbortController();
    void geoApi.cities(matchedProvince.code, request.signal).then(result => {
      if (!request.signal.aborted) {
        setCityList({ province: matchedProvince, cities: result.available ? result.items : [] });
      }
    }).catch(() => {
      if (!request.signal.aborted) setCityList({ province: matchedProvince, cities: [] });
    });
    return () => request.abort();
  }, [matchedProvince]);

  const matchedCity = matchedLocation(cities, city, true);

  const handleProvinceSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    if (value === '') {
      onProvinceChange('', true);
      onProvinceNodeChange?.(null);
      return;
    }
    const node = (provinces || []).find((item) => JSON.stringify(item.code) === value);
    if (node) {
      onProvinceChange(normalizeGeoName(node.name), true);
      onProvinceNodeChange?.(node);
    }
  };

  const handleCitySelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    if (value === '') {
      onCityChange('');
      onCityNodeChange?.(null);
      return;
    }
    const node = (cities || []).find((item) => JSON.stringify(item.code) === value);
    if (node) {
      onCityChange(normalizeGeoName(node.name));
      onCityNodeChange?.(node);
    }
  };

  // A stale saved address must still let the buyer select a valid location.
  const provinceControl =
    !hasProvinces ? (
      <input
        id={provinceId} required={required}
        type="text"
        aria-label="استان"
        placeholder="استان"
        value={province}
        onChange={(e) => onProvinceChange(e.target.value, false)}
        className={inputClassName}
        style={inputStyle}
      />
    ) : (
      <select
        id={provinceId} required={required}
        aria-label="استان"
        value={matchedProvince ? JSON.stringify(matchedProvince.code) : ''}
        onChange={handleProvinceSelect}
        className={inputClassName}
        style={inputStyle}
      >
        <option value="">{province && !matchedProvince ? 'استان را دوباره انتخاب کنید' : 'استان'}</option>
        {(provinces || []).map((item) => (
          <option key={JSON.stringify(item.code)} value={JSON.stringify(item.code)}>
            {normalizeGeoName(item.name)}
          </option>
        ))}
      </select>
    );

  let cityControl: React.ReactNode;
  if (hasProvinces) {
    if (matchedProvince) {
      if (cities === null) {
        cityControl = (
          <select
            id={cityId} required={required}
            aria-label="شهر"
            value=""
            disabled
            onChange={() => {}}
            className={inputClassName}
            style={inputStyle}
          >
            <option value="">در حال بارگذاری شهرها…</option>
          </select>
        );
      } else if (!cities.length) {
        cityControl = (
          <input
            id={cityId} required={required}
            type="text"
            aria-label="شهر"
            placeholder="شهر *"
            value={city}
            onChange={(e) => onCityChange(e.target.value)}
            className={inputClassName}
            style={inputStyle}
          />
        );
      } else {
        cityControl = (
          <select
            id={cityId} required={required}
            aria-label="شهر"
            value={matchedCity ? JSON.stringify(matchedCity.code) : ''}
            onChange={handleCitySelect}
            className={inputClassName}
            style={inputStyle}
          >
            <option value="">{city && !matchedCity ? 'شهر را دوباره انتخاب کنید' : 'شهر *'}</option>
            {(cities || []).map((item) => (
              <option key={JSON.stringify(item.code)} value={JSON.stringify(item.code)}>
                {normalizeGeoName(item.name)}
              </option>
            ))}
          </select>
        );
      }
    } else {
      cityControl = (
        <select
          id={cityId} required={required}
          aria-label="شهر"
          value=""
          disabled
          onChange={() => {}}
          className={inputClassName}
          style={inputStyle}
        >
          <option value="">اول استان را انتخاب کنید</option>
        </select>
      );
    }
  } else {
    cityControl = (
      <input
        id={cityId} required={required}
        type="text"
        aria-label="شهر"
        placeholder="شهر *"
        value={city}
        onChange={(e) => onCityChange(e.target.value)}
        className={inputClassName}
        style={inputStyle}
      />
    );
  }

  if (labelClassName) {
    return (
      <>
        <div className="min-w-0"><label className={labelClassName} htmlFor={provinceId}>استان</label>{provinceControl}</div>
        <div className="min-w-0"><label className={labelClassName} htmlFor={cityId}>شهر</label>{cityControl}</div>
      </>
    );
  }

  return (
    <>
      {provinceId ? (
        <label htmlFor={provinceId} className="sr-only">
          استان
        </label>
      ) : null}
      {provinceControl}
      {cityId ? (
        <label htmlFor={cityId} className="sr-only">
          شهر
        </label>
      ) : null}
      {cityControl}
    </>
  );
};
