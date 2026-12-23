import { useEffect, useRef, useState } from 'react';
import { MapplsMap, isSupported } from '@mapplsworld/maps-gl';
import '@mapplsworld/maps-gl/style.css';
import { DEFAULT_CENTER } from '../lib/mappls';
import type { FormattedApiError, SkateTrack } from '../types/app';

type Map2DViewProps = {
  apiKey: string;
  apiBase: string;
  track: SkateTrack | null;
  progressM: number;
  onError: (err: FormattedApiError) => void;
};

/**
 * Lightweight 2D map fallback / course overview using @mapplsworld/maps-gl.
 */
export function Map2DView({ apiKey, apiBase, track, progressM, onError }: Map2DViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapplsMap | null>(null);
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!containerRef.current || !apiKey) return;
    if (!isSupported()) {
      setWebglUnsupported(true);
      return;
    }
    setWebglUnsupported(false);

    const map = new MapplsMap(containerRef.current, {
      apiKey,
      apiBase,
      center: DEFAULT_CENTER,
      zoom: 15,
      style: 'auto',
      credit: 'auto',
    });
    mapRef.current = map;

    map.on('error', (e) => {
      onErrorRef.current({ code: e.code, message: e.message, status: e.status });
    });

    return () => {
      map.destroy();
      mapRef.current = null;
    };
  }, [apiKey, apiBase]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.clearShapes('skate-');
    map.clearMarkers('skate-');
    if (!track) return;

    const latLngs = track.points.map(([lng, lat]) => ({ lat, lng }));
    map.drawLine('skate-course', latLngs, { colour: '#0ea5e9', width: 6 });

    const first = latLngs[0];
    const last = latLngs[latLngs.length - 1];
    map.addMarker({ id: 'skate-start', location: first, kind: 'you', label: 'Start' });
    map.addMarker({ id: 'skate-finish', location: last, kind: 'destination', label: 'Finish' });
    map.fitBounds(latLngs, { padding: 72 });
  }, [track]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !track || track.points.length === 0) return;
    const ratio = track.totalLengthM > 0 ? Math.min(1, Math.max(0, progressM / track.totalLengthM)) : 0;
    const idx = Math.min(track.points.length - 1, Math.floor(ratio * (track.points.length - 1)));
    const pt = track.points[idx];
    map.addMarker({
      id: 'skate-skater',
      location: { lat: pt[1], lng: pt[0] },
      kind: 'pin',
      colour: '#f97316',
      label: 'Skater',
    });
  }, [track, progressM]);

  if (webglUnsupported) {
    return (
      <div className="map-fallback">
        <div className="map-fallback-card">
          <h3>WebGL Not Available</h3>
          <p>This browser cannot render the Mappls WebGL map.</p>
          <a href="https://mappls.world" target="_blank" rel="noopener noreferrer" className="mappls-inline-credit">
            © MAPPLS
          </a>
        </div>
      </div>
    );
  }

  return <div ref={containerRef} className="map-canvas" aria-label="Mappls World 2D Course Overview" />;
}
