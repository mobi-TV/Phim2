export default function WatchLoading() {
  return (
    <div
      style={{
        background: '#0a0a0f',
        minHeight: '100vh',
        color: '#fff',
        paddingTop: '68px',
        paddingBottom: '80px',
      }}
    >
      <div style={{ maxWidth: '1360px', margin: '0 auto', padding: '0 24px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 0 16px',
          }}
        >
          <div
            style={{
              width: '220px',
              height: '20px',
              borderRadius: '6px',
              background: 'rgba(255,255,255,0.08)',
            }}
          />
          <div
            style={{
              width: '160px',
              height: '24px',
              borderRadius: '20px',
              background: 'rgba(229,9,20,0.16)',
            }}
          />
        </div>

        {/* 16:9 Instant Cinema Player Skeleton */}
        <div
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '16/9',
            background: 'radial-gradient(circle at center, #141422 0%, #050507 100%)',
            borderRadius: '12px',
            border: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '14px',
          }}
        >
          <i
            className="fas fa-circle-notch fa-spin"
            style={{ color: '#e50914', fontSize: '2.4rem' }}
          ></i>
          <div style={{ fontSize: '0.92rem', color: '#a3a3a3', fontWeight: 600 }}>
            Đang mở rạp phim...
          </div>
        </div>

        {/* Quick Controls Skeleton */}
        <div
          style={{
            display: 'flex',
            gap: '10px',
            flexWrap: 'wrap',
            padding: '16px 8px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          {[130, 110, 145, 130, 95].map((w, idx) => (
            <div
              key={idx}
              style={{
                width: `${w}px`,
                height: '32px',
                borderRadius: '6px',
                background: 'rgba(255,255,255,0.06)',
              }}
            />
          ))}
        </div>

        {/* Sources & Episodes Skeleton */}
        <div
          style={{
            marginTop: '20px',
            background: '#111118',
            borderRadius: '12px',
            border: '1px solid rgba(255,255,255,0.06)',
            padding: '20px',
          }}
        >
          <div
            style={{
              width: '260px',
              height: '18px',
              borderRadius: '5px',
              background: 'rgba(255,255,255,0.08)',
              marginBottom: '14px',
            }}
          />
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {[150, 120, 110, 115, 130, 140].map((w, idx) => (
              <div
                key={idx}
                style={{
                  width: `${w}px`,
                  height: '38px',
                  borderRadius: '20px',
                  background: 'rgba(255,255,255,0.05)',
                }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
