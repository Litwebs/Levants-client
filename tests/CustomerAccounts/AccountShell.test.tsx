/**
 * The account shell around every account page: who is signed in, signing out from the menu,
 * the pending email notice and the light or dark theme. (The menu's links are their own area.)
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { installFakeApi, NETWORK_DOWN, ok } from "../support/fakeApi";
import { customer, endSession, renderStore, signedInAs } from "../support/renderStore";

const api = installFakeApi();
afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

describe("the account shell", () => {
  it("shows who is signed in: name, initials and email", async () => {
    signedInAs(customer({ firstName: "Robin", lastName: "Owner", email: "robin@example.com" }));
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    renderStore("/portal/addresses");
    expect((await screen.findAllByText("Robin Owner")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("RO").length).toBeGreaterThan(0);
    expect(screen.getAllByText("robin@example.com").length).toBeGreaterThan(0);
  });

  it("signs out from the account menu at once, even if the server can't be reached", async () => {
    signedInAs(customer());
    api.on("POST", "/portal/auth/logout", () => { endSession(); return NETWORK_DOWN; });
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    const app = renderStore("/portal/addresses");
    await screen.findAllByText("Casey Customer");
    await app.user.click(screen.getAllByRole("button", { name: "Sign out" })[0]);
    await app.waitForPath("/login");
    expect(api.calls("POST", "/portal/auth/logout")).toHaveLength(1);
    expect(localStorage.getItem("portal-authenticated")).toBeNull();
  });

  it("reminds the customer to confirm a pending new email address", async () => {
    signedInAs(customer({ pendingEmail: "new.casey@example.com" }));
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    renderStore("/portal/addresses");
    expect(await screen.findByText(/Email change pending: confirm the link sent to\s*new\.casey@example\.com/)).toBeTruthy();
  });

  it("uses the customer's saved theme, and saves a change to it", async () => {
    signedInAs(customer({ themePreference: "dark" }));
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    api.on("PATCH", "/portal/auth/me", (req) => ok({ customer: customer({ themePreference: req.body.themePreference }) }));
    const app = renderStore("/portal/addresses");
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
    await app.user.click(screen.getAllByRole("button", { name: "Toggle theme" })[0]);
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(false));
    await waitFor(() => expect(api.calls("PATCH", "/portal/auth/me")[0]?.body).toEqual({ themePreference: "light" }));
  });

  it("keeps a theme change on this device when saving it fails, without an uncaught error", async () => {
    signedInAs(customer({ themePreference: "light" }));
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    api.on("PATCH", "/portal/auth/me", NETWORK_DOWN);
    const app = renderStore("/portal/addresses");
    await screen.findAllByText("Casey Customer");
    await app.user.click(screen.getAllByRole("button", { name: "Toggle theme" })[0]);
    await waitFor(() => expect(api.calls("PATCH", "/portal/auth/me")).toHaveLength(1));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
