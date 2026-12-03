import { describe, expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithProviders } from './test-utils';
import { useTheme } from '@/app/theme';
import { NodeCard } from '@/components/xmb/NodeCard';
import { EXAMPLES } from '@/generated/examples';
import type { Node } from '@/generated/zod';

function ThemeHarness() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button type="button" onClick={toggleTheme}>
      当前主题:{theme}
    </button>
  );
}

describe('XMB v2 UI smoke', () => {
  it('defaults to light mode and toggles dark class + localStorage', () => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');

    renderWithProviders(<ThemeHarness />);
    const btn = screen.getByRole('button', { name: /当前主题:light/ });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: /当前主题:dark/ })).toBeTruthy();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('xmb-theme')).toBe('dark');
  });

  it('renders local master NodeCard with proxy metrics and no probe fields', () => {
    const master: Node = {
      ...(EXAMPLES.Node as Node),
      id: 1,
      name: '主控',
      mode: 'local',
      role: 'landing',
      status: 'online',
      enable: true,
      inboundCount: 3,
      onlineCount: 2,
      clientCount: 5,
      quotaBytes: 1024 * 1024 * 1024 * 500,
      periodUp: 1024 * 1024 * 1024 * 20,
      periodDown: 1024 * 1024 * 1024 * 80,
    };

    renderWithProviders(
      <MemoryRouter>
        <NodeCard node={master} />
      </MemoryRouter>,
    );

    expect(screen.getAllByText('主控').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('本机直管')).toBeTruthy();
    expect(screen.getByText('周期流量 / 额度')).toBeTruthy();
    expect(screen.queryByText(/CPU|内存|硬盘/)).toBeNull();
  });
});
