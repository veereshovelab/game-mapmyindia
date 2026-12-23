import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  Flag,
  Info,
  KeyRound,
  Map as MapIcon,
  Pause,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { PlaceSummary } from '@mapplsworld/sdk';
import { ApiKeyModal } from './components/ApiKeyModal';
import { LegalModal } from './components/LegalModal';
import { Map2DView } from './components/Map2DView';
import { Skate3DCanvas, type TouchControlState } from './components/Skate3DCanvas';
import {
  BASE_STORAGE_KEY,
  BEST_SCORES_STORAGE_KEY,
  DEFAULT_CENTER,
  KEY_STORAGE_KEY,
  SKATE_COURSES,
  createMapplsSdkClient,
  decodeRouteCoordinates,
  extractPlaceSuggestions,
  formatMapplsError,
  formatRaceTime,
  loadInitialCredentials,
} from './lib/mappls';
import { buildSkateTrack } from './lib/skateTrack';
import { unlockGameAudio } from './lib/soundEffects';
import type {
  CustomStop,
  FormattedApiError,
  GameStatus,
  LightingMode,
  LiveStats3D,
  QualitySetting,
  SkateCameraMode,
  SkateCoursePreset,
  SkateHudState,
  SkateTrack,
  ViewMode,
  WeatherMode,
} from './types/app';

type BestScoreMap = Record<string, { score: number; timeS: number }>;

function loadBestScores(): BestScoreMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(BEST_SCORES_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as BestScoreMap) : {};
  } catch {
    return {};
  }
}

