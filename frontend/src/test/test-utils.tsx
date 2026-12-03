import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryProvider } from '@/api/QueryProvider';
import { ThemeProvider } from '@/app/theme';

export function renderWithProviders(ui: ReactElement) {
  return render(
    <ThemeProvider>
      <QueryProvider>{ui}</QueryProvider>
    </ThemeProvider>,
  );
}
