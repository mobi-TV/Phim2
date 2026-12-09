export default function HomeLoading() {
  return (
    <div id="home-view" style={{ minHeight: '100vh', background: '#0b0b12' }}>
      {/* Hero Skeleton */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '72vh',
          minHeight: 460,
          background:
            'linear-gradient(180deg, rgba(24,24,36,0.95) 0%, rgba(11,11,18,1) 100%)',
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'center',
          padding: '0 24px 56px',
        }}
      >
        <div style={{ width: '100%', maxWidth: 680, textAlign: 'center' }}>
          <div
            style={{
              height: 40,
              width: '70%',
              margin: '0 auto 14px',
              borderRadius: 10,
              background: 'rgba(255,255,255,0.08)',
            }}
          />
          <div
            style={{
              height: 16,
              width: '48%',
              margin: '0 auto 22px',
              borderRadius: 8,
              background: 'rgba(255,255,255,0.06)',
            }}
          />
          <div
            style={{
              height: 46,
              width: 168,
              margin: '0 auto',
              borderRadius: 999,
              background: 'rgba(139, 92, 246, 0.35)',
            }}
          />
        </div>
      </div>

      {/* Movie Rows Skeleton */}
      <main className="rows-container" style={{ paddingTop: 20 }}>
        {[0, 1].map((row) => (
          <section key={row} className="row" style={{ marginBottom: 32 }}>
            <div
              style={{
                height: 24,
                width: 220,
                borderRadius: 6,
                background: 'rgba(255,255,255,0.08)',
                marginBottom: 14,
              }}
            />
            <div style={{ display: 'flex', gap: 12, overflow: 'hidden' }}>
              {[0, 1, 2, 3, 4, 5].map((card) => (
                <div
                  key={card}
                  style={{
                    flex: '0 0 180px',
                    aspectRatio: '2/3',
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.05)',
                    border: '1px solid rgba(255,255,255,0.06)',
                  }}
                />
              ))}
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}
