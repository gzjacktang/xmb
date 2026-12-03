import { createRoot } from 'react-dom/client';
import '@/styles/globals.css';

import { setupHttp } from '@/api/http-init';
import { QueryProvider } from '@/api/QueryProvider';
import { ThemeProvider } from '@/app/theme';
import LoginPage from '@/features/auth/LoginPage';
import { applyDocumentTitle } from '@/utils';

setupHttp();
applyDocumentTitle();

const root = document.getElementById('app');
if (root) {
  createRoot(root).render(
    <ThemeProvider>
      <QueryProvider>
        <LoginPage />
      </QueryProvider>
    </ThemeProvider>,
  );
}
