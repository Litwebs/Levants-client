/**
 * The public site header's theme button for a signed-in customer: the choice applies at once and
 * is saved to their account; if saving fails, it still holds on this device.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Header from "@/components/layout/Header";
import { BusinessInfoProvider } from "@/context/BusinessInfoContext";
import { CartProvider } from "@/context/CartContext";
import { setPortalLoggedIn } from "@/lib/portalAuth";
import { installFakeApi, NETWORK_DOWN, ok } from "../support/fakeApi";
import { customer, signedInAs } from "../support/renderStore";

const api = installFakeApi();
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
});

const showHeader = () => {
  signedInAs(customer({ themePreference: "light" }));
  setPortalLoggedIn(true);
  render(
    <BusinessInfoProvider>
      <CartProvider>
        <MemoryRouter initialEntries={["/"]}>
          <Header />
        </MemoryRouter>
      </CartProvider>
    </BusinessInfoProvider>,
  );
};

describe("the site header's theme button", () => {
  it("applies the change and saves it to the account", async () => {
    api.on("PATCH", "/portal/auth/me", (req) => ok({ customer: customer({ themePreference: req.body.themePreference }) }));
    showHeader();
    await waitFor(() => expect(api.calls("GET", "/portal/auth/me").length).toBeGreaterThan(0));
    await userEvent.click(await screen.findByRole("button", { name: "Toggle theme" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    await waitFor(() => expect(api.calls("PATCH", "/portal/auth/me")[0]?.body).toEqual({ themePreference: "dark" }));
  });

  it("keeps the change on this device when saving fails, without an uncaught error", async () => {
    api.on("PATCH", "/portal/auth/me", NETWORK_DOWN);
    showHeader();
    await waitFor(() => expect(api.calls("GET", "/portal/auth/me").length).toBeGreaterThan(0));
    await userEvent.click(await screen.findByRole("button", { name: "Toggle theme" }));
    await waitFor(() => expect(api.calls("PATCH", "/portal/auth/me")).toHaveLength(1));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("portal-theme")).toBe("dark");
  });
});
