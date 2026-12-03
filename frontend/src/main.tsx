import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import '@/styles/globals.css';

import { setupHttp } from '@/api/http-init';
import { QueryProvider } from '@/api/QueryProvider';
import { ThemeProvider } from '@/app/theme';
import { router } from '@/app/router';
import { applyDocumentTitle } from '@/utils';

setupHttp();
applyDocumentTitle();

const root = document.getElementById('app');
if (root) {
  createRoot(root).render(
    <ThemeProvider>
      <QueryProvider>
        <RouterProvider router={router} />
      </QueryProvider>
    </ThemeProvider>,
  );
}