export function App() {
  const initial = useMemo(() => loadInitialCredentials(), []);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [apiBase, setApiBase] = useState(initial.apiBase);
  const [keySource, setKeySource] = useState<'env' | 'storage' | 'none'>(initial.source);
  const [keyModalOpen, setKeyModalOpen] = useState(!initial.apiKey);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>('3d');
  // Default to 3rd-person POV ('chase') with the uploaded skater + skateboard GLB models
  const [cameraMode, setCameraMode] = useState<SkateCameraMode>('chase');
  const [characterUrl, setCharacterUrl] = useState('/models/donald_trump.glb');
  const [boardUrl, setBoardUrl] = useState('/models/skateboard.glb');
  const [gameStatus, setGameStatus] = useState<GameStatus>('menu');
  const [activeCourseId, setActiveCourseId] = useState<string>('church-street');
  const [track, setTrack] = useState<SkateTrack | null>(null);
  const [runSeq, setRunSeq] = useState(0);
  const [bestScores, setBestScores] = useState<BestScoreMap>(() => loadBestScores());
  const [isNewBest, setIsNewBest] = useState(false);

  // Custom street builder state
  const [customStart, setCustomStart] = useState<CustomStop | null>(null);
  const [customEnd, setCustomEnd] = useState<CustomStop | null>(null);
  const [searchField, setSearchField] = useState<'start' | 'end' | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const searchAbortRef = useRef<AbortController | null>(null);

  // HUD state
  const [hud, setHud] = useState<SkateHudState>({
    score: 0,
    dollars: 0,
    combo: 1,
    maxCombo: 1,
    speedKmh: 0,
    boost: 100,
    progressM: 0,
    totalLengthM: 0,
    elapsedS: 0,
    coinsCollected: 0,
    totalCoins: 0,
    potholesHit: 0,
    tricksLanded: 0,
    airborne: false,
    lastEventText: null,
  });

  // 3D Quality & Environment
  const [quality, setQuality] = useState<QualitySetting>('auto');
  const [lowEndMode, setLowEndMode] = useState(false);
  const [lighting, setLighting] = useState<LightingMode>('day');
  const [solarHour, setSolarHour] = useState<number | null>(null);
  const [weather, setWeather] = useState<WeatherMode>('clear');
  const [soundMuted, setSoundMuted] = useState(false);
  const [liveStats3D, setLiveStats3D] = useState<LiveStats3D | null>(null);

  const [apiError, setApiError] = useState<FormattedApiError | null>(null);

  const touchControlsRef = useRef<TouchControlState>({
    left: false,
    right: false,
    boost: false,
    brake: false,
    jumpQueued: false,
  });

  const client = useMemo(() => {
    if (!apiKey) return null;
    return createMapplsSdkClient(apiKey, apiBase);
  }, [apiKey, apiBase]);

  // Global shortcuts: C toggles camera POV/Chase, P/Esc pauses/resumes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyC') {
        setCameraMode((m) => (m === 'pov' ? 'chase' : 'pov'));
      } else if (e.code === 'KeyP' || e.code === 'Escape') {
        setGameStatus((st) => (st === 'playing' ? 'paused' : st === 'paused' ? 'playing' : st));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Debounced autosuggest for custom Bengaluru footpath search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!client || !searchField || trimmed.length < 2) {
      searchAbortRef.current?.abort();
      setSuggestions([]);
      setSearching(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearching(true);
      try {
        const res = await client.search.autosuggest(
          { q: trimmed, near: DEFAULT_CENTER, limit: 6 },
          { signal: ctrl.signal },
        );
        setSuggestions(extractPlaceSuggestions(res.items));
      } catch (err) {
        const f = formatMapplsError(err);
        if (f.code !== 'aborted') setApiError(f);
      } finally {
        setSearching(false);
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [client, searchField, searchQuery]);

  const handleSaveCredentials = (newKey: string, newBase: string, rememberInBrowser: boolean) => {
    setApiKey(newKey);
    setApiBase(newBase);
    setKeySource(rememberInBrowser ? 'storage' : 'none');
    setApiError(null);
    setKeyModalOpen(false);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(BASE_STORAGE_KEY, newBase);
      if (rememberInBrowser) window.localStorage.setItem(KEY_STORAGE_KEY, newKey);
      else window.localStorage.removeItem(KEY_STORAGE_KEY);
    }
  };

  const handleClearSavedKey = () => {
    setApiKey('');
    setKeySource('none');
    setTrack(null);
    setGameStatus('menu');
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(KEY_STORAGE_KEY);
    }
  };

  const loadCourseRoute = useCallback(
    async (
      courseId: string,
      title: string,
      origin: { lat: number; lng: number },
      destination: { lat: number; lng: number },
    ) => {
      if (!client) {
        setKeyModalOpen(true);
        return;
      }
      setApiError(null);
      setIsNewBest(false);
      setActiveCourseId(courseId);
      setGameStatus('loading_route');

      try {
        const res = await client.routes.directions({
          origin,
          destination,
          profile: 'walk',
          alternatives: false,
        });
        const route = res.routes[0];
        if (!route) {
          throw new Error('No walkable footpath route found between those points.');
        }
        const coords = decodeRouteCoordinates(route.geometry);
        const built = buildSkateTrack(title, coords);
        setTrack(built);
        setRunSeq((n) => n + 1);
        setGameStatus('ready');
      } catch (err) {
        setApiError(formatMapplsError(err));
        setGameStatus('menu');
      }
    },
    [client],
  );

  const handleSelectPresetCourse = (course: SkateCoursePreset) => {
    void loadCourseRoute(course.id, course.name, course.origin.location, course.destination.location);
  };

  const handleStartCustomCourse = () => {
    if (!customStart || !customEnd) return;
    const id = `custom:${customStart.label}->${customEnd.label}`;
    void loadCourseRoute(
      id,
      `${customStart.label} → ${customEnd.label}`,
      customStart.location,
      customEnd.location,
    );
  };

  const handleFinishRun = useCallback(
    (finalHud: SkateHudState) => {
      setGameStatus('finished');
      setBestScores((prev) => {
        const existing = prev[activeCourseId];
        if (!existing || finalHud.score > existing.score) {
          setIsNewBest(true);
          const next: BestScoreMap = {
            ...prev,
            [activeCourseId]: { score: finalHud.score, timeS: finalHud.elapsedS },
          };
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(BEST_SCORES_STORAGE_KEY, JSON.stringify(next));
          }
          return next;
        }
        setIsNewBest(false);
        return prev;
      });
    },
    [activeCourseId],
  );

  const handleRestartRun = () => {
    unlockGameAudio();
    setIsNewBest(false);
    // Regenerate random road potholes for each new run
    setTrack((prev) => (prev ? buildSkateTrack(prev.title, prev.points) : null));
    setRunSeq((n) => n + 1);
    setGameStatus('playing');
  };

  const progressPct =
    hud.totalLengthM > 0 ? Math.min(100, Math.round((hud.progressM / hud.totalLengthM) * 100)) : 0;

  return (
    <div className="app-shell">
      {/* Top Floating Bar */}
      <header className="top-bar">
        <div className="top-bar-left">
          <button
            type="button"
            className="brand-badge clickable"
            onClick={() => setGameStatus('menu')}
            title="Open Bengaluru Skate Courses"
          >
            <span className="brand-dot" />
            <strong>NammaSkate 3D</strong>
            <span className="brand-sub">Bengaluru Footpath Skater</span>
          </button>

          {track && (gameStatus === 'playing' || gameStatus === 'paused') && (
            <button
              type="button"
              className="icon-pill-btn"
              onClick={() => setGameStatus((st) => (st === 'playing' ? 'paused' : 'playing'))}
              title="Pause / Resume (P)"
            >
              {gameStatus === 'playing' ? <Pause size={16} /> : <Play size={16} />}
            </button>
          )}
        </div>

        <div className="top-bar-right">
          {viewMode === '3d' && (
            <button
              type="button"
              className="key-pill-btn"
              onClick={() => setCameraMode((m) => (m === 'chase' ? 'pov' : 'chase'))}
              title="Switch camera angle (C)"
            >
              <Camera size={15} />
              <span>{cameraMode === 'chase' ? '3rd-Person POV' : '1st-Person POV'}</span>
            </button>
          )}

          <div className="mode-switch" role="group" aria-label="View dimension">
            <button
              type="button"
              className={`mode-btn ${viewMode === '3d' ? 'active' : ''}`}
              onClick={() => setViewMode('3d')}
            >
              <Box size={15} />
              3D
            </button>
            <button
              type="button"
              className={`mode-btn ${viewMode === '2d' ? 'active' : ''}`}
              onClick={() => setViewMode('2d')}
            >
              <MapIcon size={15} />
              2D
            </button>
          </div>

          <button
            type="button"
            className={`icon-pill-btn ${!soundMuted ? 'active-pill' : ''}`}
            onClick={() => {
              const nextMuted = !soundMuted;
              if (!nextMuted) unlockGameAudio();
              setSoundMuted(nextMuted);
            }}
            title={soundMuted ? 'Unmute Pothole SFX' : 'Mute Pothole SFX'}
            aria-label={soundMuted ? 'Unmute SFX' : 'Mute SFX'}
          >
            {soundMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>

          <button
            type="button"
            className={`icon-pill-btn ${settingsOpen ? 'active-pill' : ''}`}
            onClick={() => setSettingsOpen((v) => !v)}
            title="3D Quality, Weather & Time"
            aria-label="3D Settings"
          >
            <SlidersHorizontal size={16} />
          </button>

          <button
            type="button"
            className={`key-pill-btn ${!apiKey ? 'missing' : ''}`}
            onClick={() => setKeyModalOpen(true)}
          >
            <KeyRound size={15} />
            <span>{apiKey ? 'Key Set' : 'Add mpk_'}</span>
          </button>

          <button
            type="button"
            className="icon-pill-btn"
            onClick={() => setLegalModalOpen(true)}
            title="Attribution & Legal Notices"
            aria-label="Attribution and Legal Notices"
          >
            <Info size={16} />
          </button>
        </div>
      </header>

      {/* Error Toast */}
      {apiError && (
        <div className="error-toast" role="alert">
          <AlertCircle size={16} />
          <div className="error-toast-body">
            <strong>{apiError.code}</strong>
            <span>{apiError.message}</span>
          </div>
          <button type="button" className="ghost-icon-btn" onClick={() => setApiError(null)} aria-label="Dismiss error">
            <X size={15} />
          </button>
        </div>
      )}

      {/* Viewport */}
      <main className="viewport">
        {!apiKey ? (
          <div className="map-fallback">
            <div className="map-fallback-card">
              <h3>NammaSkate 3D — Connect Key</h3>
              <p>
                Enter your <strong>publishable key</strong> (<code>mpk_...</code>) from{' '}
                <a href="https://developers.mappls.world/console" target="_blank" rel="noopener noreferrer">
                  developers.mappls.world/console
                </a>{' '}
                to skate real Bengaluru footpaths in 3D.
              </p>
              <div className="fallback-actions">
                <button type="button" className="btn-primary" onClick={() => setKeyModalOpen(true)}>
                  Enter Publishable Key
                </button>
                <a href="https://mappls.world" target="_blank" rel="noopener noreferrer" className="mappls-inline-credit">
                  © MAPPLS
                </a>
              </div>
            </div>
          </div>
        ) : viewMode === '3d' ? (
          <Skate3DCanvas
            apiKey={apiKey}
            apiBase={apiBase}
            track={track}
            gameStatus={gameStatus}
            runSeq={runSeq}
            cameraMode={cameraMode}
            characterUrl={characterUrl}
            boardUrl={boardUrl}
            quality={quality}
            lowEndMode={lowEndMode}
            lighting={lighting}
            solarHour={solarHour}
            weather={weather}
            soundMuted={soundMuted}
            touchControlsRef={touchControlsRef}
            onHudUpdate={setHud}
            onFinishRun={handleFinishRun}
            onStatsUpdate={setLiveStats3D}
            onUnsupported={() => setViewMode('2d')}
            onLowerQualitySuggestion={() => {
              setLowEndMode(true);
              setQuality('low');
            }}
            onError={setApiError}
          />
        ) : (
          <Map2DView
            apiKey={apiKey}
            apiBase={apiBase}
            track={track}
            progressM={hud.progressM}
            onError={setApiError}
          />
        )}

        {/* Active Gameplay HUD */}
        {(gameStatus === 'playing' || gameStatus === 'paused') && track && (
          <>
            <div className="game-hud-top">
              <div className="hud-stat dollars">
                <span>DOLLARS</span>
                <strong>${hud.dollars.toLocaleString()}</strong>
              </div>
              <div className="hud-stat">
                <span>SCORE</span>
                <strong>{hud.score.toLocaleString()}</strong>
              </div>
              <div className="hud-stat accent">
                <span>COMBO</span>
                <strong>{hud.combo}x</strong>
              </div>
              <div className="hud-stat">
                <span>SPEED</span>
                <strong>{hud.speedKmh} km/h</strong>
              </div>
              <div className="hud-stat">
                <span>POTHOLES</span>
                <strong>{hud.potholesHit}</strong>
              </div>
              <div className="hud-stat">
                <span>TIME</span>
                <strong>{formatRaceTime(hud.elapsedS)}</strong>
              </div>
              <div className="hud-bar-col">
                <div className="hud-bar-label">
                  <span>BOOST</span>
                  <span>{hud.boost}%</span>
                </div>
                <div className="hud-bar-track">
                  <div className="hud-bar-fill boost" style={{ width: `${hud.boost}%` }} />
                </div>
              </div>
              <div className="hud-bar-col">
                <div className="hud-bar-label">
                  <span>{track.title}</span>
                  <span>{progressPct}%</span>
                </div>
                <div className="hud-bar-track">
                  <div className="hud-bar-fill progress" style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            </div>

            {hud.lastEventText && (
              <div className="trick-popup" role="status">
                {hud.lastEventText}
              </div>
            )}

            {/* Touch & Mouse Arcade Controls */}
            {gameStatus === 'playing' && (
              <div className="arcade-controls">
                <div className="arcade-left">
                  <button
                    type="button"
                    className="arcade-btn"
                    onPointerDown={() => (touchControlsRef.current.left = true)}
                    onPointerUp={() => (touchControlsRef.current.left = false)}
                    onPointerLeave={() => (touchControlsRef.current.left = false)}
                    aria-label="Carve left"
                  >
                    <ChevronLeft size={22} />
                    <span>Left</span>
                  </button>
                  <button
                    type="button"
                    className="arcade-btn"
                    onPointerDown={() => (touchControlsRef.current.right = true)}
                    onPointerUp={() => (touchControlsRef.current.right = false)}
                    onPointerLeave={() => (touchControlsRef.current.right = false)}
                    aria-label="Carve right"
                  >
                    <ChevronRight size={22} />
                    <span>Right</span>
                  </button>
                </div>

                <div className="arcade-right">
                  <button
                    type="button"
                    className="arcade-btn boost"
                    onPointerDown={() => (touchControlsRef.current.boost = true)}
                    onPointerUp={() => (touchControlsRef.current.boost = false)}
                    onPointerLeave={() => (touchControlsRef.current.boost = false)}
                  >
                    <Zap size={18} />
                    <span>Boost</span>
                  </button>
                  <button
                    type="button"
                    className="arcade-btn jump"
                    onPointerDown={() => (touchControlsRef.current.jumpQueued = true)}
                  >
                    <Sparkles size={18} />
                    <span>Ollie</span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Settings Drawer (3D Quality, Solar Hour, Weather) */}
        {settingsOpen && (
          <div className="floating-settings-card">
            <div className="card-header-row">
              <h4>3D Performance &amp; Sky</h4>
              <button type="button" className="ghost-icon-btn" onClick={() => setSettingsOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <label className="toggle-row highlight">
              <div>
                <div className="toggle-title">Low-End Device Mode</div>
                <div className="toggle-sub">Low tier, 1x pixel ratio &amp; 256 MB cap</div>
              </div>
              <input
                type="checkbox"
                checked={lowEndMode}
                onChange={(e) => {
                  const on = e.target.checked;
                  setLowEndMode(on);
                  setQuality(on ? 'low' : 'auto');
                }}
              />
            </label>

            <div className="field-label">Quality Tier (Default: auto)</div>
            <div className="chip-grid">
              {(['auto', 'low', 'medium', 'high', 'ultra'] as QualitySetting[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  className={`chip-btn ${quality === q && (!lowEndMode || q === 'low') ? 'active' : ''}`}
                  disabled={lowEndMode && q !== 'low'}
                  onClick={() => {
                    setQuality(q);
                    if (q !== 'low') setLowEndMode(false);
                  }}
                >
                  {q}
                </button>
              ))}
            </div>

            {liveStats3D && (
              <div className="stats-pill-grid">
                <div className="meta-chip">
                  <span className="meta-label">Tier</span>
                  <strong>{liveStats3D.activeTier}</strong>
                </div>
                <div className="meta-chip">
                  <span className="meta-label">FPS</span>
                  <strong>{liveStats3D.fps > 0 ? Math.round(liveStats3D.fps) : '—'}</strong>
                </div>
                <div className="meta-chip">
                  <span className="meta-label">Scene</span>
                  <strong>{liveStats3D.sceneDetail ?? liveStats3D.sceneStatus}</strong>
                </div>
              </div>
            )}

            <div className="field-label">
              Solar Time: <strong>{solarHour !== null ? `${solarHour.toFixed(1)}h` : lighting}</strong>
            </div>
            <input
              type="range"
              style={{ width: '100%' }}
              min={5.5}
              max={22}
              step={0.5}
              value={solarHour ?? 12}
              onChange={(e) => setSolarHour(Number(e.target.value))}
            />
            <div className="chip-grid" style={{ marginTop: 6 }}>
              {(['day', 'dawn', 'sunset', 'night', 'real'] as LightingMode[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  className={`chip-btn ${solarHour === null && lighting === l ? 'active' : ''}`}
                  onClick={() => {
                    setSolarHour(null);
                    setLighting(l);
                  }}
                >
                  {l}
                </button>
              ))}
            </div>

            <div className="field-label">Weather</div>
            <div className="chip-grid">
              {(['clear', 'fair', 'haze', 'overcast', 'rain'] as WeatherMode[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  className={`chip-btn ${weather === w ? 'active' : ''}`}
                  onClick={() => setWeather(w)}
                >
                  {w}
                </button>
              ))}
            </div>

            <div className="field-label">Custom .glb Models (3rd-Person)</div>
            <div className="chip-grid">
              <label className="chip-btn" style={{ display: 'inline-block' }}>
                Swap Skater .glb
                <input
                  type="file"
                  accept=".glb"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setCharacterUrl(URL.createObjectURL(f));
                  }}
                />
              </label>
              <label className="chip-btn" style={{ display: 'inline-block' }}>
                Swap Board .glb
                <input
                  type="file"
                  accept=".glb"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setBoardUrl(URL.createObjectURL(f));
                  }}
                />
              </label>
            </div>
          </div>
        )}

        {/* Course Picker Menu Overlay */}
        {apiKey && (gameStatus === 'menu' || gameStatus === 'loading_route') && (
          <div className="game-overlay-backdrop">
            <div className="game-menu-card">
              <div className="game-menu-header">
                <div>
                  <h2>Skate Bengaluru Footpaths in 3D</h2>
                  <p>
                    Carve sidewalks, collect trick posts, weave past pedestrians, and ollie over street hazards on real
                    Mappls World 3D routes.
                  </p>
                </div>
                {track && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setGameStatus('ready')}
                  >
                    Resume Current
                  </button>
                )}
              </div>

              <div className="courses-grid">
                {SKATE_COURSES.map((course) => {
                  const best = bestScores[course.id];
                  return (
                    <button
                      key={course.id}
                      type="button"
                      className="course-card"
                      disabled={gameStatus === 'loading_route'}
                      onClick={() => handleSelectPresetCourse(course)}
                    >
                      <div className="course-top">
                        <span className="course-badge">{course.neighborhood}</span>
                        {best && (
                          <span className="best-badge">
                            <Trophy size={12} /> {best.score.toLocaleString()}
                          </span>
                        )}
                      </div>
                      <strong>{course.name}</strong>
                      <p>{course.vibe}</p>
                    </button>
                  );
                })}
              </div>

              {/* Custom Street Picker */}
              <div className="custom-course-box">
                <h4>Or Skate Any Bengaluru Street</h4>
                <div className="custom-stops-row">
                  <button
                    type="button"
                    className={`stop-pick-btn ${searchField === 'start' ? 'active' : ''}`}
                    onClick={() => {
                      setSearchField('start');
                      setSearchQuery('');
                    }}
                  >
                    <Search size={14} />
                    <span>{customStart ? customStart.label : 'Pick Start Point…'}</span>
                  </button>
                  <button
                    type="button"
                    className={`stop-pick-btn ${searchField === 'end' ? 'active' : ''}`}
                    onClick={() => {
                      setSearchField('end');
                      setSearchQuery('');
                    }}
                  >
                    <Flag size={14} />
                    <span>{customEnd ? customEnd.label : 'Pick Finish Point…'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!customStart || !customEnd || gameStatus === 'loading_route'}
                    onClick={handleStartCustomCourse}
                  >
                    Load Footpath
                  </button>
                </div>

                {searchField && (
                  <div className="custom-search-wrap">
                    <input
                      type="text"
                      className="search-input"
                      autoFocus
                      placeholder={`Search Bengaluru ${searchField}…`}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    {searching && <div className="hint-text">Searching…</div>}
                    {suggestions.length > 0 && (
                      <div className="suggestions-list">
                        {suggestions.map((pl) => (
                          <button
                            key={pl.id}
                            type="button"
                            className="suggestion-item"
                            onClick={() => {
                              const stop: CustomStop = {
                                label: pl.name,
                                location: pl.access?.location ?? pl.location,
                                place: pl,
                              };
                              if (searchField === 'start') setCustomStart(stop);
                              else setCustomEnd(stop);
                              setSearchField(null);
                              setSearchQuery('');
                              setSuggestions([]);
                            }}
                          >
                            <div className="suggestion-title">{pl.name}</div>
                            <div className="suggestion-sub">{pl.address?.where || pl.address?.formatted}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {gameStatus === 'loading_route' && (
                <div className="hint-text" style={{ textAlign: 'center', marginTop: 10 }}>
                  Building 3D footpath course from Mappls World walking graph…
                </div>
              )}

              <div className="menu-footer">
                <span className="hint-text">
                  Controls: <strong>A / D</strong> or <strong>← / →</strong> Carve · <strong>Space</strong> Ollie ·{' '}
                  <strong>Shift</strong> Boost · <strong>C</strong> Camera
                </span>
                <a href="https://mappls.world" target="_blank" rel="noopener noreferrer" className="panel-credit-link">
                  © MAPPLS
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Ready to Roll Overlay */}
        {gameStatus === 'ready' && track && (
          <div className="game-overlay-backdrop">
            <div className="ready-card">
              <span className="course-badge">READY ON THE FOOTPATH</span>
              <h2>{track.title}</h2>
              <div className="ready-stats-row">
                <div className="meta-chip">
                  <span className="meta-label">Distance</span>
                  <strong>{Math.round(track.totalLengthM)} m</strong>
                </div>
                <div className="meta-chip">
                  <span className="meta-label">Coins</span>
                  <strong>{hud.totalCoins}</strong>
                </div>
                <div className="meta-chip">
                  <span className="meta-label">Camera</span>
                  <strong>{cameraMode === 'chase' ? '3rd-Person POV' : '1st-Person POV'}</strong>
                </div>
              </div>
              <p className="hint-text">
                Carve with <strong>A / D</strong> (or <strong>← / →</strong>) — <strong>hit 3D Potholes for $$$</strong>,
                press <strong>Space</strong> to Ollie over cones &amp; pedestrians, and <strong>Shift</strong> to Boost!
              </p>
              <div className="ready-actions">
                <button type="button" className="btn-secondary" onClick={() => setGameStatus('menu')}>
                  Change Street
                </button>
                <button type="button" className="btn-primary" onClick={() => setGameStatus('playing')}>
                  <Play size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  Drop In &amp; Skate!
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Pause Overlay */}
        {gameStatus === 'paused' && (
          <div className="game-overlay-backdrop">
            <div className="ready-card">
              <h2>Run Paused</h2>
              <div className="ready-actions">
                <button type="button" className="btn-secondary" onClick={() => setGameStatus('menu')}>
                  Courses
                </button>
                <button type="button" className="btn-secondary" onClick={handleRestartRun}>
                  <RotateCcw size={15} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  Restart
                </button>
                <button type="button" className="btn-primary" onClick={() => setGameStatus('playing')}>
                  Resume
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Finish Celebration Overlay */}
        {gameStatus === 'finished' && track && (
          <div className="game-overlay-backdrop">
            <div className="ready-card">
              <div className="finish-top">
                <Trophy size={26} color="#f59e0b" />
                {isNewBest && <span className="new-best-pill">NEW PERSONAL BEST!</span>}
              </div>
              <h2>{track.title} Complete!</h2>
              <div className="ready-stats-row">
                <div className="meta-chip">
                  <span className="meta-label">Dollars Earned</span>
                  <strong style={{ color: '#15803d' }}>${hud.dollars.toLocaleString()}</strong>
                </div>
                <div className="meta-chip">
                  <span className="meta-label">Final Score</span>
                  <strong>{hud.score.toLocaleString()}</strong>
                </div>
                <div className="meta-chip">
                  <span className="meta-label">Potholes Hit</span>
                  <strong>{hud.potholesHit}</strong>
                </div>
                <div className="meta-chip">
                  <span className="meta-label">Time</span>
                  <strong>{formatRaceTime(hud.elapsedS)}</strong>
                </div>
              </div>
              <div className="ready-actions">
                <button type="button" className="btn-secondary" onClick={() => setGameStatus('menu')}>
                  Pick Another Street
                </button>
                <button type="button" className="btn-primary" onClick={handleRestartRun}>
                  <RotateCcw size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  Skate Again
                </button>
              </div>
              <div className="panel-credit-row" style={{ marginTop: 10 }}>
                <a href="https://mappls.world" target="_blank" rel="noopener noreferrer" className="panel-credit-link">
                  © MAPPLS
                </a>
              </div>
            </div>
          </div>
        )}
      </main>

      <ApiKeyModal
        open={keyModalOpen}
        canDismiss={Boolean(apiKey)}
        currentKey={apiKey}
        currentBase={apiBase}
        keySource={keySource}
        onSave={handleSaveCredentials}
        onClearSavedKey={handleClearSavedKey}
        onClose={() => setKeyModalOpen(false)}
      />

      <LegalModal open={legalModalOpen} client={client} onClose={() => setLegalModalOpen(false)} />
    </div>
  );
}

export default App;
