export default function BrowseLoading() {
  return (
    <section
      style={{
        minHeight: '100vh',
        background: '#0a0a0f',
        paddingTop: '84px',
        paddingBottom: '64px',
      }}
    >
      <div style={{ maxWidth: '1400px', margin: '0 auto', padding: '0 24px' }}>
        <div
          style={{
            width: '260px',
            height: '32px',
            borderRadius: '8px',
            background: 'rgba(255,255,255,0.08)',
            marginBottom: '24px',
          }}
        />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))',
            gap: '18px',
          }}
        >
          {Array.from({ length: 18 }).map((_, idx) => (
            <div key={idx}>
              <div
                style={{
                  aspectRatio: '2/3',
                  borderRadius: '10px',
                  background: 'linear-gradient(135deg, rgba(255,255,255,0.06), rgba(255,255,255,0.02))',
                  border: '1px solid rgba(255,255,255,0.05)',
                }}
              />
              <div
                style={{
                  marginTop: '10px',
                  height: '14px',
                  width: '82%',
                  borderRadius: '4px',
                  background: 'rgba(255,255,255,0.07)',
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
