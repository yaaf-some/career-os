import { CSPProvider } from '@base-ui/react/csp-provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { UnlockProvider } from '@/features/setup/unlock';
import { ThemeProvider } from '@/lib/theme';
import { router } from '@/routes/router';
import '@/index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    {/* CSP / Trusted Types: the CSP allows no inline <style>; the Select scrollbar rule is in index.css. */}
    <CSPProvider disableStyleElements>
      <ThemeProvider>
        <TooltipProvider>
          <ToastProvider>
            <QueryClientProvider client={queryClient}>
              <UnlockProvider>
                <RouterProvider router={router} />
              </UnlockProvider>
            </QueryClientProvider>
          </ToastProvider>
        </TooltipProvider>
      </ThemeProvider>
    </CSPProvider>
  </StrictMode>,
);
