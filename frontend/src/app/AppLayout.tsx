import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { useWebSocketBridge } from '@/api/websocketBridge';
import { ToastViewport } from '@/components/ui/toast';
import { TopNav } from './TopNav';
import { CommandPalette } from './CommandPalette';

export function AppLayout() {
  useWebSocketBridge();
  const [paletteOpen, setPaletteOpen] = useState(false);

  return (
    <div className="min-h-screen flex flex-col">
      <TopNav onOpenPalette={() => setPaletteOpen(true)} />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <Outlet />
      </main>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ToastViewport />
    </div>
  );
}
