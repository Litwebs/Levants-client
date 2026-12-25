/**
 * Mounts the storefront's account screens for a test: the real business-info provider, the real portal session
 * and guards, and the providers the portal layout puts around each page (theme, customer, addresses).
 *
 *   signedOut();                       // the server says nobody is signed in
 *   signedInAs(customer());             // the server says this customer is signed in
 *   const app = renderStore("/login");
 *   app.path()                          // current location
 */

import type { ReactNode } from "react";
import { render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { expect } from "vitest";
import { BusinessInfoProvider } from "@/context/BusinessInfoContext";
import { GuestOnlyRoute, PortalHomeRedirect, PortalSessionProvider, RequirePortalAuth } from "@/portal/auth/PortalSession";
import PortalLayout from "@/portal/components/PortalLayout";
import { CartProvider } from "@/context/CartContext";
import { ProductsProvider } from "@/context/Products/ProductsContext";
import LoginPage from "@/portal/pages/auth/LoginPage";
import RegisterPage from "@/portal/pages/auth/RegisterPage";
import ForgotPasswordPage from "@/portal/pages/auth/ForgotPasswordPage";
import ResetPasswordPage from "@/portal/pages/auth/ResetPasswordPage";
import ConfirmEmailChangePage from "@/portal/pages/auth/ConfirmEmailChangePage";
import AccountSettingsPage from "@/portal/pages/AccountSettingsPage";
import AddressesPage from "@/portal/pages/AddressesPage";
import SubscriptionsPage from "@/portal/pages/SubscriptionsPage";
import SubscriptionDetailPage from "@/portal/pages/SubscriptionDetailPage";
import SubscriptionDeliveryAddOnPage from "@/portal/pages/SubscriptionDeliveryAddOnPage";
import PaymentsPage from "@/portal/pages/PaymentsPage";
import OrdersPage from "@/portal/pages/OrdersPage";
import OrderDetailPage from "@/portal/pages/OrderDetailPage";
import CheckoutPage from "@/pages/CheckoutPage";
import PaymentSuccessPage from "@/pages/PaymentSuccessPage";
import PaymentFailedPage from "@/pages/PaymentFailedPage";
import CartDrawer from "@/components/cart/CartDrawer";
import { OrdersProvider } from "@/context/Orders/OrdersContext";
import { api, fail, ok } from "./fakeApi";

// The account shell measures the site header; real browsers have ResizeObserver, the test browser doesn't.
if (!("ResizeObserver" in globalThis)) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

export type Customer = { _id: string; firstName: string; lastName: string; email: string; phone?: string | null; emailVerifiedAt?: string | null; pendingEmail?: string | null; themePreference?: "light" | "dark" };

export const customer = (overrides: Partial<Customer> = {}): Customer => ({
  _id: "c00000000000000000000001", firstName: "Casey", lastName: "Customer", email: "casey@example.com",
  phone: "07700900123", emailVerifiedAt: "2026-11-01T10:00:00.000Z", pendingEmail: null, themePreference: "light", ...overrides,
});

// The fake server's session, standing in for the HttpOnly cookies.
const session: { customer: Customer | null } = { customer: null };

const answerFromSession = () => {
  api.on("GET", "/portal/auth/me", () => (session.customer ? ok({ customer: session.customer }) : fail("CUSTOMER_AUTH_REQUIRED")));
  api.on("POST", "/portal/auth/refresh", () => (session.customer ? ok() : fail("CUSTOMER_REFRESH_REQUIRED")));
  api.on("GET", "/business-info/public", ok({ business: { companyName: "Levants Dairy", logoUrl: "/logo.png" } }));
  api.on("GET", "/discounts/active", ok({ items: [] }));
  // The site header's own requests: nothing to show.
  api.on("GET", "/deals", ok({ deals: [] }));
  api.on("GET", "/announcements/active", ok({ announcement: null }));
};

export const signedOut = () => { session.customer = null; answerFromSession(); };
export const signedInAs = (who: Customer) => { session.customer = who; answerFromSession(); };
/** A handler that starts a session (sign-in succeeded). */
export const signsIn = (who: Customer) => () => { session.customer = who; return ok({ customer: who }, "Login successful"); };
export const endSession = () => { session.customer = null; };

let currentPath = "";
const LocationProbe = () => {
  const location = useLocation();
  currentPath = `${location.pathname}${location.search}`;
  return null;
};

// Exactly as the app mounts account pages: inside the account shell, which brings its own providers.
const portal = (page: ReactNode) => (
  <RequirePortalAuth>
    <PortalLayout>{page}</PortalLayout>
  </RequirePortalAuth>
);

/** `basket` is what the shopper has already added (as the shop saves it). */
export const renderStore = (startAt: string, { basket, remembered }: { basket?: unknown; remembered?: boolean } = {}) => {
  window.localStorage.clear();
  // This browser has signed in before (the shop remembers that between visits).
  if (remembered) window.localStorage.setItem("portal-authenticated", "true");
  if (basket) window.localStorage.setItem("levants-dairy-cart", JSON.stringify(basket));
  const user = userEvent.setup();
  const view = render(
    <BusinessInfoProvider>
      <CartProvider>
      <ProductsProvider>
      <MemoryRouter initialEntries={[startAt]}>
        <PortalSessionProvider>
          <LocationProbe />
          <Routes>
            <Route path="/" element={<h1>Home page</h1>} />
            <Route path="/portal" element={<PortalHomeRedirect />} />
            <Route path="/login" element={<GuestOnlyRoute><LoginPage /></GuestOnlyRoute>} />
            <Route path="/register" element={<GuestOnlyRoute><RegisterPage /></GuestOnlyRoute>} />
            <Route path="/forgot-password" element={<GuestOnlyRoute><ForgotPasswordPage /></GuestOnlyRoute>} />
            <Route path="/reset-password" element={<GuestOnlyRoute><ResetPasswordPage /></GuestOnlyRoute>} />
            <Route path="/confirm-email-change" element={<ConfirmEmailChangePage />} />
            <Route path="/portal/dashboard" element={portal(<h1>Dashboard page</h1>)} />
            <Route path="/portal/subscriptions" element={portal(<SubscriptionsPage />)} />
            <Route path="/portal/subscriptions/new" element={portal(<h1>New subscription page</h1>)} />
            <Route path="/portal/subscriptions/:id" element={portal(<SubscriptionDetailPage />)} />
            <Route path="/portal/subscriptions/:id/add-products" element={portal(<h1>Add products page</h1>)} />
            <Route path="/portal/subscriptions/:id/next-delivery/add-ons" element={portal(<SubscriptionDeliveryAddOnPage />)} />
            <Route path="/portal/payments" element={portal(<PaymentsPage />)} />
            <Route path="/portal/orders" element={portal(<OrdersPage />)} />
            <Route path="/portal/orders/:id" element={portal(<OrderDetailPage />)} />
            <Route path="/checkout" element={<OrdersProvider><CheckoutPage /></OrdersProvider>} />
            <Route path="/checkout/success" element={<PaymentSuccessPage />} />
            <Route path="/checkout/cancel" element={<PaymentFailedPage />} />
            <Route path="/shop" element={<><h1>Shop page</h1><CartDrawer /></>} />
            <Route path="/portal/account" element={portal(<AccountSettingsPage />)} />
            <Route path="/portal/addresses" element={portal(<AddressesPage />)} />
          </Routes>
        </PortalSessionProvider>
      </MemoryRouter>
      </ProductsProvider>
      </CartProvider>
    </BusinessInfoProvider>,
  );
  return {
    ...view,
    user,
    path: () => currentPath,
    waitForPath: (path: string) => waitFor(() => expect(currentPath).toBe(path)),
  };
};
