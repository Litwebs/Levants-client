import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { portalAuthApi } from "@/api/portalAuth";
import {
  PORTAL_AUTH_CHANGED_EVENT,
  isPortalLoggedIn,
  setPortalLoggedIn,
} from "@/lib/portalAuth";

/**
 * Whether a customer is signed in to the portal. On start-up the server is asked (the session lives in
 * HttpOnly cookies); sign-in and sign-out anywhere in the app update it through the portal-auth event.
 */
type PortalSession = { ready: boolean; authenticated: boolean };

const PortalSessionContext = createContext<PortalSession>({ ready: false, authenticated: false });

export const PortalSessionProvider = ({ children }: { children: ReactNode }) => {
  const [ready, setReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(isPortalLoggedIn());

  useEffect(() => {
    let mounted = true;

    const syncAuthState = async () => {
      try {
        await portalAuthApi.me();
        if (!mounted) return;
        setPortalLoggedIn(true);
        setAuthenticated(true);
      } catch {
        if (!mounted) return;
        setPortalLoggedIn(false);
        setAuthenticated(false);
      } finally {
        if (mounted) setReady(true);
      }
    };

    void syncAuthState();

    const handleAuthChanged = () => setAuthenticated(isPortalLoggedIn());
    window.addEventListener(PORTAL_AUTH_CHANGED_EVENT, handleAuthChanged);
    return () => {
      mounted = false;
      window.removeEventListener(PORTAL_AUTH_CHANGED_EVENT, handleAuthChanged);
    };
  }, []);

  return (
    <PortalSessionContext.Provider value={{ ready, authenticated }}>
      {children}
    </PortalSessionContext.Provider>
  );
};

export const usePortalSession = () => useContext(PortalSessionContext);

/** Portal pages: signed-in customers only; everyone else goes to sign in, and back here after. */
export const RequirePortalAuth = ({ children }: { children: JSX.Element }) => {
  const { ready, authenticated } = usePortalSession();
  const location = useLocation();
  if (!ready) return null;
  if (!authenticated) {
    const back = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?redirect=${encodeURIComponent(back)}`} replace />;
  }
  return children;
};

/** Sign-in and registration pages: signed-in customers go to their dashboard. */
export const GuestOnlyRoute = ({ children }: { children: JSX.Element }) => {
  const { ready, authenticated } = usePortalSession();
  if (!ready) return null;
  if (authenticated) return <Navigate to="/portal/dashboard" replace />;
  return children;
};

/** /portal: the dashboard when signed in, otherwise sign-in. */
export const PortalHomeRedirect = () => {
  const { ready, authenticated } = usePortalSession();
  if (!ready) return null;
  return <Navigate to={authenticated ? "/portal/dashboard" : "/login"} replace />;
};
