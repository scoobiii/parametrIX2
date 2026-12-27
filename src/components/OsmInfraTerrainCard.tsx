import React, { useMemo, useRef, useState } from 'react';
import { ExternalLink, Globe, Loader2, MapPin, Mountain, Search, Upload } from 'lucide-react';
import type { ImportedCadModel } from '../types/cad';
import {
  CD1_OSASCO_OSM_REFERENCE,
  buildExternalGisMapLinks,
  buildFlatFallbackDemGrid,
  convertOsmInfraToCadModel,
  parseGeoJsonFeatures,
  parseOverpassElements,
  type DemElevationGrid,
} from '../kernel/osmTerrainInfraKernel';

interface OsmInfraTerrainCardProps {
  onLoadModelIntoViewport: (model: ImportedCadModel) => void;
  onStatusMessage?: (msg: string) => void;
}

interface NominatimSearchHit {
  name: string;
  lat: number;
  lon: number;
  type: string;
}

interface GisFetchResponse {
  demLive: boolean;
  demGrid: DemElevationGrid;
  overpassLive: boolean;
  mirrorUsed: string | null;
  mirrorErrors: string[];
  overpassElements: unknown[];
  error?: string;
}

export const OsmInfraTerrainCard: React.FC<OsmInfraTerrainCardProps> = ({
  onLoadModelIntoViewport,
  onStatusMessage,
}) => {
  const [lat, setLat] = useState(String(CD1_OSASCO_OSM_REFERENCE.lat));
  const [lon, setLon] = useState(String(CD1_OSASCO_OSM_REFERENCE.lon));
  const [radiusM, setRadiusM] = useState(String(CD1_OSASCO_OSM_REFERENCE.radiusM));
  const [vExag, setVExag] = useState('1.5');
  const [searchText, setSearchText] = useState('');
  const [searchHits, setSearchHits] = useState<NominatimSearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const [lastDemGrid, setLastDemGrid] = useState<DemElevationGrid | null>(null);
  const [statusLine, setStatusLine] = useState<string>(
    'Pronto: consulta relevo real Copernicus GLO-90 (DEM) + OpenStreetMap + Open Infrastructure Map (energia, subestações, dutos, telecom e vias).'
  );
  const [sourceFlags, setSourceFlags] = useState<{
    demLive: boolean | null;
    overpassLive: boolean | null;
    reliefM: number | null;
    countsLabel: string;
  }>({ demLive: null, overpassLive: null, reliefM: null, countsLabel: '' });

  const fileRef = useRef<HTMLInputElement | null>(null);

  const parsedLat = Number(lat);
  const parsedLon = Number(lon);
  const validCoords =
    Number.isFinite(parsedLat) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    Number.isFinite(parsedLon) &&
    parsedLon >= -180 &&
    parsedLon <= 180;

  const links = useMemo(
    () =>
      buildExternalGisMapLinks(
        validCoords ? parsedLat : CD1_OSASCO_OSM_REFERENCE.lat,
        validCoords ? parsedLon : CD1_OSASCO_OSM_REFERENCE.lon
      ),
    [validCoords, parsedLat, parsedLon]
  );

  const handleSearch = async () => {
    const q = searchText.trim();
    if (q.length < 3) {
      setStatusLine('Digite pelo menos 3 caracteres para buscar no OpenStreetMap (Nominatim).');
      return;
    }
    setSearchBusy(true);
    try {
      const resp = await fetch(`/api/gis/search?q=${encodeURIComponent(q)}`);
      const data = (await resp.json()) as { results?: NominatimSearchHit[]; error?: string };
      if (!resp.ok || !Array.isArray(data.results)) {
        setStatusLine(data.error || `Falha Nominatim HTTP ${resp.status}.`);
        setSearchHits([]);
      } else {
        setSearchHits(data.results);
        setStatusLine(`${data.results.length} resultado(s) encontrado(s) no OpenStreetMap.`);
      }
    } catch {
      setStatusLine('Falha de rede ao consultar /api/gis/search.');
      setSearchHits([]);
    } finally {
      setSearchBusy(false);
    }
  };

  const handleLoadTerrainAndOsm = async () => {
    if (!validCoords) {
      setStatusLine('Coordenadas WGS84 inválidas.');
      return;
    }
    const safeR = Math.min(1500, Math.max(100, Math.round(Number(radiusM) || 450)));
    const safeExag = Math.min(5, Math.max(0.5, Number(vExag) || 1.5));
    setBusy(true);
    setStatusLine('Consultando relevo Copernicus DEM + Overpass OSM / OpenInfraMap...');
    try {
      const resp = await fetch('/api/gis/osm-infra', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: parsedLat,
          lon: parsedLon,
          radiusM: safeR,
          gridSize: 8,
        }),
      });
      const data = (await resp.json()) as GisFetchResponse;
      if (!resp.ok || !data.demGrid) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setLastDemGrid(data.demGrid);
      const features = data.overpassLive
        ? parseOverpassElements({ elements: data.overpassElements }, parsedLat, parsedLon)
        : [];
      const conv = convertOsmInfraToCadModel({
        grid: data.demGrid,
        features,
        verticalExaggeration: safeExag,
        label: searchHits[0]?.name?.split(',')[0] || `Osasco / ${parsedLat.toFixed(4)}, ${parsedLon.toFixed(4)}`,
      });
      const countsLabel = `Edif=${conv.counts.buildings} · Vias=${conv.counts.roads} · Energia=${conv.counts.powerLines + conv.counts.substations} · Dutos=${conv.counts.pipelines} · Telecom=${conv.counts.telecom}`;
      setSourceFlags({
        demLive: data.demLive,
        overpassLive: data.overpassLive,
        reliefM: conv.elevationStats.reliefM,
        countsLabel,
      });
      const msg = data.overpassLive
        ? `DEM LIVE (Δ${conv.elevationStats.reliefM} m) + Overpass/OIM LIVE carregados no CAD 3D (${countsLabel}).`
        : `DEM ${data.demLive ? 'LIVE' : 'OFFLINE'} (Δ${conv.elevationStats.reliefM} m) carregado no CAD 3D. Overpass indisponível neste host (${data.mirrorErrors[0] ?? 'timeout'}) — use "Importar GeoJSON / Overpass JSON" para colar polígonos do Overpass Turbo/QGIS.`;
      setStatusLine(msg);
      onStatusMessage?.(msg);
      onLoadModelIntoViewport(conv.model);
    } catch (err) {
      setStatusLine(
        `Falha ao consultar GIS: ${err instanceof Error ? err.message : 'erro desconhecido'}.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleImportGeoOrOverpassFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !validCoords) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text) as Record<string, unknown>;
      const safeR = Math.min(1500, Math.max(100, Math.round(Number(radiusM) || 450)));
      const safeExag = Math.min(5, Math.max(0.5, Number(vExag) || 1.5));
      const features = Array.isArray(json.elements)
        ? parseOverpassElements(json, parsedLat, parsedLon)
        : parseGeoJsonFeatures(json, parsedLat, parsedLon, 'geojson-import');
      if (features.length === 0) {
        setStatusLine(`Nenhuma geometria válida encontrada em "${file.name}".`);
        return;
      }
      const grid =
        lastDemGrid ?? buildFlatFallbackDemGrid(parsedLat, parsedLon, safeR, 740, 8, 8);
      const conv = convertOsmInfraToCadModel({
        grid,
        features,
        verticalExaggeration: safeExag,
        label: file.name,
      });
      const countsLabel = `Edif=${conv.counts.buildings} · Vias=${conv.counts.roads} · Energia=${conv.counts.powerLines + conv.counts.substations} · Dutos=${conv.counts.pipelines} · Telecom=${conv.counts.telecom}`;
      setSourceFlags({
        demLive: grid.isLive,
        overpassLive: true,
        reliefM: conv.elevationStats.reliefM,
        countsLabel,
      });
      const msg = `"${file.name}" projetado sobre o terreno ${grid.isLive ? 'DEM LIVE' : 'plano offline'} (${countsLabel}).`;
      setStatusLine(msg);
      onStatusMessage?.(msg);
      onLoadModelIntoViewport(conv.model);
    } catch {
      setStatusLine(`Não foi possível ler "${file.name}" como JSON GeoJSON/Overpass.`);
    }
  };

  return (
    <div className="p-4 sm:p-5 rounded-xl bg-[#111722] border border-sky-500/25 space-y-4">
      <input
        ref={fileRef}
        type="file"
        accept=".json,.geojson,.osm"
        onChange={handleImportGeoOrOverpassFile}
        className="hidden"
        aria-label="Importar arquivo GeoJSON ou Overpass JSON"
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Mountain className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="font-semibold text-white">
              OpenStreetMap + Open Infrastructure Map + Terreno DEM Real
            </span>
            {sourceFlags.demLive !== null && (
              <span
                className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                  sourceFlags.demLive
                    ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                    : 'bg-amber-500/15 border-amber-400/30 text-amber-300'
                }`}
              >
                DEM: {sourceFlags.demLive ? `LIVE · Δ${sourceFlags.reliefM} m` : 'OFFLINE'}
              </span>
            )}
            {sourceFlags.overpassLive !== null && (
              <span
                className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                  sourceFlags.overpassLive
                    ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                    : 'bg-amber-500/15 border-amber-400/30 text-amber-300'
                }`}
              >
                Overpass/OIM: {sourceFlags.overpassLive ? 'LIVE' : 'TIMEOUT'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            Projeta edificações, vias, linhas de energia, subestações, dutos e telecom sobre o relevo
            real (Copernicus GLO-90 · SIRGAS 2000 UTM 23S). Mantém tag <span className="text-amber-300">UNVERIFIED</span> até RTK/as-built.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href={links.openStreetMapUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[34px] px-3 py-1.5 text-xs font-medium bg-[#141c28] hover:bg-[#1b2636] border border-white/12 text-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5 text-sky-400" />
            OpenStreetMap
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <a
            href={links.openInfraMapUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[34px] px-3 py-1.5 text-xs font-medium bg-[#141c28] hover:bg-[#1b2636] border border-amber-400/30 text-amber-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <MapPin className="w-3.5 h-3.5 text-amber-400" />
            OpenInfraMap
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <a
            href={links.overpassTurboUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[34px] px-3 py-1.5 text-xs font-medium bg-[#141c28] hover:bg-[#1b2636] border border-white/12 text-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            Overpass Turbo
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
        </div>
      </div>

      {/* Nominatim Search */}
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSearch();
          }}
          placeholder="Buscar endereço no OpenStreetMap (ex: Alberto Jackson Byington Osasco)..."
          className="flex-1 min-h-[38px] px-3 py-1.5 text-xs bg-[#0b1018] border border-white/12 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
        />
        <button
          type="button"
          onClick={handleSearch}
          disabled={searchBusy}
          className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium bg-[#141c28] hover:bg-[#1b2636] border border-white/12 text-slate-100 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {searchBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          Buscar OSM
        </button>
      </div>

      {searchHits.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {searchHits.slice(0, 4).map((h, idx) => (
            <button
              key={`${h.lat}-${h.lon}-${idx}`}
              type="button"
              onClick={() => {
                setLat(h.lat.toFixed(6));
                setLon(h.lon.toFixed(6));
                setSearchHits([]);
                setStatusLine(`Coordenadas definidas: ${h.name.slice(0, 80)}`);
              }}
              className="px-2.5 py-1 text-[11px] text-left bg-[#0b1018] hover:bg-[#172133] border border-white/10 rounded text-sky-200 cursor-pointer max-w-full truncate"
            >
              {h.name.slice(0, 62)} ({h.lat.toFixed(4)}, {h.lon.toFixed(4)})
            </button>
          ))}
        </div>
      )}

      {/* Coordinates + Actions */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <label className="space-y-1 text-[11px] text-slate-400">
          <span>Latitude (WGS84)</span>
          <input
            type="text"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
            className="w-full min-h-[36px] px-2.5 font-mono text-xs bg-[#0b1018] border border-white/12 rounded-lg text-slate-100"
          />
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">
          <span>Longitude (WGS84)</span>
          <input
            type="text"
            value={lon}
            onChange={(e) => setLon(e.target.value)}
            className="w-full min-h-[36px] px-2.5 font-mono text-xs bg-[#0b1018] border border-white/12 rounded-lg text-slate-100"
          />
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">
          <span>Raio (100–1500 m)</span>
          <input
            type="number"
            min={100}
            max={1500}
            value={radiusM}
            onChange={(e) => setRadiusM(e.target.value)}
            className="w-full min-h-[36px] px-2.5 font-mono text-xs bg-[#0b1018] border border-white/12 rounded-lg text-slate-100"
          />
        </label>
        <label className="space-y-1 text-[11px] text-slate-400">
          <span>Exagero vertical (×)</span>
          <input
            type="number"
            min={0.5}
            max={5}
            step={0.5}
            value={vExag}
            onChange={(e) => setVExag(e.target.value)}
            className="w-full min-h-[36px] px-2.5 font-mono text-xs bg-[#0b1018] border border-white/12 rounded-lg text-slate-100"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleLoadTerrainAndOsm}
          disabled={busy || !validCoords}
          className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-[#0091ff] hover:bg-[#0284c7] text-white rounded-lg inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mountain className="w-4 h-4" />}
          Carregar Terreno DEM + OSM / OpenInfraMap no CAD 3D
        </button>

        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={!validCoords}
          className="min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#141c28] hover:bg-[#1b2636] border border-white/12 text-slate-100 rounded-lg inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <Upload className="w-4 h-4 text-sky-400" />
          Importar GeoJSON / Overpass JSON
        </button>
      </div>

      <div className="text-xs font-mono text-slate-300 bg-[#0b1018] border border-white/10 rounded-lg px-3 py-2">
        {statusLine}
      </div>
    </div>
  );
};
