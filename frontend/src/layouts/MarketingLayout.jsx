import { Navbar } from '../components/Navbar';
import { Footer } from '../components/Footer';
import { useModeStatus } from '../hooks/useModeStatus';

export function MarketingLayout({ children }) {
  const modeInfo = useModeStatus();

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col">
      <Navbar variant="marketing" modeInfo={modeInfo} />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
