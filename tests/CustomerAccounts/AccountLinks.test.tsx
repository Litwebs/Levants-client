/**
 * Storefront registration (including shop invitations), forgotten password, the reset link and the email-change
 * confirmation link.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { installFakeApi, fail, invalid, NETWORK_DOWN, ok } from "../support/fakeApi";
import { customer, renderStore, signedInAs, signedOut, signsIn } from "../support/renderStore";

const api = installFakeApi();
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const PASSWORD = "Fresh-Milk-42";
const INVITE = "invite-token-0123456789abcdef";
const alertText = async () => (await screen.findByRole("alert")).textContent;

const fillRegistration = async (app: ReturnType<typeof renderStore>, { email = "robin@example.com", confirm = PASSWORD } = {}) => {
  await app.user.type(await screen.findByLabelText("First name"), "Robin");
  await app.user.type(screen.getByLabelText("Last name"), "Register");
  if (email) await app.user.type(screen.getByLabelText("Email address"), email);
  await app.user.type(screen.getByLabelText("Password"), PASSWORD);
  await app.user.type(screen.getByLabelText("Confirm password"), confirm);
  await app.user.click(screen.getByRole("button", { name: /create account/i }));
};

describe("registering", () => {
  it("creates the account, then asks for the emailed code, then signs in", async () => {
    signedOut();
    api.on("POST", "/portal/auth/register", ok({ customer: customer({ emailVerifiedAt: null }), requiresEmailVerification: true }, "Registration successful. Verify your email to continue.", 201));
    const app = renderStore("/register");
    await fillRegistration(app);
    expect(api.calls("POST", "/portal/auth/register")[0].body).toEqual({
      firstName: "Robin", lastName: "Register", email: "robin@example.com", phone: "", password: PASSWORD, confirmPassword: PASSWORD,
    });

    api.on("POST", "/portal/auth/email-verification/confirm", ok({ customer: customer() }, "Email verified successfully"));
    api.on("POST", "/portal/auth/login", signsIn(customer()));
    await app.user.type(await screen.findByLabelText("Verification code"), "654321");
    await app.user.click(screen.getByRole("button", { name: /verify/i }));
    await app.waitForPath("/");
    expect(api.calls("POST", "/portal/auth/login")[0].body).toEqual({ email: "robin@example.com", password: PASSWORD });
  });

  it("checks required fields and matching passwords before sending", async () => {
    signedOut();
    const app = renderStore("/register");
    await fillRegistration(app, { email: "" });
    expect(await alertText()).toBe("Please complete all required fields.");
    cleanup();
    signedOut();
    const again = renderStore("/register");
    await fillRegistration(again, { confirm: "Other-Pass-1" });
    expect(await alertText()).toBe("Passwords do not match.");
    expect(api.calls("POST", "/portal/auth/register")).toHaveLength(0);
  });

  it.each([
    ["an email already registered", fail("CUSTOMER_EMAIL_TAKEN"), "An account with this email already exists"],
    ["a weak password", invalid("Password must contain at least one digit"), "Password must contain at least one digit"],
    ["too many requests", fail("RATE_LIMITED"), "Too many requests, please try again later."],
  ])("shows the server's reason for %s", async (_label, reply, text) => {
    signedOut();
    api.on("POST", "/portal/auth/register", reply);
    const app = renderStore("/register");
    await fillRegistration(app);
    expect(await alertText()).toBe(text);
  });

  it("says registration is unavailable when the server cannot be reached", async () => {
    signedOut();
    api.on("POST", "/portal/auth/register", NETWORK_DOWN);
    const app = renderStore("/register");
    await fillRegistration(app);
    expect(await alertText()).toBe("Unable to create your account right now. Please try again.");
  });
});

describe("registering from a shop invitation", () => {
  const invite = { firstName: "Gail", lastName: "Guest", email: "gail@example.com", phone: "07700900555", expiresAt: "2099-01-01T00:00:00.000Z", subscriptionDraft: { frequency: "weekly" } };

  it("fills in the guest's details, keeps the prepared subscription and sends the invitation", async () => {
    signedOut();
    api.on("GET", "/portal/auth/invite/:token", ok({ invite }));
    api.on("POST", "/portal/auth/register", ok({ customer: customer({ email: invite.email }), requiresEmailVerification: true }, undefined, 201));
    const app = renderStore(`/register?invite=${INVITE}`);
    await waitFor(() => expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("gail@example.com"));
    expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Gail");
    expect(JSON.parse(sessionStorage.getItem("levants_subscription_draft") || "{}")).toEqual({ frequency: "weekly" });
    expect(api.calls("GET", "/portal/auth/invite/:token")[0].params.token).toBe(INVITE);

    await app.user.type(screen.getByLabelText("Password"), PASSWORD);
    await app.user.type(screen.getByLabelText("Confirm password"), PASSWORD);
    await app.user.click(screen.getByRole("button", { name: /create account/i }));
    await waitFor(() => expect(api.calls("POST", "/portal/auth/register")).toHaveLength(1));
    expect(api.calls("POST", "/portal/auth/register")[0].body).toMatchObject({ email: "gail@example.com", inviteToken: INVITE });
  });

  it("after verifying, goes to the prepared subscription", async () => {
    signedOut();
    api.on("GET", "/portal/auth/invite/:token", ok({ invite }));
    api.on("POST", "/portal/auth/register", ok({ customer: customer(), requiresEmailVerification: true }, undefined, 201));
    api.on("POST", "/portal/auth/email-verification/confirm", ok({ customer: customer() }));
    api.on("POST", "/portal/auth/login", signsIn(customer()));
    const app = renderStore(`/register?invite=${INVITE}`);
    await waitFor(() => expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("gail@example.com"));
    await app.user.type(screen.getByLabelText("Password"), PASSWORD);
    await app.user.type(screen.getByLabelText("Confirm password"), PASSWORD);
    await app.user.click(screen.getByRole("button", { name: /create account/i }));
    await app.user.type(await screen.findByLabelText("Verification code"), "123456");
    await app.user.click(screen.getByRole("button", { name: /verify/i }));
    await app.waitForPath("/portal/subscriptions/new");
  });

  it.each([
    ["an expired invitation", fail("CUSTOMER_INVITE_INVALID"), "Invalid or expired onboarding link"],
    ["no answer", NETWORK_DOWN, "This onboarding link is invalid or expired."],
  ])("explains %s", async (_label, reply, text) => {
    signedOut();
    api.on("GET", "/portal/auth/invite/:token", reply);
    renderStore(`/register?invite=${INVITE}`);
    expect(await alertText()).toBe(text);
  });
});

describe("forgotten password", () => {
  it("sends the request with a tidied email and shows 'Check your email'", async () => {
    signedOut();
    api.on("POST", "/portal/auth/password/forgot", ok(null, "If an account exists, a reset link has been sent."));
    const app = renderStore("/forgot-password");
    await app.user.type(await screen.findByLabelText("Email address"), " Casey@Example.com ");
    await app.user.click(screen.getByRole("button", { name: /send/i }));
    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeTruthy();
    expect(api.calls("POST", "/portal/auth/password/forgot")[0].body).toEqual({ email: "casey@example.com" });
  });

  it("asks for an email first, and shows the server's reason when refused", async () => {
    signedOut();
    const app = renderStore("/forgot-password");
    await app.user.click(await screen.findByRole("button", { name: /send/i }));
    expect(await alertText()).toBe("Please enter your email address.");

    api.on("POST", "/portal/auth/password/forgot", fail("RATE_LIMITED"));
    await app.user.type(screen.getByLabelText("Email address"), "casey@example.com");
    await app.user.click(screen.getByRole("button", { name: /send/i }));
    await waitFor(async () => expect(await alertText()).toBe("Too many requests, please try again later."));
  });
});

describe("reset link", () => {
  const setPassword = async (app: ReturnType<typeof renderStore>, password = PASSWORD, confirm = password) => {
    await app.user.type(await screen.findByLabelText("New password"), password);
    await app.user.type(screen.getByLabelText("Confirm new password"), confirm);
    await app.user.click(screen.getByRole("button", { name: /reset|update|set/i }));
  };

  it("sets the new password and says so", async () => {
    signedOut();
    api.on("POST", "/portal/auth/password/reset", ok(null, "Password reset successfully"));
    const app = renderStore("/reset-password?token=reset-token-1");
    await setPassword(app);
    expect(await screen.findByRole("heading", { name: "Password updated" })).toBeTruthy();
    expect(api.calls("POST", "/portal/auth/password/reset")[0].body).toEqual({ token: "reset-token-1", password: PASSWORD, confirmPassword: PASSWORD });
  });

  it("explains a link with no token, and mismatched passwords, without asking the server", async () => {
    signedOut();
    const app = renderStore("/reset-password");
    await setPassword(app);
    expect(await alertText()).toBe("Reset token is missing. Please use the link from your email.");
    cleanup();
    signedOut();
    const again = renderStore("/reset-password?token=reset-token-1");
    await setPassword(again, PASSWORD, "Other-Pass-1");
    expect(await alertText()).toBe("Passwords do not match.");
    expect(api.calls("POST", "/portal/auth/password/reset")).toHaveLength(0);
  });

  it.each([
    ["a used or expired link", fail("CUSTOMER_RESET_TOKEN_INVALID"), "Invalid or expired reset token"],
    ["a weak password", invalid("Password must contain at least one uppercase letter"), "Password must contain at least one uppercase letter"],
  ])("shows the server's reason for %s", async (_label, reply, text) => {
    signedOut();
    api.on("POST", "/portal/auth/password/reset", reply);
    const app = renderStore("/reset-password?token=reset-token-1");
    await setPassword(app);
    expect(await alertText()).toBe(text);
  });
});

describe("email change confirmation link", () => {
  it("confirms the new email", async () => {
    signedOut();
    api.on("POST", "/portal/auth/email-change/confirm", ok({ customer: customer() }, "Email address updated successfully"));
    renderStore("/confirm-email-change?userId=c00000000000000000000001&token=change-token");
    expect(await screen.findByRole("heading", { name: "Email Confirmed" })).toBeTruthy();
    expect(screen.getByText("Email address updated successfully")).toBeTruthy();
    expect(api.calls("POST", "/portal/auth/email-change/confirm")).toHaveLength(1);
    expect(api.calls("POST", "/portal/auth/email-change/confirm")[0].body).toEqual({ userId: "c00000000000000000000001", token: "change-token" });
  });

  it("works whether or not the customer is signed in", async () => {
    signedInAs(customer());
    api.on("POST", "/portal/auth/email-change/confirm", ok({ customer: customer() }, "Email address updated successfully"));
    renderStore("/confirm-email-change?userId=c00000000000000000000001&token=change-token");
    expect(await screen.findByRole("heading", { name: "Email Confirmed" })).toBeTruthy();
  });

  it.each([
    ["an expired link", fail("CUSTOMER_EMAIL_CHANGE_EXPIRED"), "Email change confirmation link has expired"],
    ["a wrong token", fail("CUSTOMER_EMAIL_CHANGE_TOKEN_INVALID"), "Invalid email change confirmation token"],
    ["an address taken meanwhile", fail("CUSTOMER_EMAIL_TAKEN"), "An account with this email already exists"],
    ["no answer", NETWORK_DOWN, "Unable to confirm email change right now."],
  ])("explains %s", async (_label, reply, text) => {
    signedOut();
    api.on("POST", "/portal/auth/email-change/confirm", reply);
    renderStore("/confirm-email-change?userId=c00000000000000000000001&token=change-token");
    expect(await screen.findByRole("heading", { name: "Confirmation Failed" })).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("explains a broken link without asking the server", async () => {
    signedOut();
    renderStore("/confirm-email-change?token=change-token");
    expect(await screen.findByText("This confirmation link is invalid.")).toBeTruthy();
    expect(api.calls("POST", "/portal/auth/email-change/confirm")).toHaveLength(0);
  });
});

describe("more registration and reset cases", () => {
  it("registration's code step confirms a new code was sent", async () => {
    signedOut();
    api.on("POST", "/portal/auth/register", ok({ customer: customer(), requiresEmailVerification: true }, undefined, 201));
    api.on("POST", "/portal/auth/email-verification/resend", ok(null, "If an account exists, a verification code has been sent."));
    const app = renderStore("/register");
    await fillRegistration(app);
    await app.user.click(await screen.findByRole("button", { name: /resend/i }));
    expect((await screen.findByRole("status")).textContent).toBe("A new code has been sent to your email.");
  });

  it("if signing in fails after the code is accepted, opens sign in with the email filled and says it is verified", async () => {
    signedOut();
    api.on("POST", "/portal/auth/register", ok({ customer: customer(), requiresEmailVerification: true }, undefined, 201));
    api.on("POST", "/portal/auth/email-verification/confirm", ok({ customer: customer() }, "Email verified successfully"));
    api.on("POST", "/portal/auth/login", NETWORK_DOWN);
    const app = renderStore("/register");
    await fillRegistration(app);
    await app.user.type(await screen.findByLabelText("Verification code"), "654321");
    await app.user.click(screen.getByRole("button", { name: /verify/i }));
    await app.waitForPath("/login?email=robin%40example.com&redirect=%2F&verified=1");
    expect((await screen.findByRole("status")).textContent).toBe("Your email is verified. Please sign in.");
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("robin@example.com");
  });

  it("an invitation answered without details says it is invalid", async () => {
    signedOut();
    api.on("GET", "/portal/auth/invite/:token", ok({}));
    renderStore(`/register?invite=${INVITE}`);
    expect(await alertText()).toBe("This onboarding link is invalid or expired.");
  });

  it("registration's code step can send a new code, and shows why it could not", async () => {
    signedOut();
    api.on("POST", "/portal/auth/register", ok({ customer: customer(), requiresEmailVerification: true }, undefined, 201));
    api.once("POST", "/portal/auth/email-verification/resend", ok(null, "If an account exists, a verification code has been sent."));
    const app = renderStore("/register");
    await fillRegistration(app);
    await app.user.click(await screen.findByRole("button", { name: /resend/i }));
    await waitFor(() => expect(api.calls("POST", "/portal/auth/email-verification/resend")).toHaveLength(1));
    api.on("POST", "/portal/auth/email-verification/resend", fail("RATE_LIMITED"));
    await app.user.click(screen.getByRole("button", { name: /resend/i }));
    expect(await alertText()).toBe("Too many requests, please try again later.");
    api.on("POST", "/portal/auth/email-verification/resend", NETWORK_DOWN);
    await app.user.click(screen.getByRole("button", { name: /resend/i }));
    await waitFor(async () => expect(await alertText()).toBe("Unable to resend code right now. Please try again."));
  });

  it("the reset page asks for both passwords, and says when it cannot reach the server", async () => {
    signedOut();
    const app = renderStore("/reset-password?token=reset-token-1");
    await app.user.click(await screen.findByRole("button", { name: /reset|update|set/i }));
    expect(await alertText()).toBe("Please complete both password fields.");
    api.on("POST", "/portal/auth/password/reset", NETWORK_DOWN);
    await app.user.type(screen.getByLabelText("New password"), PASSWORD);
    await app.user.type(screen.getByLabelText("Confirm new password"), PASSWORD);
    await app.user.click(screen.getByRole("button", { name: /reset|update|set/i }));
    await waitFor(async () => expect(await alertText()).toBe("Unable to reset password right now. Please try again."));
  });
});
