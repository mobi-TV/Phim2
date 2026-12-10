'use client';

import React, { useState } from 'react';
import {
  YouTubeCaptionSettings,
  CaptionMode,
  CaptionEdgeStyle,
  CaptionPosition,
  CaptionFontFamily,
  DEFAULT_CAPTION_SETTINGS,
} from '@/lib/captionSettings';

interface YouTubeCaptionOverlayProps {
  primaryText: string; // Vietnamese cue text
  secondaryText: string; // English cue text
  settings: YouTubeCaptionSettings;
  onChangeSettings?: (next: YouTubeCaptionSettings) => void;
  hasPrimaryTrack: boolean;
  hasSecondaryTrack: boolean;
  isControlsVisible?: boolean;
  isPausedForAd?: boolean;
  showQuickGear?: boolean;
  topOffsetPx?: number;
}

function hexToRgba(hex: string, opacity: number): string {
  if (opacity <= 0) return 'transparent';
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(0, 0, 0, ${opacity})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

function computeTextShadow(edgeStyle: CaptionEdgeStyle): string {
  switch (edgeStyle) {
    case 'outline':
      return '-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 2px 6px rgba(0,0,0,0.95)';
    case 'raised':
      return '0 2px 0 #000, 0 4px 10px rgba(0,0,0,0.95)';
    case 'none':
      return 'none';
    case 'drop-shadow':
    default:
      return '0 2px 5px rgba(0, 0, 0, 0.96), 0 0 2px rgba(0, 0, 0, 0.95)';
  }
}

function computeFontFamily(family: CaptionFontFamily): string {
  switch (family) {
    case 'serif':
      return 'Georgia, "Times New Roman", serif';
    case 'mono':
      return '"JetBrains Mono", "Fira Code", ui-monospace, monospace';
    case 'sans':
    default:
      return '"Roboto", "Be Vietnam Pro", "Inter", system-ui, -apple-system, sans-serif';
  }
}

const PRIMARY_SWATCHES = [
  { color: '#ffffff', label: 'Trắng' },
  { color: '#fde047', label: 'Vàng rạp' },
  { color: '#67e8f9', label: 'Xanh ngọc' },
  { color: '#86efac', label: 'Xanh lá' },
  { color: '#f9a8d4', label: 'Hồng nhạt' },
];

const SECONDARY_SWATCHES = [
  { color: '#fde68a', label: 'Vàng dịu' },
  { color: '#e4e4e7', label: 'Trắng xám' },
  { color: '#93c5fd', label: 'Xanh trời' },
  { color: '#a7f3d0', label: 'Xanh mint' },
];

const BG_SWATCHES = [
  { color: '#000000', label: 'Đen' },
  { color: '#0f172a', label: 'Xanh đen' },
  { color: '#1c140d', label: 'Nâu rạp' },
];

export default function YouTubeCaptionOverlay({
  primaryText,
  secondaryText,
  settings,
  onChangeSettings,
  hasPrimaryTrack,
  hasSecondaryTrack,
  isControlsVisible = false,
  isPausedForAd = false,
  showQuickGear = true,
  topOffsetPx = 12,
}: YouTubeCaptionOverlayProps) {
  const [gearOpen, setGearOpen] = useState(false);

  const showVi =
    !isPausedForAd &&
    (settings.mode === 'bilingual' || settings.mode === 'vi') &&
    Boolean(primaryText);
  const showEn =
    !isPausedForAd &&
    (settings.mode === 'bilingual' || settings.mode === 'en') &&
    Boolean(secondaryText);

  const scale = (settings.fontSize || 100) / 100;
  const bgRgba = hexToRgba(settings.bgColor, settings.bgOpacity);
  const textShadow = computeTextShadow(settings.edgeStyle);
  const fontFamily = computeFontFamily(settings.fontFamily);

  const bottomOffset =
    settings.position === 'high'
      ? '22%'
      : settings.position === 'mid'
      ? isControlsVisible
        ? '116px'
        : '84px'
      : isControlsVisible
      ? '86px'
      : '26px';

  const update = (patch: Partial<YouTubeCaptionSettings>) => {
    onChangeSettings?.({ ...settings, ...patch });
  };

  const hasAnyTrack = hasPrimaryTrack || hasSecondaryTrack;

  return (
    <>
      {/* YouTube-Style Crisp Bilingual Caption Box */}
      {(showVi || showEn) && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: bottomOffset,
            transform: 'translateX(-50%)',
            width: 'min(90%, 880px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '4px',
            pointerEvents: 'none',
            zIndex: 42,
            transition: 'bottom 0.22s ease',
          }}
        >
          {showVi && (
            <span
              style={{
                display: 'inline-block',
                maxWidth: '100%',
                padding: settings.bgOpacity > 0 ? '4px 12px' : '2px 6px',
                borderRadius: '5px',
                background: bgRgba,
                color: settings.primaryColor,
                fontFamily,
                fontSize: `calc(clamp(0.95rem, 2.05vw, 1.48rem) * ${scale})`,
                fontWeight: 600,
                lineHeight: 1.38,
                textAlign: 'center',
                letterSpacing: '0.01em',
                textShadow,
                whiteSpace: 'pre-wrap',
                boxDecorationBreak: 'clone',
                WebkitBoxDecorationBreak: 'clone',
              }}
            >
              {primaryText}
            </span>
          )}

          {showEn && (
            <span
              style={{
                display: 'inline-block',
                maxWidth: '100%',
                padding: settings.bgOpacity > 0 ? '3px 11px' : '1px 5px',
                borderRadius: '5px',
                background: settings.bgOpacity > 0 ? hexToRgba(settings.bgColor, Math.max(0.4, settings.bgOpacity - 0.1)) : 'transparent',
                color: settings.secondaryColor,
                fontFamily,
                fontSize: `calc(clamp(0.78rem, 1.55vw, 1.12rem) * ${scale})`,
                fontWeight: 500,
                lineHeight: 1.34,
                textAlign: 'center',
                letterSpacing: '0.015em',
                textShadow,
                whiteSpace: 'pre-wrap',
                boxDecorationBreak: 'clone',
                WebkitBoxDecorationBreak: 'clone',
              }}
            >
              {secondaryText}
            </span>
          )}
        </div>
      )}

      {/* Quick In-Player YouTube CC Customizer Button & Popover */}
      {showQuickGear && onChangeSettings && hasAnyTrack && (
        <div
          style={{
            position: 'absolute',
            top: `${topOffsetPx}px`,
            right: '14px',
            zIndex: 48,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: '6px',
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setGearOpen((v) => !v);
            }}
            title="Tùy chỉnh phụ đề rời Song ngữ (Chuẩn YouTube Caption)"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '6px',
              background:
                settings.mode !== 'off'
                  ? 'rgba(14, 165, 233, 0.85)'
                  : 'rgba(15, 15, 24, 0.72)',
              border:
                settings.mode !== 'off'
                  ? '1px solid rgba(125, 211, 252, 0.8)'
                  : '1px solid rgba(255, 255, 255, 0.2)',
              color: '#fff',
              fontSize: '0.72rem',
              fontWeight: 800,
              cursor: 'pointer',
              backdropFilter: 'blur(8px)',
              boxShadow: '0 4px 14px rgba(0,0,0,0.55)',
            }}
          >
            <i className="fas fa-closed-captioning"></i>
            <span>
              {settings.mode === 'bilingual'
                ? 'CC Song ngữ'
                : settings.mode === 'vi'
                ? 'CC Việt'
                : settings.mode === 'en'
                ? 'CC Anh'
                : 'CC Tắt'}
            </span>
            <i className="fas fa-sliders" style={{ fontSize: '0.64rem', opacity: 0.9 }}></i>
          </button>

          {gearOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '292px',
                maxWidth: '88vw',
                background: 'rgba(14, 14, 22, 0.96)',
                backdropFilter: 'blur(14px)',
                border: '1px solid rgba(255, 255, 255, 0.16)',
                borderRadius: '10px',
                padding: '12px',
                color: '#fff',
                fontSize: '0.74rem',
                boxShadow: '0 14px 36px rgba(0, 0, 0, 0.85)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: '0.78rem', color: '#38bdf8' }}>
                  <i className="fas fa-closed-captioning" style={{ marginRight: 6 }}></i>
                  Tùy chỉnh Phụ đề YouTube
                </strong>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => onChangeSettings(DEFAULT_CAPTION_SETTINGS)}
                    style={{
                      background: 'rgba(255,255,255,0.08)',
                      border: 'none',
                      color: '#cbd5e1',
                      borderRadius: '4px',
                      padding: '2px 7px',
                      fontSize: '0.66rem',
                      cursor: 'pointer',
                    }}
                  >
                    Mặc định
                  </button>
                  <button
                    type="button"
                    onClick={() => setGearOpen(false)}
                    aria-label="Đóng"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#94a3b8',
                      cursor: 'pointer',
                      padding: '0 4px',
                    }}
                  >
                    <i className="fas fa-times"></i>
                  </button>
                </div>
              </div>

              {/* Display Mode */}
              <div>
                <div style={{ color: '#94a3b8', marginBottom: 4, fontWeight: 600 }}>Chế độ hiển thị</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '4px' }}>
                  {(
                    [
                      { id: 'bilingual', label: 'Việt+Anh' },
                      { id: 'vi', label: 'Việt' },
                      { id: 'en', label: 'Anh' },
                      { id: 'off', label: 'Tắt' },
                    ] as { id: CaptionMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => update({ mode: m.id })}
                      style={{
                        padding: '4px 4px',
                        borderRadius: '5px',
                        border: '1px solid ' + (settings.mode === m.id ? '#38bdf8' : 'rgba(255,255,255,0.12)'),
                        background: settings.mode === m.id ? 'rgba(14, 165, 233, 0.3)' : 'rgba(255,255,255,0.04)',
                        color: settings.mode === m.id ? '#e0f2fe' : '#cbd5e1',
                        fontSize: '0.68rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font Size */}
              <div>
                <div style={{ color: '#94a3b8', marginBottom: 4, fontWeight: 600 }}>Cỡ chữ</div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  {[75, 100, 125, 150, 180].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => update({ fontSize: sz })}
                      style={{
                        flex: 1,
                        padding: '4px 0',
                        borderRadius: '5px',
                        border: '1px solid ' + (settings.fontSize === sz ? '#38bdf8' : 'rgba(255,255,255,0.12)'),
                        background: settings.fontSize === sz ? 'rgba(14, 165, 233, 0.3)' : 'rgba(255,255,255,0.04)',
                        color: '#fff',
                        fontSize: '0.68rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {sz}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Colors: Vietnamese & English */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <div style={{ color: '#94a3b8', marginBottom: 4, fontWeight: 600 }}>Màu chữ Việt</div>
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                    {PRIMARY_SWATCHES.map((sw) => (
                      <button
                        key={sw.color}
                        type="button"
                        title={sw.label}
                        onClick={() => update({ primaryColor: sw.color })}
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: sw.color,
                          border:
                            settings.primaryColor === sw.color
                              ? '2px solid #38bdf8'
                              : '1px solid rgba(255,255,255,0.35)',
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <div style={{ color: '#94a3b8', marginBottom: 4, fontWeight: 600 }}>Màu chữ Anh</div>
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                    {SECONDARY_SWATCHES.map((sw) => (
                      <button
                        key={sw.color}
                        type="button"
                        title={sw.label}
                        onClick={() => update({ secondaryColor: sw.color })}
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: sw.color,
                          border:
                            settings.secondaryColor === sw.color
                              ? '2px solid #38bdf8'
                              : '1px solid rgba(255,255,255,0.35)',
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Background Color & Opacity */}
              <div>
                <div style={{ color: '#94a3b8', marginBottom: 4, fontWeight: 600 }}>Phông nền &amp; Độ mờ</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                  {BG_SWATCHES.map((sw) => (
                    <button
                      key={sw.color}
                      type="button"
                      title={sw.label}
                      onClick={() => update({ bgColor: sw.color })}
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: '4px',
                        background: sw.color,
                        border:
                          settings.bgColor === sw.color
                            ? '2px solid #38bdf8'
                            : '1px solid rgba(255,255,255,0.3)',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    />
                  ))}
                  {[
                    { val: 0, label: '0%' },
                    { val: 0.45, label: '45%' },
                    { val: 0.78, label: '78%' },
                    { val: 0.95, label: '95%' },
                  ].map((op) => (
                    <button
                      key={op.val}
                      type="button"
                      onClick={() => update({ bgOpacity: op.val })}
                      style={{
                        padding: '3px 7px',
                        borderRadius: '5px',
                        border: '1px solid ' + (settings.bgOpacity === op.val ? '#38bdf8' : 'rgba(255,255,255,0.12)'),
                        background: settings.bgOpacity === op.val ? 'rgba(14, 165, 233, 0.3)' : 'rgba(255,255,255,0.04)',
                        color: '#fff',
                        fontSize: '0.66rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {op.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Edge Style & Position */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <div style={{ color: '#94a3b8', marginBottom: 4, fontWeight: 600 }}>Viền chữ</div>
                  <select
                    value={settings.edgeStyle}
                    onChange={(e) => update({ edgeStyle: e.target.value as CaptionEdgeStyle })}
                    style={{
                      width: '100%',
                      background: 'rgba(10,10,16,0.95)',
                      border: '1px solid rgba(255,255,255,0.16)',
                      color: '#fff',
                      padding: '4px 6px',
                      borderRadius: '5px',
                      fontSize: '0.7rem',
                    }}
                  >
                    <option value="drop-shadow">Bóng đổ mềm</option>
                    <option value="outline">Viền đen sắc nét</option>
                    <option value="raised">Chữ nổi 3D</option>
                    <option value="none">Không viền</option>
                  </select>
                </div>
                <div>
                  <div style={{ color: '#94a3b8', marginBottom: 4, fontWeight: 600 }}>Vị trí</div>
                  <select
                    value={settings.position}
                    onChange={(e) => update({ position: e.target.value as CaptionPosition })}
                    style={{
                      width: '100%',
                      background: 'rgba(10,10,16,0.95)',
                      border: '1px solid rgba(255,255,255,0.16)',
                      color: '#fff',
                      padding: '4px 6px',
                      borderRadius: '5px',
                      fontSize: '0.7rem',
                    }}
                  >
                    <option value="low">Dưới thấp</option>
                    <option value="mid">Nâng nhẹ (tránh sub gốc)</option>
                    <option value="high">Cao</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
