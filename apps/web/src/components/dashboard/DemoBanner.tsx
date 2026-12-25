/**
 * The demo/real firewall made visible (locked decision): every surface backed
 * by a DEMO profile carries this banner. Copy never implies a live bureau
 * connection — it says exactly what the data is.
 */
export function DemoBanner() {
  return (
    <div
      role="status"
      className="mb-4 rounded-card border border-[#e6c200] bg-[#fdf6e3] px-4 py-3 text-sm text-[#6b5200]"
    >
      <strong>SIMULATED DATA</strong> — this is a sample profile for exploring Credora. It is not
      real data about you and was not obtained from any credit bureau.
    </div>
  );
}
