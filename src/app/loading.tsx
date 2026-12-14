export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="vh">Loading the latest numbers</span>
      <div className="bar"><div className="wrap bar-in"><div className="brand">Anchorline</div></div></div>
      <div className="night" style={{ minHeight: 460 }} />
      <div className="wrap" style={{ marginTop: 64, display: 'grid', gap: 16 }}>
        <div className="skeleton" style={{ height: 48, width: '55%' }} />
        <div className="skeleton" style={{ height: 300 }} />
      </div>
    </div>
  );
}
