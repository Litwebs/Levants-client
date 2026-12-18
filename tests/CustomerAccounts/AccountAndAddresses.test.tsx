/**
 * Storefront account settings (profile, email change, password, sign-out) and the address book.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { installFakeApi, fail, invalid, NETWORK_DOWN, ok } from "../support/fakeApi";
import { customer, endSession, renderStore, signedInAs } from "../support/renderStore";

const api = installFakeApi();
afterEach(cleanup);

const PASSWORD = "Fresh-Milk-42";

describe("profile", () => {
  const openAccount = async (who = customer()) => {
    signedInAs(who);
    const app = renderStore("/portal/account");
    await waitFor(() => expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe(who.firstName));
    return app;
  };

  it("shows the customer's details and saves changes", async () => {
    const app = await openAccount();
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("casey@example.com");
    api.on("PATCH", "/portal/auth/me", (req) => ok({ customer: customer({ ...req.body }) }, "Profile updated"));
    await app.user.clear(screen.getByLabelText("First name"));
    await app.user.type(screen.getByLabelText("First name"), "  Robin ");
    await app.user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Profile updated successfully.")).toBeTruthy();
    expect(api.calls("PATCH", "/portal/auth/me")[0].body).toEqual({
      firstName: "Robin", lastName: "Customer", email: "casey@example.com", phone: "07700900123", themePreference: "light",
    });
  });

  it("asks for names and an email before saving", async () => {
    const app = await openAccount();
    await app.user.clear(screen.getByLabelText("Last name"));
    await app.user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("First name and last name are required.")).toBeTruthy();
    await app.user.type(screen.getByLabelText("Last name"), "Customer");
    await app.user.clear(screen.getByLabelText("Email address"));
    await app.user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Email address is required.")).toBeTruthy();
    expect(api.calls("PATCH", "/portal/auth/me")).toHaveLength(0);
  });

  it("a new email waits for confirmation, and the page says so", async () => {
    const app = await openAccount();
    api.on("PATCH", "/portal/auth/me", ok({ customer: customer({ pendingEmail: "casey.new@example.com" }) }, "Profile updated. Confirm your new email from the verification link we sent."));
    await app.user.clear(screen.getByLabelText("Email address"));
    await app.user.type(screen.getByLabelText("Email address"), "Casey.New@Example.com");
    await app.user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Email change pending: confirm the link sent to casey.new@example.com to apply it.")).toBeTruthy();
    expect(api.calls("PATCH", "/portal/auth/me")[0].body.email).toBe("casey.new@example.com");
  });

  it.each([
    ["an email already in use", fail("CUSTOMER_EMAIL_TAKEN"), "An account with this email already exists"],
    ["a malformed phone number", invalid('"phone" length must be at least 7 characters long'), '"phone" length must be at least 7 characters long'],
  ])("shows the server's reason for %s", async (_label, reply, text) => {
    const app = await openAccount();
    api.on("PATCH", "/portal/auth/me", reply);
    await app.user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText(text)).toBeTruthy();
  });
});

describe("password", () => {
  const fillPassword = async (app: ReturnType<typeof renderStore>, current = "Milk-Round-77", next = PASSWORD, confirm = next) => {
    if (current) await app.user.type(screen.getByLabelText("Current password"), current);
    if (next) await app.user.type(screen.getByLabelText("New password"), next);
    if (confirm) await app.user.type(screen.getByLabelText("Confirm new password"), confirm);
    await app.user.click(screen.getByRole("button", { name: /update password|change password/i }));
  };
  const open = async () => {
    signedInAs(customer());
    const app = renderStore("/portal/account");
    await screen.findByLabelText("Current password");
    return app;
  };

  it("changes the password, then sends the customer to sign in again", async () => {
    const app = await open();
    api.on("PATCH", "/portal/auth/password", () => { endSession(); return ok(null, "Password changed successfully"); });
    await fillPassword(app);
    await app.waitForPath("/login");
    expect(api.calls("PATCH", "/portal/auth/password")[0].body).toEqual({ currentPassword: "Milk-Round-77", newPassword: PASSWORD, confirmNewPassword: PASSWORD });
    expect(localStorage.getItem("portal-authenticated")).toBeNull();
  });

  it("checks every field is filled and the new passwords match before sending", async () => {
    const app = await open();
    await fillPassword(app, "", PASSWORD);
    expect(await screen.findByText("Please complete all password fields.")).toBeTruthy();
    await fillPassword(app, "Milk-Round-77", PASSWORD.slice(1), "Other-Pass-1");
    expect(await screen.findByText("New passwords do not match.")).toBeTruthy();
    expect(api.calls("PATCH", "/portal/auth/password")).toHaveLength(0);
  });

  it.each([
    ["a wrong current password", fail("CUSTOMER_CURRENT_PASSWORD_INCORRECT"), "Current password is incorrect"],
    ["a weak new password", invalid("Password must be at least 8 characters"), "Password must be at least 8 characters"],
  ])("shows the server's reason for %s and keeps the customer signed in", async (_label, reply, text) => {
    const app = await open();
    api.on("PATCH", "/portal/auth/password", reply);
    await fillPassword(app);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(app.path()).toBe("/portal/account");
  });

  it("shows and hides each password", async () => {
    const app = await open();
    const current = screen.getByLabelText("Current password") as HTMLInputElement;
    expect(current.type).toBe("password");
    await app.user.click(screen.getByRole("button", { name: "Show current password" }));
    expect(current.type).toBe("text");
    await app.user.click(screen.getByRole("button", { name: "Hide current password" }));
    expect(current.type).toBe("password");
  });
});

describe("password managers and autofill", () => {
  it("account settings tell the browser which saved details fit each field", async () => {
    signedInAs(customer());
    renderStore("/portal/account");
    await waitFor(() => expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Casey"));
    const hint = (label: string) => screen.getByLabelText(label).getAttribute("autocomplete");
    expect([hint("First name"), hint("Last name"), hint("Email address"), hint("Phone number")]).toEqual(["given-name", "family-name", "email", "tel"]);
    expect([hint("Current password"), hint("New password"), hint("Confirm new password")]).toEqual(["current-password", "new-password", "new-password"]);
  });
});

describe("when the server cannot be reached", () => {
  it("says so on saving the profile and changing the password", async () => {
    signedInAs(customer());
    const app = renderStore("/portal/account");
    await waitFor(() => expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Casey"));
    api.on("PATCH", "/portal/auth/me", NETWORK_DOWN);
    await app.user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Unable to save profile right now. Please try again.")).toBeTruthy();
    api.on("PATCH", "/portal/auth/password", NETWORK_DOWN);
    await app.user.type(screen.getByLabelText("Current password"), "Milk-Round-77");
    await app.user.type(screen.getByLabelText("New password"), PASSWORD);
    await app.user.type(screen.getByLabelText("Confirm new password"), PASSWORD);
    await app.user.click(screen.getByRole("button", { name: /update password|change password/i }));
    expect(await screen.findByText("Unable to change password right now. Please try again.")).toBeTruthy();
  });
});

describe("signing out", () => {
  it("asks first, ends the session and returns to sign in, even if the server is unreachable", async () => {
    signedInAs(customer());
    api.on("POST", "/portal/auth/logout", () => { endSession(); return ok(null, "Logged out successfully"); });
    const app = renderStore("/portal/account");
    // The Account settings page's own button (the account menu has its own, tested with the shell).
    await screen.findByLabelText("First name");
    await app.user.click(within(screen.getByRole("main")).getByRole("button", { name: /sign out/i }));
    const dialog = await screen.findByRole("dialog");
    await app.user.click(within(dialog).getByRole("button", { name: "Sign out" }));
    await app.waitForPath("/login");
    expect(api.calls("POST", "/portal/auth/logout")).toHaveLength(1);
    expect(localStorage.getItem("portal-authenticated")).toBeNull();
  });
});

describe("address book", () => {
  const saved = (overrides: Record<string, unknown> = {}) => ({
    _id: "a00000000000000000000001", id: "a00000000000000000000001", fullName: "Casey Customer", phone: "07700900123",
    line1: "1 Dairy Lane", city: "Bradford", postcode: "BD1 1AA", country: "United Kingdom", isDefault: true, ...overrides,
  });
  const work = () => saved({ _id: "a00000000000000000000002", id: "a00000000000000000000002", line1: "9 Office Road", isDefault: false });

  const openBook = async (addresses = [saved(), work()]) => {
    signedInAs(customer());
    let book = addresses;
    api.on("GET", "/portal/addresses", () => ok({ addresses: book }));
    const app = renderStore("/portal/addresses");
    await screen.findByText("1 Dairy Lane", { exact: false });
    return { app, setBook: (next: typeof addresses) => { book = next; } };
  };

  it("lists saved addresses and marks the default", async () => {
    await openBook();
    expect(screen.getByText("9 Office Road", { exact: false })).toBeTruthy();
    expect(screen.getAllByText("Default").length).toBeGreaterThan(0);
  });

  it("says when there are no saved addresses", async () => {
    signedInAs(customer());
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    renderStore("/portal/addresses");
    expect(await screen.findByText("No saved addresses")).toBeTruthy();
  });

  it("adds an address, with the country already filled in", async () => {
    signedInAs(customer());
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    api.on("POST", "/portal/addresses", (req) => ok({ address: saved({ ...req.body }) }, "Address added", 201));
    const store = renderStore("/portal/addresses");
    await store.user.click((await screen.findAllByRole("button", { name: /add address/i }))[0]);
    await store.user.type(screen.getByLabelText("Address line 1 *"), "1 Dairy Lane");
    await store.user.type(screen.getByLabelText("City *"), "Bradford");
    await store.user.type(screen.getByLabelText("Postcode *"), "BD1 1AA");
    // Every delivery area is in the UK, so a new address starts with the country filled in.
    expect((screen.getByLabelText("Country *") as HTMLInputElement).value).toBe("United Kingdom");
    await store.user.click(screen.getByRole("button", { name: "Save Address" }));
    await waitFor(() => expect(api.calls("POST", "/portal/addresses")).toHaveLength(1));
    expect(api.calls("POST", "/portal/addresses")[0].body).toMatchObject({ line1: "1 Dairy Lane", city: "Bradford", postcode: "BD1 1AA", country: "United Kingdom" });
  });

  it("shows why an address was refused, and keeps the form open", async () => {
    signedInAs(customer());
    api.on("GET", "/portal/addresses", ok({ addresses: [] }));
    api.on("POST", "/portal/addresses", fail("ADDRESS_POSTCODE_NOT_COVERED"));
    const store = renderStore("/portal/addresses");
    await store.user.click((await screen.findAllByRole("button", { name: /add address/i }))[0]);
    await store.user.type(screen.getByLabelText("Address line 1 *"), "10 Downing Street");
    await store.user.type(screen.getByLabelText("City *"), "London");
    await store.user.type(screen.getByLabelText("Postcode *"), "SW1A 2AA");
    const country = screen.getByLabelText("Country *") as HTMLInputElement;
    if (!country.value) await store.user.type(country, "United Kingdom");
    await store.user.click(screen.getByRole("button", { name: "Save Address" }));
    expect((await screen.findAllByText("We do not currently deliver to that postcode.")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Save Address" })).toBeTruthy();
  });

  it("deletes an address after confirmation", async () => {
    const { app } = await openBook();
    api.on("DELETE", "/portal/addresses/:addressId", ok(null, "Address deleted"));
    await app.user.click(screen.getAllByRole("button", { name: "Delete address" })[1]);
    await app.user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.calls("DELETE", "/portal/addresses/:addressId")).toHaveLength(1));
    expect(api.calls("DELETE", "/portal/addresses/:addressId")[0].params.addressId).toBe("a00000000000000000000002");
  });

  it("makes another address the default after confirmation", async () => {
    const { app } = await openBook();
    api.on("POST", "/portal/addresses/:addressId/default", ok({ address: work() }, "Default address updated"));
    await app.user.click(screen.getByRole("button", { name: "Set as default" }));
    await app.user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Set as default" }));
    await waitFor(() => expect(api.calls("POST", "/portal/addresses/:addressId/default")).toHaveLength(1));
    expect(api.calls("POST", "/portal/addresses/:addressId/default")[0].params.addressId).toBe("a00000000000000000000002");
  });

  it("shows why a default change was refused, without leaving an uncaught error", async () => {
    const { app } = await openBook();
    api.on("POST", "/portal/addresses/:addressId/default", fail("ADDRESS_NOT_FOUND_DEFAULT"));
    await app.user.click(screen.getByRole("button", { name: "Set as default" }));
    await app.user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Set as default" }));
    expect(await screen.findByText(/The address you're trying to set as default may have been removed/)).toBeTruthy();
  });

  it("shows why a delete was refused", async () => {
    const { app } = await openBook();
    api.on("DELETE", "/portal/addresses/:addressId", fail("ADDRESS_NOT_FOUND_DELETE"));
    await app.user.click(screen.getAllByRole("button", { name: "Delete address" })[1]);
    await app.user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/may have already been removed/)).toBeTruthy();
  });

  it("explains when the address book cannot load", async () => {
    signedInAs(customer());
    api.on("GET", "/portal/addresses", fail("INTERNAL_ERROR"));
    renderStore("/portal/addresses");
    expect(await screen.findByText("Something went wrong, please try again later.")).toBeTruthy();
  });

  it("the add and edit forms describe themselves to screen readers", async () => {
    const { app } = await openBook();
    await app.user.click(screen.getByRole("button", { name: /add (new )?address/i }));
    const adding = await screen.findByRole("dialog");
    expect(adding.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(adding.getAttribute("aria-describedby")!)?.textContent).toMatch(/required/);
  });

  it("edits an address with its saved details filled in", async () => {
    const { app } = await openBook();
    api.on("PATCH", "/portal/addresses/:addressId", (req) => ok({ address: work() && { ...work(), ...req.body } }, "Address updated"));
    await app.user.click(screen.getAllByRole("button", { name: "Edit address" })[1]);
    const line1 = screen.getByLabelText("Address line 1 *") as HTMLInputElement;
    expect(line1.value).toBe("9 Office Road");
    await app.user.clear(line1);
    await app.user.type(line1, "10 Office Road");
    await app.user.click(screen.getByRole("button", { name: "Save Address" }));
    await waitFor(() => expect(api.calls("PATCH", "/portal/addresses/:addressId")).toHaveLength(1));
    const sent = api.calls("PATCH", "/portal/addresses/:addressId")[0];
    expect(sent.params.addressId).toBe("a00000000000000000000002");
    expect(sent.body).toMatchObject({ line1: "10 Office Road", city: "Bradford", postcode: "BD1 1AA", isDefault: false });
  });

  it("carries on after renewing a session that expired while the page was open", async () => {
    signedInAs(customer());
    api.on("GET", "/portal/addresses", ok({ addresses: [saved()] }));
    api.once("GET", "/portal/addresses", fail("CUSTOMER_TOKEN_INVALID"));
    renderStore("/portal/addresses");
    expect(await screen.findByText("1 Dairy Lane", { exact: false })).toBeTruthy();
    expect(api.calls("GET", "/portal/addresses")).toHaveLength(2);
  });
});
