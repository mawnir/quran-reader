import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import './index.css';

// Create a new router instance. The surahs list ('/') restores its own
// saved scroll position once its data has loaded (see routes/index.tsx),
// so the router must not scroll it to the top on navigation — its
// scroll-to-top fires after the list renders and would undo the restore.
const router = createRouter({
  routeTree,
  scrollRestoration: ({ location }) => location.pathname !== '/',
});

// Register the router instance for type safety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
